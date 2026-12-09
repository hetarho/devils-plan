#!/bin/bash
# The three measures for one spec against one opponent: book duel, own duel, three seats. Full tables to the log.
# usage: suite.sh <spec> <opponent> <duel pairs> <trio rounds> [skip-book]
cd /home/deep/haeram/.gusta-worktrees/devils-plan-bffa2f08/botlab
spec=$1; opp=$2; pairs=$3; rounds=$4
[ "$5" != "skip-book" ] && node botlab/kit/arena.ts duel --a "$spec" --b $opp --pairs $pairs --workers 2 --opening book --quiet 2>&1
node botlab/kit/arena.ts duel --a "$spec" --b $opp --pairs $pairs --workers 2 --opening own --quiet 2>&1
node botlab/kit/arena.ts trio --focus "$spec" --field $opp --rounds $rounds --workers 2 --quiet 2>&1
