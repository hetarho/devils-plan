// Module hooks for the golden recorder: server.mjs loads the seeded crypto, keeps its room map on
// globalThis.goldenRooms and exports roomState. The legacy file itself is not changed.
import { registerHooks } from "node:module";

const seeded = new URL("./seeded-crypto.mjs", import.meta.url).href;
const edits = [
  ['import { randomBytes, randomInt } from "node:crypto";', `import { randomBytes, randomInt } from ${JSON.stringify(seeded)};`],
  ["const rooms = new Map();", "const rooms = globalThis.goldenRooms = new Map();"],
];

registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.startsWith("file:") || !url.endsWith("/server.mjs")) return result;
    let source = String(result.source);
    for (const [from, to] of edits) {
      if (!source.includes(from)) throw new Error(`golden hooks: server.mjs no longer contains ${from}`);
      source = source.replace(from, to);
    }
    return { ...result, source: `${source}\nexport { roomState as goldenRoomState };\n`, shortCircuit: true };
  },
});
