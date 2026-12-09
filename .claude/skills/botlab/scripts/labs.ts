// Finds a game's lab. Labs live in the project, not in the kit: <root>/games/<game>/lab.ts, where <root> is
// BOTLAB_ROOT or ./botlab under the directory the command runs in. BOTLAB_LAB names another file than lab.ts
// (to try a rewritten lab beside the one in use).
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { GameLab } from './types.ts';

export const labRoot = (): string => resolve(process.env.BOTLAB_ROOT ?? 'botlab');

const labs = new Map<string, GameLab>();

export async function loadLab(game: string): Promise<GameLab> {
  let lab = labs.get(game);
  if (!lab) {
    const file = resolve(labRoot(), 'games', game, process.env.BOTLAB_LAB ?? 'lab.ts');
    if (!existsSync(file)) {
      throw new Error(`no lab for game "${game}" at ${file} (run from the project root, or set BOTLAB_ROOT)`);
    }
    lab = ((await import(pathToFileURL(file).href)) as { default: GameLab }).default;
    labs.set(game, lab);
  }
  return lab;
}

/** Command-line flags as a map: `--name value`, or `--name` alone for "true". */
export function flags(words: readonly string[]): Map<string, string> {
  const args = new Map<string, string>();
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] as string;
    if (!word.startsWith('--')) continue;
    const value = words[index + 1];
    if (value === undefined || value.startsWith('--')) args.set(word.slice(2), 'true');
    else {
      args.set(word.slice(2), value);
      index += 1;
    }
  }
  return args;
}

/**
 * An option entry is a player spec, or `alias=spec` to give it a short name (the alias is what tables, rules and
 * reports call it). The `=` of an alias comes before any `?` of the spec: `defensive=tuned?openBorder=1.2`.
 */
export function option(entry: string): { name: string; spec: string } {
  const equals = entry.indexOf('=');
  const query = entry.indexOf('?');
  if (equals > 0 && (query < 0 || equals < query)) return { name: entry.slice(0, equals), spec: entry.slice(equals + 1) };
  return { name: entry, spec: entry };
}
