# REVIEW lobby-focus-261212
> st:converted@261212 | scope:apps/web/src | at:afcf3fc | base:ARCH@14

## summary
Keep the default bot setting and start action visually separate.

## findings
- F1 [o] P2 apps/web/src/screens/Lobby.tsx:149–184 and styles/style.css:505: the host select touches the start button ← the positioned next button covers the bottom of the 6 px focus outline and offset →T382

## notes
- Local UX and design delegation until 23:00 KST on 261212. /root/performance reported the T377 baseline at 57a4dd1b. Coordinator checked both selectors, the 2 px focus outline with 4 px offset in design-system.css:57 and the colliding edge in the 390 px fixture. All 18 baseline combinations show no gap. T379 owns the same file first.
- Preserve focus style, field sizes and actions. One reversible spacing rule. Worker runs the task typecheck, integration runs `pnpm test`, E2E stays in CI.

- F1 approved for T382.lobby-focus (20 min). Leave a token-sized gap between the host difficulty field and the adjacent start button. Check with `pnpm exec vitest run --project web apps/web/src/screens/screens.test.ts`. Evidence, target, exact paths and invariants are bound to T382.lobby-focus.
