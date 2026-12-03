# ARCH Local game prototype
> r1 | Runtime and verification for the first playable game

## decisions
- ARCH-1 [o] Use native browser modules and a Node.js HTTP server for the buildless preview. Keep rules shared between solo play and the room server. Store active rooms in process memory.
- ARCH-2 [o] Serve the prototype on loopback by default. Support current Chromium at desktop and mobile viewport sizes for design review. Link-sharing on another device uses the same server address reachable by both devices.
- ARCH-3 [o] Verify puzzle invariants, independent room participants, and browser completion of the solo and room flows.
  - task, before each done commit: `npm test`
  - batch, before code push or final completion: `npm test`

## chg
- r1 261203 initial
