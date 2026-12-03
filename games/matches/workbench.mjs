import { pieceMatches } from "./workbench-pieces.mjs";
import { fenceMatch } from "./workbench-fence.mjs";
import { towerMatch } from "./workbench-tower.mjs";

export const matches = { ...pieceMatches, "loop-fence": fenceMatch, "equation-tower": towerMatch };
