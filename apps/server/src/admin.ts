import {
  createHash,
  createHmac,
  randomBytes,
  scrypt,
  type ScryptOptions,
  timingSafeEqual,
} from 'node:crypto';

// Admin status (ADMIN-1, ARCH-14): the owner's password exists only as a salted scrypt hash, and a
// connection becomes admin with the password or with an HMAC token bound to its device ID. Nothing
// here reads the environment or the clock; main.ts and the hub inject them.

/** Format `scrypt:<N>:<r>:<p>:<salt base64url>:<hash base64url>`; ':' because compose interpolates '$'. */
const KEY_LENGTH = 32;
const MAX_MEMORY = 64 * 1024 * 1024;
const COST = { N: 32768, r: 8, p: 1 };

/**
 * The owner's password, hashed at planning. The plaintext is written nowhere (ADMIN-1). A non-empty
 * `ADMIN_PASSWORD_HASH` replaces it; to make one, run in the repository root:
 *
 *   node -e "import('./apps/server/src/admin.ts').then(async (m) => console.log(await m.hashAdminPassword(process.argv[1])))" 'the password'
 */
export const DEFAULT_ADMIN_PASSWORD_HASH =
  'scrypt:32768:8:1:IU6S2zuZWMimyeCtmG70qA:LevzRBBh89wZZ10JMaYtyhqYxkr-wfcwgMAGG-Z4db4';

/** Failed attempts allowed per device ID and per connection within the window, and server-wide. */
export const ADMIN_LIMITS = { attempts: 5, windowMs: 10 * 60_000, globalAttempts: 30 } as const;

const toScrypt = (password: string, salt: Buffer, options: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, KEY_LENGTH, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });

/** A new salted hash of the password, in the format the server reads. `N` and `salt` are for tests. */
export async function hashAdminPassword(
  password: string,
  { N = COST.N, salt = randomBytes(16) }: { N?: number; salt?: Buffer } = {},
): Promise<string> {
  const { r, p } = COST;
  const key = await toScrypt(password, salt, { N, r, p, maxmem: MAX_MEMORY });
  return `scrypt:${String(N)}:${String(r)}:${String(p)}:${salt.toString('base64url')}:${key.toString('base64url')}`;
}

interface ParsedHash {
  N: number;
  r: number;
  p: number;
  salt: Buffer;
  key: Buffer;
}

function parseHash(encoded: string): ParsedHash | null {
  const parts = encoded.split(':');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  const salt = Buffer.from(parts[4] ?? '', 'base64url');
  const key = Buffer.from(parts[5] ?? '', 'base64url');
  if (!N || !r || !p || !Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) {
    return null;
  }
  if (salt.length === 0 || key.length !== KEY_LENGTH) return null;
  return { N, r, p, salt, key };
}

/** Whether the password matches the encoded hash. A malformed hash never verifies. */
export async function verifyAdminPassword(password: string, encoded: string): Promise<boolean> {
  const parsed = parseHash(encoded);
  if (!parsed) return false;
  try {
    const { N, r, p, salt, key } = parsed;
    const actual = await toScrypt(password, salt, { N, r, p, maxmem: MAX_MEMORY });
    return timingSafeEqual(actual, key);
  } catch {
    return false;
  }
}

export interface AdminDeps {
  /** The effective hash: `ADMIN_PASSWORD_HASH` when set, else the committed default. */
  passwordHash: string;
  /** `ADMIN_TOKEN_SECRET`; empty or absent derives the key from the hash. */
  tokenSecret?: string | undefined;
  clock: { now(): number };
  /** Where a boot warning goes; never given the password or the hash. */
  log?: (...args: unknown[]) => void;
}

export type LoginResult = { ok: true; token: string } | { ok: false; message: string };

export const WRONG_PASSWORD = '비밀번호가 맞지 않아요.';
export const TOO_MANY_ATTEMPTS = '시도가 너무 많아요. 잠시 뒤 다시 시도해 주세요.';

export function createAdmin({ passwordHash, tokenSecret, clock, log = console.error }: AdminDeps) {
  if (!parseHash(passwordHash)) {
    log('admin password hash is malformed; admin login is disabled');
  }
  // Changing the hash changes the key, so every token issued under the old one stops verifying.
  let key: string | Buffer = createHash('sha256').update(`admin-token:${passwordHash}`).digest();
  if (tokenSecret) key = tokenSecret;
  const tokenFor = (deviceId: string) =>
    createHmac('sha256', key).update(`admin:${deviceId}`).digest('base64url');

  /** Failure times in the window, per device ID, per connection and server-wide. */
  const failures = new Map<string, number[]>();
  const recent = (name: string, now: number): number[] => {
    const times = (failures.get(name) ?? []).filter((at) => now - at < ADMIN_LIMITS.windowMs);
    if (times.length > 0) failures.set(name, times);
    else failures.delete(name);
    return times;
  };

  return {
    tokenFor,

    /** Whether the token is the one issued to this device ID under the current hash and secret. */
    verifyToken(deviceId: string, token: string): boolean {
      const expected = Buffer.from(tokenFor(deviceId));
      const actual = Buffer.from(token);
      return actual.length === expected.length && timingSafeEqual(actual, expected);
    },

    /**
     * Checks a password for one device and connection. Attempts count when they start, so parallel
     * requests cannot outrun the limit, and a right password gives its attempt back. A refused
     * attempt never reaches the hash.
     */
    async login(deviceId: string, connectionId: string, password: string): Promise<LoginResult> {
      const now = clock.now();
      const names = [
        [`device:${deviceId}`, ADMIN_LIMITS.attempts],
        [`connection:${connectionId}`, ADMIN_LIMITS.attempts],
        ['server', ADMIN_LIMITS.globalAttempts],
      ] as const;
      if (names.some(([name, limit]) => recent(name, now).length >= limit)) {
        return { ok: false, message: TOO_MANY_ATTEMPTS };
      }
      for (const [name] of names) failures.set(name, [...recent(name, now), now]);
      if (!(await verifyAdminPassword(password, passwordHash))) {
        return { ok: false, message: WRONG_PASSWORD };
      }
      for (const [name] of names) {
        const times = failures.get(name) ?? [];
        const at = times.lastIndexOf(now);
        if (at >= 0) times.splice(at, 1);
        if (times.length === 0) failures.delete(name);
      }
      return { ok: true, token: tokenFor(deviceId) };
    },
  };
}

export type Admin = ReturnType<typeof createAdmin>;
