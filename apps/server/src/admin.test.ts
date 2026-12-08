import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ADMIN_LIMITS,
  DEFAULT_ADMIN_PASSWORD_HASH,
  TOO_MANY_ATTEMPTS,
  WRONG_PASSWORD,
  createAdmin,
  hashAdminPassword,
  verifyAdminPassword,
} from './admin.ts';

// Test-only password and a cheap cost: the committed default hash is never checked against a password here.
const PASSWORD = 'test-only-password';
const DEVICE = 'device-phone-0001';
const OTHER = 'device-laptop-0001';
let hash = '';
let otherHash = '';

beforeAll(async () => {
  hash = await hashAdminPassword(PASSWORD, { N: 1024 });
  otherHash = await hashAdminPassword('another-test-password', { N: 1024 });
});

function setup(options: { passwordHash?: string; tokenSecret?: string } = {}) {
  const time = { at: 1_000_000 };
  const log = vi.fn();
  const admin = createAdmin({
    passwordHash: options.passwordHash ?? hash,
    tokenSecret: options.tokenSecret,
    clock: { now: () => time.at },
    log,
  });
  return { admin, time, log };
}

describe('admin password hash', () => {
  it('verifies the password it was made from and nothing else', async () => {
    expect(hash).toMatch(/^scrypt:1024:8:1:[\w-]+:[\w-]{43}$/);
    expect(await verifyAdminPassword(PASSWORD, hash)).toBe(true);
    expect(await verifyAdminPassword('wrong', hash)).toBe(false);
    expect(await hashAdminPassword(PASSWORD, { N: 1024 })).not.toBe(hash);
  });

  it('never verifies a malformed hash, and the committed default is well formed', async () => {
    for (const bad of [
      '',
      'plain',
      'scrypt:1024:8:1:salt',
      'scrypt:x:8:1:AAAA:BBBB',
      'md5:1:1:1:a:b',
    ]) {
      expect(await verifyAdminPassword(PASSWORD, bad)).toBe(false);
    }
    expect(DEFAULT_ADMIN_PASSWORD_HASH).toMatch(/^scrypt:32768:8:1:[\w-]{22}:[\w-]{43}$/);
    expect(DEFAULT_ADMIN_PASSWORD_HASH).not.toContain('$');
    expect(await verifyAdminPassword(PASSWORD, DEFAULT_ADMIN_PASSWORD_HASH)).toBe(false);
  });
});

describe('admin login', () => {
  it('answers a token for the right password and a notice for a wrong one', async () => {
    const { admin } = setup();
    expect(await admin.login(DEVICE, 'c1', 'wrong')).toEqual({
      ok: false,
      message: WRONG_PASSWORD,
    });
    const result = await admin.login(DEVICE, 'c1', PASSWORD);
    expect(result).toEqual({ ok: true, token: admin.tokenFor(DEVICE) });
    expect(admin.tokenFor(DEVICE)).toMatch(/^[\w-]{43}$/);
  });

  it('refuses the next attempt after the limit without checking the password', async () => {
    const { admin, time } = setup();
    for (let i = 0; i < ADMIN_LIMITS.attempts; i += 1) {
      expect(await admin.login(DEVICE, 'c1', 'wrong')).toEqual({
        ok: false,
        message: WRONG_PASSWORD,
      });
    }
    // The right password is refused too, since the limit is checked first.
    expect(await admin.login(DEVICE, 'c2', PASSWORD)).toEqual({
      ok: false,
      message: TOO_MANY_ATTEMPTS,
    });
    expect(await admin.login(OTHER, 'c1', PASSWORD)).toEqual({
      ok: false,
      message: TOO_MANY_ATTEMPTS,
    });
    time.at += ADMIN_LIMITS.windowMs;
    expect((await admin.login(DEVICE, 'c3', PASSWORD)).ok).toBe(true);
  });

  it('limits the whole server, whatever device IDs the attempts claim', async () => {
    const { admin } = setup();
    for (let i = 0; i < ADMIN_LIMITS.globalAttempts; i += 1) {
      await admin.login(`device-number-${String(i).padStart(4, '0')}`, `c${String(i)}`, 'wrong');
    }
    expect(await admin.login('device-fresh-000001', 'fresh', PASSWORD)).toEqual({
      ok: false,
      message: TOO_MANY_ATTEMPTS,
    });
  });

  it('counts parallel attempts when they start, and a right password gives its attempt back', async () => {
    const { admin } = setup();
    const parallel = await Promise.all(
      Array.from({ length: ADMIN_LIMITS.attempts + 2 }, () => admin.login(DEVICE, 'c1', 'wrong')),
    );
    expect(parallel.filter((r) => !r.ok && r.message === TOO_MANY_ATTEMPTS)).toHaveLength(2);

    const fresh = setup();
    for (let i = 0; i < ADMIN_LIMITS.attempts * 3; i += 1) {
      expect((await fresh.admin.login(DEVICE, 'c1', PASSWORD)).ok).toBe(true);
    }
  });

  it('keeps the password out of the log, also for a malformed hash', async () => {
    const { admin, log } = setup({ passwordHash: 'not-a-hash' });
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.mock.calls)).not.toContain('not-a-hash');
    const result = await admin.login(DEVICE, 'c1', PASSWORD);
    expect(result).toEqual({ ok: false, message: WRONG_PASSWORD });
    expect(JSON.stringify([result, log.mock.calls])).not.toContain(PASSWORD);
  });
});

describe('admin token', () => {
  it('belongs to one device ID and rejects forgeries', () => {
    const { admin } = setup();
    const token = admin.tokenFor(DEVICE);
    expect(admin.verifyToken(DEVICE, token)).toBe(true);
    expect(admin.verifyToken(OTHER, token)).toBe(false);
    expect(
      admin.verifyToken(DEVICE, `${token.slice(0, 42)}${token.endsWith('A') ? 'B' : 'A'}`),
    ).toBe(false);
    expect(admin.verifyToken(DEVICE, 'short')).toBe(false);
  });

  it('stops verifying when the hash changes, and follows a set secret instead', () => {
    const token = setup().admin.tokenFor(DEVICE);
    expect(setup({ passwordHash: otherHash }).admin.verifyToken(DEVICE, token)).toBe(false);
    expect(setup().admin.verifyToken(DEVICE, token)).toBe(true);

    const secret = setup({ tokenSecret: 'a-test-secret' }).admin;
    expect(secret.verifyToken(DEVICE, token)).toBe(false);
    const secretToken = secret.tokenFor(DEVICE);
    expect(
      setup({ passwordHash: otherHash, tokenSecret: 'a-test-secret' }).admin.verifyToken(
        DEVICE,
        secretToken,
      ),
    ).toBe(true);
    expect(setup({ tokenSecret: '' }).admin.verifyToken(DEVICE, token)).toBe(true);
  });
});
