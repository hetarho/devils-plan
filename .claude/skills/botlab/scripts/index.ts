// What a game's lab and its strategies import from the kit.
export * from './types.ts';
export * from './stats.ts';
export { chooser } from './chooser.ts';
export { direct } from './direct.ts';
export { judge, judgeBy, playout, NOISE } from './judge.ts';
export { ask, chat, decide, keyStatus, spent, type Ask, type Choice } from './models.ts';
export { labelMap, question, type Candidate, type Question } from './question.ts';
export { ruleChoice } from './rules.ts';
export { weaken } from './weaken.ts';
