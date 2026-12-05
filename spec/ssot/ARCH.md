# ARCH Local game prototype
> r4 | Runtime, game source review, and verification

## decisions
- ARCH-1 [o] Use native browser modules and a Node.js HTTP server for the buildless preview. Keep rules shared between solo play and the room server. Store active rooms in process memory.
- ARCH-2 [o] Serve the prototype on loopback by default. Support current Chromium and current Safari on macOS, iOS and iPadOS, at desktop and mobile viewport sizes. Design for the phone-sized touch screen first: every screen appears and is playable by touch on a phone. Link-sharing on another device uses the same server address reachable by both devices.
- ARCH-3 [o] Verify puzzle invariants, independent room participants, and browser completion of the solo and room flows.
  - task, before each done commit: `npm test`
  - batch, before code push or final completion: `npm test`
  - CI, on every push and pull request that changes code: `npm test`

- ARCH-4 [o] For every game derived from a reference, record verification evidence before implementing its rules.
  - Record the episode and time or a direct rules reference alongside each core mechanic. Mark which facts were observed in the footage, stated in the rules or subtitles, supplied by the owner, or established for this site.
  - Review footage for motion, visibility and timing when text sources leave those details unclear. Keep unresolved mechanics open. Request clarification before choosing an unresolved rule that changes play or the outcome, while continuing the independently confirmed work.
  - State the site's original puzzles, settings and scoring alongside the reference. Make any change to a referenced core mechanic explicit before implementation.
  - Write a browser acceptance scenario directly from the evidence and the owner's corrections. Follow it through input and outcome, in addition to checking internal scoring or generated data.
- ARCH-5 [o] Use the site design system for shared visual primitives. →! DESIGN

## chg
- r4 261205 ARCH-2✎ current Chromium for design review → current Chromium and current Safari (macOS, iOS, iPadOS), phone-sized touch screen first.
- r3 261204 ARCH-3✎ task and batch stages only → task, batch and CI stages.
- r2 261203 Establish source-backed game acceptance and a shared design system.
- r1 261203 initial
