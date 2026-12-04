# Plan DS v1 — Carbon components on the Tanmax DS (Javier 2026-11-28)

Decided (AskUserQuestion 2026-11-28): base = Carbon's `packages/react` (~120 comps, Radix + Base UI 1.6 + react-aria + Tailwind), themed with our tokens; never rebuilt in our `components/ui` (35 comps stay in `main` until cutover). Planned by the Mac session; executed by the VPS session, every code task dispatched to Terra (`grok-task.sh run ... --engine codex@gpt-6.1-terra`), Routing (Javier 2026-11-28, until tomorrow's Claude reset): every non-code task (inventory, DESIGN.md draft, UX judge, verification read) goes to Gemini (Neon via `agy`); every code task to Terra; Claude only dispatches and reads the one-line verdicts. No Fable, no Haiku, no fan-out. Codex exit 4 = quota → stop, never another model.

Measured on `v1-erp` 7e1cfc29: `f5c202ce` already maps Carbon's default theme (`packages/utils/src/themes.ts`, `apps/erp/app/styles/tailwind.css`) to DESIGN.md as HSL + self-hosted Inter; `#96262b` only as focus. DESIGN.md: 197 lines, light-only in `main`; v1 brings light + dark (PLA-E8).

2026 practice applied (cited):
- DTCG 2025.10 is the first stable token format, plus a Resolver module for modes (light/dark, density) — https://www.designtokens.org/tr/2025.10/ · https://www.w3.org/community/reports/design-tokens/CG-FINAL-resolver-20251028/
- Density as a token mode: comfortable/compact on a 4px base, one density per component — https://cloudscape.design/foundation/visual-foundation/content-density/
- shadcn default moved to Base UI 2026-07-02; existing projects stay on their base → no Radix→Base UI migration before the cutover — https://ui.shadcn.com/docs/changelog/2026-07-base-ui-default

| ID | Task | Who | Done when (objective check) |
| --- | --- | --- | --- |
| DS-0 | DESIGN.md v2: 8 sections + dark + density + a Carbon component inventory section; one token source for `main` and v1 | Gemini drafts, Javier approves | `npx @google/design.md@0.3.0 lint DESIGN.md` = 0 errors; Javier approves |
| DS-1 | Inventory: every Carbon component → the tokens/variants it reads, raw hex/radius/shadow found, English strings | Gemini | table with file:line per component; count = number of files in `packages/react/src` |
| DS-2 | Tokens to DTCG 2025.10 (`$type`/`$value`) + resolver modes light/dark × comfortable/compact; generate Tailwind v4 `@theme` for `main` and `themes.ts` for Carbon from the same source | Terra | `bun run tokens:build` reproducible; generated diff = 0 on re-run; `main` CSS values unchanged (snapshot) |
| DS-3 | Theme every Carbon component: no raw hex (`var(--*)`/`color-mix`), intentional radius, hairline over shadow, focus `#96262b`, touch ≥44px | Terra | grep gate: 0 raw hex in `packages/react/src`; typecheck of the package green |
| DS-4 | Spanish (es-MX) for every component string via Carbon's Lingui catalog | Terra | catalog es-MX with 0 missing keys for `packages/react` |
| DS-5 | Viewer `/design` in v1: renders every Carbon component from the real CSS, light/dark/compact | Terra | page lists N components = DS-1 count; Gemini UX judge on 320 px + 1440×900 + scrolled to last row |
| DS-6 | Javier approves the visual result in one Artifact (1440 + 320 side by side) | Javier | his OK |

Wall (build-design-system LEY 1): no code before DS-0 is approved. Order: DS-1 ∥ DS-0 → Javier OK → DS-2 → DS-3 ∥ DS-4 → DS-5 → DS-6. Overlaps the VPS task 1 (Carbon screens in our DS): DS-3/DS-5 replace it, not run beside it.
Nothing runs until Javier says "implementa DS-…".

## Status 2026-11-30 (from the Mac session)
- Done on this branch: 0145a7c8 token source copied from main; f1a0be3d DESIGN.md v2 (lint 0 errors) + docs/design/inventario-carbon.md (123 components, 15 raw colors, 26 palette classes, 12 English).
- Not started: DS-2..DS-5. The Mac has no Codex login; Javier ordered 2026-11-30 that every automated run happens on the VPS. Run each brief below with grok-task.sh --engine codex@gpt-6.1-terra from the VPS, one after another, verify, commit.
- DS-0 approval: Javier sees the result at DS-6 (he ordered «no me pidas más permisos»).
- 2026-11-30 (VPS): v1-erp-ds merged into v1-erp. DS-2 done: Terra patch + Claude fix (Carbon triplets were emitted with `/ alpha`, which breaks the 11 callers that append their own alpha, e.g. `hsl(var(--border) / 0.9)`; now flattened over the mode background, guarded by `scripts/tokens/build.test.mjs`). Routing change (Javier 2026-11-30, AskUserQuestion «Yo hago todo»): Claude executes DS-3..DS-5 directly; the briefs below stay as the task contracts.
- DS-3 done (f7d1f3955d3b): 0 raw colors in packages/react outside the 7 content-color files (DESIGN.md Excepciones); the gate is the conformance check `no-raw-colors-in-react` (`@carbon/checks`), not a vitest under packages/react (house rule: only packages/checks reads source). Radius (`rounded-[2px|3px|4px]` in Chart, BarProgress, ShortcutKey, Checkbox, Tabs) left as is: no DESIGN.md token maps 2–3px.
- DS-4 done: locale is the repo's existing `es` catalog with Mexican vocabulary (liga, pendientes), not a new `es-MX` catalog (resolveLanguage keeps only the language part, and a second Spanish catalog would duplicate 11k messages). `DEFAULT_LANGUAGE` falls back to `es` (`packages/env`, `packages/locale/src/config.ts`). Gate: `packages/locale/src/catalog.test.ts` (every msgid in es/erp.po and es/mes.po has a msgstr). Left in English on purpose: `ErrorBoundary/` (packages/react/AGENTS.md) and the ITAR legal copy in `Acknowledge.tsx`. Component tests stand in for the Lingui macro through `packages/react/vitest.setup.ts`.
- DS-5 done and seen in Chrome at 1440 and 320 (light, dark, compact; 123 cards, no horizontal scroll): route `/x/design` (`apps/erp/app/components/DesignViewer/`), catalog equal to the 123 inventory rows (`catalog.test.ts`), 108 entries with a demo, 15 utilities named without one. Shown as unavailable: `ActionBar` (the barrel exports its hook, not the bar), `Brackets` (not exported, no importer), `ActionPresentation` (only its provider is exported). Mode and density toggles save the real preferences (`ROOT_ACTION_SAVE`); `<html data-density>` follows Carbon's density (`root.tsx`). Type scale classes added (`text-title|body|field|ui|meta`; `field` is the 15px input size, since `text-input` collides with `--color-input`). The mode toggle calls the Appearance switch (`startModeTransition`): the class flips at once, the inline theme vars on `<html>` refresh on the next load, as in Appearance. The Date demo renders client-only (pickers read the browser zone; on the server they broke hydration of the whole page). Local stack on the VPS: `crbn up --isolated --no-portless` (no sudo proxy); the dev seed now writes the Carbon `user` row itself (`bootstrap.ts`), because #716 removed the auth trigger it relied on.
- DS-6 approved by Javier 2026-12-01 (Artifact https://claude.ai/artifact/39mScbThbeRvjne6XrNjzo: light, dark, compact at 1440 + 320). Plan closed.

## Brief DS2

```text
Repo: tanmax-admin v1 (Carbon ERP fork, pnpm/turbo monorepo, Remix/react-router app `apps/erp`, components in `packages/react`). Task DS-2 of the design-system plan. Contract: `DESIGN.md` at the root (v2, read it fully first) and `docs/design/inventario-carbon.md`.

Goal: ONE token source generates Carbon's theme, with modes light/dark × comfortable/compact.
1. Extend `tokens/source/*.tokens.json` (DTCG 2025.10: `$type`/`$value`, aliases `{a.b}`) with the dark values and the density tokens DESIGN.md declares (same semantic names in every mode). Do not change any existing light value.
2. Extend `scripts/tokens/build.mjs` (keep its current `tokens/generated/tokens.css` output byte-identical for light) so it also emits `tokens/generated/carbon-theme.css`: `:root` (light, comfortable), `.dark` (dark), `[data-density="compact"]` (compact), as the CSS variables Carbon's Tailwind config and `packages/utils/src/themes.ts` read (HSL triplets where Carbon expects `H S% L%`).
3. Make `apps/erp/app/styles/tailwind.css` import the generated file and remove the hand-written duplicate values there; make the `zinc` (label "Tanmax") preset in `packages/utils/src/themes.ts` read the same values (no second hand copy). Add `"tokens:build": "node scripts/tokens/build.mjs"` to the root package.json if missing.
4. Add a vitest in `packages/utils` (or a node test next to the script) asserting: re-running the build yields no diff; every semantic token exists in light and dark; compact control height < comfortable.
Constraints: no raw hex outside `tokens/source`; no new dependencies; AGPL header on new files under packages/apps (copy the SPDX header style of themes.ts). Never read `.env*`.
```

## Brief DS3

```text
Repo: tanmax-admin v1 (Carbon ERP fork). Task DS-3. Contract: `DESIGN.md` (read fully) + `docs/design/inventario-carbon.md` (the rows with raw colors / arbitrary radius / shadow).
Goal: every component in `packages/react/src` reads only design tokens.
- Replace every raw hex/rgb/hsl literal and Tailwind palette class (e.g. `bg-zinc-100`, `text-red-500`) with the semantic CSS variables/Tailwind theme classes that `tokens/generated/carbon-theme.css` defines (`var(--*)` or `color-mix()`); status colors map to success/warning/destructive/info, never the accent.
- Radius: use the DESIGN.md shape tokens; shadows: hairline borders over shadows except overlays (dialog, popover, menu) per DESIGN.md Elevation.
- Focus ring uses the accent token (#96262b via its variable) everywhere; interactive targets ≥44px on touch (`pointer: coarse`) per DESIGN.md density.
- Density: components with a size/height read the density tokens so `[data-density="compact"]` shrinks them; one density per component.
- Add a test `packages/react/src/__tests__/no-raw-colors.test.ts` that scans `packages/react/src/**/*.tsx` and fails on any hex/rgb()/hsl() literal or Tailwind palette color class outside an allow-list file (empty allow-list unless DESIGN.md Excepciones names one).
No behaviour changes, no API changes to component props, no new deps. Never read `.env*`.
```

## Brief DS4

```text
Repo: tanmax-admin v1 (Carbon ERP fork). Task DS-4. Contract: `DESIGN.md` + `docs/design/inventario-carbon.md` (English strings column).
Goal: every user-visible string in `packages/react/src` renders in Mexican Spanish (es-MX, tú form, product vocabulary of DESIGN.md / Mexican business terms: «Pedido», «Cotización», «Cliente», «Proveedor», «Factura»).
- Carbon already uses Lingui (`@lingui/react`). Wrap every hard-coded English string with Lingui (`t`/`Trans`/`msg`) following the patterns already used in the package; then add/complete the `es-MX` catalog (find where Carbon keeps locales: `grep -rn "lingui" --include=*.ts* -l packages apps | head`) and make es-MX the default locale of `apps/erp`.
- Run the Lingui extract/compile scripts the repo already declares; the es-MX catalog must have 0 missing translations for messages coming from `packages/react`.
- Add a test asserting es-MX has no missing keys for `packages/react` messages.
No API changes, no new deps. Never read `.env*`.
```

## Brief DS5

```text
Repo: tanmax-admin v1 (Carbon ERP fork, app `apps/erp`, react-router file routes in `apps/erp/app/routes`). Task DS-5. Contract: `DESIGN.md` + `docs/design/inventario-carbon.md`.
Goal: a viewer route `/x/design` (authenticated area like the other `x+` routes; if auth blocks local dev, add it under a public dev-only route guarded by `process.env.NODE_ENV !== "production"`) that renders EVERY component of `packages/react/src` listed in the inventory, grouped by DESIGN.md sections (Colors swatches read from the real CSS variables at runtime via getComputedStyle — never a copied value list; Typography; Shapes; Elevation; Components with their variants/states: default, hover-forced, focus, disabled, error, loading).
- Controls on top: theme light/dark, density comfortable/compact (sets `data-density`), all in Spanish.
- Mobile-first: no horizontal page scroll at 320px; tables inside `min-w-0` containers.
- Add a test that the number of components rendered equals the number of component rows in `docs/design/inventario-carbon.md`.
No new deps. Never read `.env*`.
```
