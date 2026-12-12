# REVIEW small-art-261212
> st:converted@261212 | scope:apps/web | at:cbc3287 | base:ARCH@14

## summary
Show the entire object and its printed value in the space the table actually has. Normal motion on a narrow phone exposed two cropped rows. A short landscape screen leaves too little room for the cut pieces.

## findings
- F1 [o] P2 apps/web/src/match/styles/match.css:38–39,664–669: bug: six envelope controls cannot wrap in a space narrower than 317px ← at 320px the last envelope and its label are outside the table →T400
- F2 [o] P3 apps/web/src/play/styles/tables.css:33 and play.css:651 force a single bid rule line beside the coins ← part of the round limit can disappear at 344px or in image-free modes at 360px →T401
- F3 [o] P3 apps/web/src/games/symmetric/symmetric.css:1–9,71–97,120–131,158–170 stacks instructions and controls above and below a short table ← the 844×390 bench has only 130px of height for the paper pieces and the green numbers are 6px →T402

## notes
- Follow-up to the request for consistent illustrated tables by 23:00 KST. Base cbc3287122de3b2fa18b920b6ab0eb31b1546d90. Preserve DESIGN-7, DESIGN-8, DESIGN-11, DESIGN-14 and DESIGN-16. Only adjust space for existing objects and text. No change to assets, shared shell, messages, hidden information, game logic, clues, turn layout stability, input, motion, accessibility or theme settings. No overlap with open work or pull requests.
- /root/tables reported F1–2 in the normal-motion checks. The coordinator checked both browser records and inspected the screenshots. At 320×568 the sixth envelope starts at x303, its label at x315 and the stage ends at x304. The rule ends at x332.23 against a right edge of x328 in the 344px illustrated view, and at x376.49 against x351 in the 360px editor view on WebKit. At 1180px the illustrated rule fits but the editor and terminal lose up to 21.92px. Fit the rule in all three modes.
- /root/artreview proposed F3. The coordinator checked the image and the existing stage container in play.css:27–28,144–149. At 844×390 the bench uses 160×130px between the full width header and dock. Moving the controls beside a visible bench where there is space should improve the grip and printed size without changing the cut, board coordinates or number limit.
- Approved per-task paths and measurements below. F1 may wrap the envelope choices, F2 may wrap only the rule and F3 may position the dock beside the visible bench on short wide screens. Allow 20, 20 and 30 minutes respectively. Require the checks in each task, typecheck and independent review. Compare isolated game components in both browsers. Leave the full suite to shared integration and app E2E to CI. Revert the individual CSS rule on a failed comparison.
