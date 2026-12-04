import { pieceMatches } from "./workbench-pieces.mjs";
import { fenceMatch } from "./workbench-fence.mjs";
import { towerMatch } from "./workbench-tower.mjs";

import { symmetryMatch } from "./workbench-symmetry.mjs";

export const matches = { ...pieceMatches, symmetric: symmetryMatch, "loop-fence": fenceMatch, "equation-tower": towerMatch };
