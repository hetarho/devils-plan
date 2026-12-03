import { cardMatches } from "./private-cards.mjs";
import { infoMatches } from "./private-info.mjs";
import { duelMatches } from "./private-duels.mjs";

export const matches = { ...cardMatches, ...infoMatches, ...duelMatches };
