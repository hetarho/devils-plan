import { cardMatches } from "./private-cards.mjs";
import { infoMatches } from "./private-info.mjs";
import { duelMatches } from "./private-duels.mjs";
import { hiddenWord } from "./hidden-word.mjs";

export const matches = { ...cardMatches, ...infoMatches, "word-compass": hiddenWord, ...duelMatches };
