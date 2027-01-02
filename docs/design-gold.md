# CLEAR "Black & Gold": design notes (D64)

The look of Medhanta CLEAR from D64 on. It changes the look and the help texts only: behaviour, rights and the API stay as
they were. Files: `public/gold.css` (loaded last), `public/kit.js` (hero, figures, step diagrams, DataFlow, replay),
`public/home.js` (the home of each role), `public/glossary.js` (hover help + glossary page), `public/peek.js` (hover
previews), `public/timeline.js` (replay order, no DOM), `brand/clear-*-gold*.svg` (the existing CLEAR mark in gold).

## Palette (60-30-10, analogous warm with one complementary accent)

| Role | Colour | Used for |
|---|---|---|
| Paper (60) | `#fbf7ee` page, `#fffdf8` cards, `#f7f0e0` / `#f6ecd2` cream | page, cards, table heads, chips |
| Ink and bands (30) | `#1f1a12` text, `#5c5244` muted, `#15100a` / `#241a0f` / `#2b2014` espresso | text; header, home hero, DataFlow, sign-in |
| Gold (10) | `#c9a227` rich gold, `#ffcf5a` bright gold | on espresso only; fills; the primary button |
| Gold text on paper | `#7a5a12` bronze, `#5a420c` / `#6b4f0f` dark bronze | labels, kickers, active tabs |
| Complement | `#0d5c63` deep teal | links, information |
| Status | ok `#1d6b3a`, warning `#8a4b00`, problem `#b3261e`, information `#0d5c63` | always with a shape: ✓ ! ✕ i |

Rule: gold is never small text on paper (rich gold on ivory is 2.26:1). On paper, gold text is bronze.

## Contrast (WCAG AA, text ≥ 4.5:1), checked by `test/palette.test.js`

| Pair | Ratio |
|---|---|
| text `#1f1a12` on page `#fbf7ee` | 16.17 |
| muted `#5c5244` on page | 7.15 |
| bronze `#7a5a12` on page | 5.95 |
| teal link `#0d5c63` on page | 7.20 |
| espresso on rich gold (primary button, darkest stop) | 7.82 |
| espresso on `#ffd873` (primary button, lightest stop) | 13.80 |
| bright gold `#ffcf5a` on espresso | 12.90 |
| rich gold `#c9a227` on espresso | 7.82 |
| ivory `#f3ead6` on espresso | 15.81 |
| muted ivory `#cbbd9f` on espresso | 10.19 |
| ok / warning / problem / information pills | 5.70 / 5.98 / 5.66 / 6.64 |
| AI notice `#4a3402` on `#fff6df` | 10.94 |
| hero card label `#cbbd9f` on `#3a2b16` | 7.36 |

The test holds 44 pairs and fails if a token in `public/app.css` changes without the list.

## Page anatomy

Section label (bronze, small caps) → title → one-line purpose → "Use it when …" → step bar → content. The label and the
"Use it when" line come from `PAGE_HELP` in `public/ui.js`, so pages keep calling `pageHead(title, sub, ...actions)`.

## Components

- **Hero** (home of each role): the person's open tasks first, one or two actions, up to three real records as a 3D
  stack (each links to its record and shows its hover preview), a slowly turning audit seal behind them.
- **Programme figures**: planned this month, overdue audits, open findings by grade (bars that grow), responses due,
  coverage gaps. Each reads only what the person may already read.
- **Step diagrams** (`flowSteps`): internal, external, vendor and gap; counts at each step; hover says what happens there.
- **How CLEAR connects** (`dataFlow`): pulls (core, master data, ASSURE, TIDE) open their source page in a new tab;
  pushes (CAPA requests to ASSURE; report views) have no link. A product that is not linked shows a dashed tile.
- **Hover help**: dotted words; hover, focus or tap shows the meaning and "Use it when". Page `#/glossary`.
- **Hover previews**: audits, external and vendor audits, suppliers, departments, auditors; from the same read endpoints.
- **AI notice**: "Content has used AI, please check before finalising." on every AI draft.

## Motion

Ease-out entries (`--ease-out`), 30-70 ms stagger, UI transitions ≤ 300 ms, once per view. Replays (the year's audit
programme; gaps found month by month) use real records in date order; the same data plays the same way; autoplay once per
page load; Play/Pause, time slider, speed 1×/2×/4×, skip to end, a caption line; the last frame is the static chart
(`test/timeline.test.js`). With `prefers-reduced-motion`: nothing moves and the final state shows at once. Print: static.

## Print

White paper, the light logo (`brand/clear-logo-gold-light.svg`), bronze headings, a thin gold rule under the title, cream
table heads. No header band, hero, diagrams or replay controls.
