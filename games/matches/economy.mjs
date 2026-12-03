import { auction } from "./economy-auction.mjs";
import { either } from "./economy-either.mjs";
import { gemsMarket } from "./economy-gems.mjs";
import { hit } from "./economy-hit.mjs";
import { market } from "./economy-market.mjs";

export const matches = {
  "branch-choice": either,
  "market": market,
  "gem-exchange": gemsMarket,
  "auction-mosaic": auction,
  "draw-limit": hit,
};
