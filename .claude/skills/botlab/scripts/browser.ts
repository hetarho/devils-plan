// The part of the kit that runs in a browser: what a lab's model, players and view may import when they are loaded
// into a demo page. Nothing here touches the file system, the network or a process. report.ts loads a lab's
// `kit.ts` hop file as this module.
export * from './types.ts';
export * from './stats.ts';
export { judge, judgeBy, playout, NOISE } from './judge.ts';
export { ruleChoice } from './rules.ts';
export { weaken } from './weaken.ts';
