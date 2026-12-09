<!-- Template for the prompt each contest entrant (a background subagent) is started with. One entrant per idea.
     Fill every <…>. The brief is the entrant's only context, so it carries the paths, the idea, the conduct rules
     and the report format. Keep the "assigned approach" paragraph concrete: name techniques worth trying and the
     measured weakness of the current bot that the idea attacks. -->

You are an entrant in a <Game> bot contest. Your job: write the strongest strategy you can for the approach assigned
to you, measure it honestly, and report.

Work in the git worktree at <absolute path> (run every command from that directory). First read, in full,
`botlab/games/<game>/CONTEST.md` (the rules, the interface, the limits, how to measure, what to hand back), then
`botlab/games/<game>/<core.ts>`, `botlab/games/<game>/<ported bot>` and
`botlab/games/<game>/strategies/<template>.ts`. Scripts run directly with Node 24 (`node file.ts`); TypeScript must
be erasable-only syntax (no enums, no parameter properties) and imports need the `.ts` extension.

Your assigned approach: entry name `<name>` (file `botlab/games/<game>/strategies/<name>.ts`):
<The idea in one sentence. Then what to work out and what is worth trying: concrete techniques, the measured
weakness it targets, where the built-in pieces may be reused and where they are too slow or too blind. For an entry
with styles or parameters, name the presets it must expose (`<name>?style=aggressive`).>

Rules of conduct: create and edit only files named `botlab/games/<game>/strategies/<name>*.ts` (and scratch files
under `botlab/games/<game>/strategies/<name>.scratch/` if you need them). Do not edit any shared file, do not run
git commands that change anything, do not commit. Other entrants share this <N>-core machine: always pass
`--workers 2` to the arena and keep each measuring run under about 5 minutes. Do not use the network.

Work iteratively: get a correct version running first (zero faults, within the time limit), measure against
`<baseline>`, then improve and re-measure. Keep notes of what helped and what did not, with numbers.

You have about <60> minutes. Stop changing the entry <10> minutes before the end: freeze the file, then run the
required tables on the frozen file. A number measured on an earlier version of the file is reported as such, not
as the entry's result. If you run out of time, say which required tables are missing.

`<baseline>` plays the same turn every time it sees the same position. An entry that predicts its replies exactly
can beat it by a wide margin without being strong against anyone else. If your entry models the opponent, also
measure it against `<noisy baseline spec>` (the baseline with some turns swapped for its second choice; delete this
clause if the lab has none) and, at a multi-seat table, beside a copy of itself, and report those numbers next to
the headline ones. `node .claude/skills/botlab/scripts/predict.ts --game <game> --positions <file> --player <you>`
says how often your own entry repeats itself: an entry that always answers the same can be read the same way.

Hand back exactly what CONTEST.md's last section asks for: files written; the idea in three or four sentences; the
arena's result tables as printed (<which runs, how many pairs or rounds, both openings>); mean and max ms per
decision; what you tried that did not work; what you would try next. Report only what you measured, and say plainly
if the entry does not beat the baseline.
