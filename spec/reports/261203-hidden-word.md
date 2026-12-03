# REPORT 261203-hidden-word
> mode:pair | host:local | from:2026-12-03T13:10:00Z | to:2026-12-03T13:20:10Z | push:-

## done

| Mechanic | Episode 11 evidence |
|---|---|
| Setup | Each participant privately chooses one of six sealed envelopes. After everyone selects one of their five nouns, presenters take turns in the drawn order. Round two uses the four remaining nouns in the same envelope. |
| Hint phase | The presenter types a Korean noun and its association score becomes public. The dealer explicitly allows proper nouns as hints and scores 테슬라 during play. A score of 95% or higher ends the hint phase immediately. The presenter has up to ten hints in 15 minutes. If the attempts run out, the highest-scoring available noun is revealed automatically. |
| Guesses | Other players have five minutes to submit a sealed guess. One piece buys an additional guess once per hidden word. Reveal the submissions together. |
| Scoring | Each correct guesser receives one point and the next presenter takes over. If nobody is correct, the presenter earns one, two or three points for the current stage. Finish after every participant presents in two rounds. Double the points in round two. |

The episode explains these rules before the practice turn. [Episode 11 captions](https://www.subtitlecat.com/subs/1813/The.Devil%27s.Plan.S03E11.en.html)

## decided

- Use the site's original envelope words and room piece balance. The same room policy sets the new-room starting piece and final match rewards.
- At the 15-minute hint deadline, reveal the closest unused noun as at the ten-hint limit. Prior clues remain public through the presenter's turn. The site rejects the hidden word itself and repeated hints for that word.
- Use 45-second setup windows and select from the remaining legal choices for an absent participant. Reveal sealed guesses when everyone has submitted or the five-minute deadline expires.
- The site scores known common and proper nouns from public pretrained Korean fastText vectors. The broadcast's exact scoring model is unspecified. [Data sources and build instructions](../../games/matches/word-data/README.md)

## parked

- Season-wide rewards and elimination remain outside this room match.

## checks

- `npm test` passed all 55 tests. Hidden Word checks cover the 93% continuation, the 95% transition, the rejected manual transition, the ten-hint and timing fallbacks, stage scores, private choices, one piece per word, and the second-round word choices.
- Three separate Chrome sessions at desktop and mobile widths passed private envelope selection, the 93% and 95% transitions, rejection of the old manual action, a sealed extra answer, piece debit, simultaneous reveal, and second-round selection from the same envelope.
- After expanding hint vocabulary, `npm test` passed all 56 tests. Desktop and mobile Chromium verified shared scores for 차렵, 모포 and 테슬라, and distinct messages for unknown words, the hidden word and duplicate hints.

## next

- -
