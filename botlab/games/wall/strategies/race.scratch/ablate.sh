#!/bin/bash
# Runs arena duels for each player spec given, one after another, and prints a one-line summary each.
# usage: ablate.sh <pairs> <opening> spec...
cd /home/deep/haeram/.gusta-worktrees/devils-plan-bffa2f08/botlab
pairs=$1; opening=$2; shift 2
for spec in "$@"; do
  out=$(node botlab/kit/arena.ts duel --a "$spec" --b ${OPP:-engine:expert} --pairs $pairs --workers 2 --opening $opening --quiet 2>&1)
  line=$(echo "$out" | grep -E "^\| $(printf '%s' "$spec" | sed 's/[?.*+]/\\&/g') " | head -2 | tr '\n' ' ')
  echo "$spec :: $line"
done
