// Atlas frame names to their indexes. Apart from match-art.ts so the games' art files can read it at load time.

export const frames = <T extends string>(names: readonly T[]): Readonly<Record<T, number>> =>
  Object.freeze(Object.fromEntries(names.map((name, index) => [name, index])) as Record<T, number>);
