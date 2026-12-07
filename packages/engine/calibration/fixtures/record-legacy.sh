#!/bin/sh
# Records the legacy games/calibration/simulate.mjs output (seed 1, 10 matches per level) for every adapter into
# legacy-<game>[-<variant>].txt. Run once from the repository root while games/calibration exists.
out=packages/engine/calibration/fixtures
run() {
  name=$1; shift
  node games/calibration/simulate.mjs "$@" --matches 10 --seed 1 > "$out/legacy-$name.txt" 2> "$out/legacy-$name.err" || echo "failed $name" >> "$out/legacy-failed.log"
}
for g in draw-limit gem-exchange market auction-mosaic rect-sum spot-diff card-program color-path coin-trace word-compass gradation equation-code piece-fit symmetric loop-fence equation-tower memory-hands secret-code branch-choice cube-count flag-memory shelf wall gomoku roulette; do
  run "$g" "$g" &
  while [ "$(jobs -r | wc -l)" -ge 6 ]; do sleep 2; done
done
run rect-sum-team rect-sum --variant team &
run rect-sum-exile rect-sum --variant exile &
wait
