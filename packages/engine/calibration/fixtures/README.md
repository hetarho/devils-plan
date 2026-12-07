# Legacy calibration outputs

`legacy-<game>[-<variant>].txt` is the output of the legacy `games/calibration/simulate.mjs` (ARCH-13) for
`<game> --matches 10 --seed 1` (all five bot levels), recorded by `record-legacy.sh` while the legacy code existed.
`legacy-demo.txt` is `demo --matches 20 --seed 1`.

- `pnpm calibrate <game> --matches 10 --seed 1` must print the same table once that game's reference player is ported
  (T186–T189, all ported). `packages/engine/test/calibration.test.ts` compares the header lines of every recorded
  game and the full table of the games whose rates the port reproduces, `demo` included.
- `legacy-market.txt` and `legacy-word-compass.txt` are empty: the legacy simulator crashed on them at the recording
  commit (see the `.err` files). Their ports have no legacy table to match.
