#!/bin/bash
# Runs duel measurements one after another: queue.sh <log> <opening> <pairs> spec...
cd /home/deep/haeram/.gusta-worktrees/devils-plan-bffa2f08/botlab
log=$1; opening=$2; pairs=$3; shift 3
for spec in "$@"; do
  start=$(date +%s)
  out=$(node botlab/kit/arena.ts duel --a "$spec" --b engine:expert --pairs $pairs --workers 2 --opening $opening $EXTRA --quiet 2>&1)
  row=$(echo "$out" | grep -E "^\| (rollout|A )" | grep -v "^| A " | head -1)
  conduct=$(echo "$out" | grep -E "^\| rollout" | tail -1)
  echo "$spec | $opening | $row | $conduct | $(( $(date +%s) - start ))s" >> $log
done
echo done >> $log
