// Where the kit finds a model platform's key, and the one way to store a key: from standard input into a file only
// the user can read. Nothing here prints a key, a part of one or its length.
//
//   node <kit>/key.ts --model <provider:id>     says whether a key is found and where it is read from
//   node <kit>/key.ts --provider openrouter|openai|anthropic     the same, by platform name
//        … --save     reads the key from standard input (never from an argument) into ~/.config/botlab/<provider>.key,
//                     mode 600. At a terminal the typing is not shown; a pipe works too: `pbpaste | node key.ts … --save`
//        … --check    asks the platform whether the key works (one request that spends no tokens; models.ts keyStatus)
// Without --save or --check nothing leaves the machine. Exit code: 0 when a key is found (and, with --check,
// accepted), 1 otherwise, so a script can ask before it starts a run of model calls.
//
// The lookup itself is models.ts's: the environment variable first, then the file. BOTLAB_KEY_FILE names another file
// for OpenRouter only. This file repeats only the two names models.ts does not export.
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { flags } from './labs.ts';

type Provider = 'openrouter' | 'openai' | 'anthropic';
const VARIABLE: Record<Provider, string> = { openrouter: 'OPENROUTER_API_KEY', openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY' };
const isProvider = (name: string): name is Provider => name in VARIABLE;

const args = flags(process.argv.slice(2));
const named = args.get('provider');
const model = args.get('model') ?? '';
// as in models.ts: only the three platform names count as a prefix; any other id is an OpenRouter id
const prefix = model.slice(0, Math.max(model.indexOf(':'), 0));
const provider: Provider | undefined = named !== undefined ? (isProvider(named) ? named : undefined) : isProvider(prefix) ? prefix : 'openrouter';
if (!provider || (named === undefined && !model)) {
  console.error('usage: node key.ts --model <provider:id> | --provider openrouter|openai|anthropic  [--save] [--check]');
  process.exit(2);
}
const variable = VARIABLE[provider];
const file = (provider === 'openrouter' ? process.env.BOTLAB_KEY_FILE : undefined) ?? join(homedir(), '.config', 'botlab', `${provider}.key`);

/** Reads one line typed at a terminal without showing it. */
function typed(): Promise<string> {
  return new Promise((done) => {
    const input = process.stdin;
    let text = '';
    input.setRawMode(true);
    input.resume();
    input.setEncoding('utf8');
    input.on('data', (chunk: string) => {
      for (const letter of chunk) {
        if (letter === '\r' || letter === '\n' || letter === '\u0004') {
          input.setRawMode(false);
          input.pause();
          process.stderr.write('\n');
          done(text);
          return;
        }
        if (letter === '\u0003') {
          input.setRawMode(false);
          process.stderr.write('\n');
          process.exit(130);
        }
        if (letter === '\u007f' || letter === '\b') text = text.slice(0, -1);
        else text += letter;
      }
    });
  });
}

if (args.has('save')) {
  let key: string;
  if (process.stdin.isTTY) {
    process.stderr.write(`Paste the ${provider} test key and press Enter (it is not shown): `);
    key = await typed();
  } else key = readFileSync(0, 'utf8');
  key = key.trim();
  if (!key || /\s/.test(key)) {
    console.error('key.ts: standard input held no key (or more than one word); nothing was saved');
    process.exit(1);
  }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${key}\n`, { mode: 0o600 });
  // the mode above only applies to a new file
  chmodSync(file, 0o600);
  console.log(`${provider} key: saved to ${file} (mode 600). It is read from there unless ${variable} is set.`);
}

const inEnvironment = Boolean(process.env[variable]?.trim());
const inFile = existsSync(file) && readFileSync(file, 'utf8').trim().length > 0;
if (inEnvironment) console.log(`${provider} key: found in the environment variable ${variable}${inFile ? ` (it is used before the file ${file})` : ''}.`);
else if (inFile) {
  const mode = statSync(file).mode & 0o777;
  const open = (mode & 0o077) !== 0 ? ` Its mode is ${mode.toString(8)}: others on this machine can read it; save it again with --save.` : '';
  console.log(`${provider} key: found in the file ${file}.${open}`);
} else console.log(`${provider} key: not found. It is read from the environment variable ${variable}, or else from the file ${file}.`);

let usable = inEnvironment || inFile;
if (args.has('check') && usable) {
  const { keyStatus } = await import('./models.ts');
  const status = await keyStatus(`${provider}:`);
  console.log(`${provider} key: ${status.ok ? 'accepted' : 'NOT USABLE'} (${status.message})`);
  usable = status.ok;
}
process.exit(usable ? 0 : 1);
