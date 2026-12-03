import { matches as arena } from "./arena.mjs";
import { matches as economy } from "./economy.mjs";
import { matches as privateMatches } from "./private.mjs";
import { matches as workbench } from "./workbench.mjs";

export const matches = new Map(Object.entries({ ...arena, ...economy, ...privateMatches, ...workbench }));
