# Motion s3: panels, dialogs, menus, toasts, palette. Implementation plan

Status: plan / draft · 2026-11-28 · run `run-24209be3-a48b-4f12-a7a1-b7eb02530254`, segment `s3` of 4 · `native` (workers never commit, spawn, publish or approve) · branch `feat/motion-s3` from `selfhost` `1e26611` (s1 and s2 merged and deployed, PR #10 and #11).

**Goal:** dialogs, the palette and sheets come in on the `panel` spring; sheets close at once (the 550 ms input hold of Basecoat's drawer goes); menus, toasts, the search and feedback modals, tabs, `<details>`, the label picker, the offline banner, the logout dialog and the phone sidebar get a short entrance; a pending delete lets its neighbours slide up and Undo brings the row back with a fade and a flash. Closing anything frees input at once. Two stage-2 leftovers are closed here: the late `close` event in `ui/dialog.js` and the unverified WebKit click-through on a closing dialog. The offline snapshot stays unchanged.

**Architecture:** the layer stays two static files (design §6.1). `ui/motion.js` gets two small preset options (`list-enter` cap and step, a signed `fade-up` offset); `ui/motion-presets.js` gets one new section, *overlays and reveals*: four presets (`panel-in`, `menu-in`, `toast-in`, `sidebar-sheet`) and a **selector registry** that the body observer, one new `<html>` class observer and one `toggle` capture listener consult. No module calls the layer: `ui/dialog.js` changes only to make sheets close natively and to fix its late `close` listener. `styles/motion.css` takes the CSS half (open-state transitions handed to the presets, native sheet exit, menu timing, toast keyframes off, sidebar folds on tokens). Three settings partials opt their pending-delete containers into FLIP with `data-motion-flip`.

**Tech stack:** anime.js 4.5.0, htmx 2.0.4, Basecoat 1.1.0, Tailwind 4, Jinja2, node:test, jsdom, Playwright, pytest; no new dependencies.

**Design:** `docs/arh-w-dev/designs/2026-11-28-motion-design.md` (sha256 `8313dc206422…`, unchanged), §10 point 3 with §6.2, §6.3 (catalogue), §6.4.2 points 1–3, §6.5, §6.7, §6.10, §6.11, §6.14, §7 (stage-3 rows), §9. Owner (§15): Undo countdown bar **no**. As built: `/projects/readfine/specs/spec-motion.md` (stage 2), backlog "Motion stage 2 follow-ups". Stage-2 plan for format and conventions: `docs/arh-w-dev/plans/2026-11-28-motion-s2-lists-article-plan.md`.

## Коротко для владельца

1. Диалоги, палитра и листы появляются пружиной (не дольше 400 мс). Лист закрывается сразу: страница за ним снова кликается в тот же момент, а не через полсекунды.
2. Меню раскрывают пункты коротким каскадом, тосты выезжают снизу, поиск, отзыв, вкладки, раскрывающиеся разделы и выбор меток появляются коротко.
3. Отложенное удаление (источники, метки, фильтры): строка исчезает сразу, соседи подъезжают; Undo возвращает строку с плавным появлением и вспышкой. Полосы обратного отсчёта нет (ваше решение).
4. Телефонное меню выезжает слева пружиной и уезжает за 165 мс, не мешая нажатиям.
5. Офлайн-баннер появляется сверху один раз (не на каждой смене счётчика), диалог выхода «выпрыгивает».
6. Закрыты долги этапа 2: потеря фокуса после быстрого повторного открытия диалога и непроверенный клик сквозь закрывающийся диалог в Safari.
7. Офлайн-снимок не меняется, экраны в покое не меняются.

## Reconciliation with stage 2 as built

What the draft got wrong, or what the code forces. Each point is settled here; questions are in "Decided questions".

1. **No module calls presets (draft s3-T3, s3-T4 contradict invariant 9 and the guard).** The draft had `ui/dialog.js` call presets in open/close hooks and `ui/pending.js`, `ui/toast.js`, `ui/palette.js`, `ui/shell.js` and the admin sidebar "consume presets". Invariant 9 allows four outside calls, and `ALLOW` in `scripts/check-motion-calls.mjs:58-66` lists exactly those. Everything is observed by the layer: `open` on dialogs, `aria-hidden` on popovers, `childList` on `#toaster`, `#rf-palette-results`, the banner slot and `<body>`, `hidden` on pending rows, the `<html>` class for the phone sidebar, `toggle` for `<details>`. `ALLOW` and the guard are **unchanged** in s3; the only module edit is `ui/dialog.js` (native sheet close, design §6.4.2 point 2, plus the stage-2 follow-up 1).
2. **Q2 of the draft is forced, not a choice.** §6.2, §6.5 and §8 put `data-motion` defaults and a `motion=none` switch into the macros of `templates/ui/{overlay,display,forms,nav}.html`. Those files, `app/partials/sidebar.html`, `label_picker.html` and `palette.html` sit under the snapshot guard (`git diff --quiet 1e26611 -- backend/app/templates/app/partials backend/app/templates/ui …`, branch checks below). Overlays are bound by **registry selectors** in `motion-presets.js`, as s2 did for rows and stars (§6.2 last paragraph, §6.7). No macro gets `data-motion`; `motion=none` does not exist. Reported under "Design stage 3: what cannot be done as written".
3. **A registry does not exist yet.** As built, `entranceOf` (`motion-presets.js:239-242`), `ENTRANCES` (`:218`) and `enterRevealed` (`:344-363`) read only the `data-motion` attribute. s3-T1 adds a selector registry consulted by the same observer callbacks (`onMutations`, `:365-383`).
4. **Reveal-only entries, never `data-motion` semantics.** `arrive()` (`:267-308`) plays a container's `data-motion` on every new child, and `#label-picker`, `#search-modal-content` and `#feedback-modal-content` are swap targets re-filled on every opening. Their registry entries fire on the reveal signal only (`class` token `hidden` removed), never on swapped-in children.
5. **Presets of the draft.** `exit-fade` and `exit-collapse` no longer exist (§6.3 last line); exits are CSS. The draft's "palette" and "tabs indicator" presets are not in §6.3: palette results use `list-enter` with a smaller cap (§7), a tab panel uses `fade-up-short`, the tab indicator stays Basecoat CSS. The phone sidebar is one preset `sidebar-sheet` (point 8).
6. **Two small core options (`motion.js`).** §7 asks for palette results as "`list-enter` (≤ 6 items, 15 ms step)", but `list-enter` (`motion.js:347-370`) reads only the tokens (10, 20 ms). §6.5 asks the banner to `fade-up` "from above (`translate` 0 −8px)", but `fadeUp` (`:307-311`) only moves up from +8 px. s3-T1 adds `opts.max` / `opts.step` to `list-enter` (only lower than the tokens) and a signed `opts.dy` to `fade-up` / `fade-up-short` (magnitude at most the preset's own). Trace names stay `list-enter` and `fade-up`, as §9 e2e 1 and 6 expect.
7. **`panel-in` must not race a CSS transition.** `.dialog > *`, `.alert-dialog > *` and `.command-dialog > .command` transition `all` (`scale` from `@starting-style` 95 %), `.drawer > *` transitions `translate`. If the open state keeps those properties in `transition-property`, `restValue()` (`motion.js:192-198`) reads a mid-transition value and the CSS transition outlives the spring (double animation, §6.8 rule 2). s3-T2 removes `scale` (dialog family) and `translate` (sheets) from the open state's transition; browser acceptance checks one animation per property and no `CSSTransition` on it.
8. **Phone sidebar keys.** `definePreset` (`motion.js:276-292`) allows `transform` and `visibility` only with `exception: 'visibility'`, and §9 item 10 wants exactly one preset with an exception. The open (transform from `translateX(-100%)`, backdrop opacity) and the close (`transform` plus `visibility: [visible, visible]`) are therefore **one** preset `sidebar-sheet` with `opts.open`; §7 calls the open "`panel-in` from the left", the trace name is `sidebar-sheet`.
9. **Pending-delete FLIP needs only markup.** The FLIP code of s2 (`motion-presets.js:401-571`) already snapshots at a trusted click (capture, before `pending.js:351`) and finds the boxes of `[data-rf-delete]` rows (`deleteBoxes`, `:462-467`); no template sets `data-motion-flip` yet (s2 Carry-over called it "already supported"). s3-T4 marks the labels `<ul>` (`labels_list.html:14`), the filters `<ul>` (`filters_list.html:31`) and the sources `<tbody>` (`feeds_list.html:107`). These partials are outside the snapshot closure. The relevance chips row (`settings/_relevance_suggestions.html`) is stage 4 (§7 row "Релевантность", §10 point 4).
10. **Sidebar folds.** The 200 ms `max-height` and chevron transitions live in `sidebar.html:382-384` (`@layer utilities`) and its offline mirror `offline/templates.js:758-760`, both frozen (point 2, drift goldens). `motion.css` is imported unlayered (`input.css:34`), so an override there wins over the layered rule; s3-T2 retunes them to `--t-fast-max` from `motion.css` only.
11. **Stage-2 additions the draft did not know.** None needs a change, two need care: `settle:0ms` (`settleAtOnce`, `motion-presets.js:140-146`) is added only to swaps of the inline article and of AI blocks (`:956-963`) and by the detail transition, so no overlay swap changes timing and no s3 registry entry waits for `htmx:afterSettle`; `data-rf-vt-leaving` (`motion.js:645-652`) already covers sheets, because a natively closed `.drawer` is a `dialog:not([open])` still displayed during its exit; the held detail swap and `transition(…, {instant})` touch no overlay. The palette close guard (`palette.js:250-255`, commit `04b1f93`) is the model for the `dialog.js` fix.
12. **Draft line references** were read at `8281192`; all references below are re-read at `1e26611`.

## Global Constraints

- Everything from the s1 and s2 plans' Global Constraints still holds: anime 4.5.0 public API in `motion.js` only; `motion-presets.js` calls only `RFMotion.play`, `definePreset`, `reduced`, `tokens`, `springEase` and `_layer`; the five engine rules; keys `opacity`, `scale`, `translate`, plus `transform`/`visibility` **only** in `sidebar-sheet`; durations 125/165/300/400/700 ms; springs as s2; frequent ≤ 165; nothing past 700; reduced motion → no preset, `activeCount()` 0, no inline style.
- No animation delays state or input: a closing overlay drops modality and `inert` in the same task; removals, `hidden` and class changes happen as today.
- **Invariant 9 unchanged:** no new `RFMotion.` call outside the two layer files; `ALLOW` unchanged; `node scripts/check-motion-calls.mjs` → `OK` after every task.
- The layer never writes text or structure into elements other code owns (inv. 6); it marks nothing new except `data-motion-done` where s2 already does.
- **Snapshot closure is read-only** (s2 list: `app/partials/{ai_blocks,…,story_block}.html`, `ui/{display,forms,nav,overlay,readfine}.html`) and, for this stage, all of `backend/app/templates/app/partials` and `backend/app/templates/ui`, `offline/templates.js`, `services/sync/__init__.py`; `OFFLINE_TEMPLATE_VERSION` stays `7`, hash `6a5a389617b4977d`.
- Static `<script src>` only; CSP unchanged; colours from tokens; resting screens pixel-identical (inv. 8). Reduced motion never sets `transition: none` on an overlay (inv. 11).
- **Generated files belong to s3-T5** (`backend/app/static/css/tailwind.css`, `docs/ui-dom-contract.md`, `backend/tests/fixtures/dom_contract/*`). Before it the only excused gaps are missing contract items, a stale `tailwind.css` and stale contract goldens.
- **Tests:** at most **6** new test cases per task (tasks are larger than in s2; table-driven cases cover several surfaces); rewrites are named; no weakened tests; stop after 3 failed approaches.
- **Flaky browser tests are bugs, not noise.** A failing or intermittent case in `offline.spec.mjs` (logout) or in the palette tests is diagnosed to a test or product cause, as in `f106987` (two races in the logout tests) and `04b1f93` (late `close` dropped the palette search). Never retry to green, loosen a bound, `test.skip` or `fixme` it.

### Test environment

`/bin/sh -c` from `/projects/readfine/ui-redesign`, no `ARH_W_DEV_*`. Present: `backend/.venv`, `node_modules`, vendored anime/Basecoat/htmx, Chrome, WebKit.

- Node: `TMPDIR=/var/tmp node --test <files>` → `ℹ fail 0`.
- No-database pytest uses the dummy URL `postgresql+asyncpg://readfine:readfine@127.0.0.1:4253/rf_motion_nodb`.
- E2E, visual, full pytest: throwaway `rf-int-pg-motion` (rootless docker, `postgres:16-alpine`, tmpfs, `127.0.0.1:4253` only, db `readfine_e2e`) through `sh scripts/motion-e2e-db.sh` with `uv` on `PATH` (`export PATH="$HOME/.local/bin:$PATH"`). Never 4250, `readfine_pytest`/`readfine_test` or production (`db-guard.mjs` refuses). One heavy check at a time; afterwards `docker rm -f rf-int-pg-motion`. Scratch CSS: `/var/tmp/rf-s3-<task>css`.
- jsdom tests load the real `motion.js` and `motion-presets.js` with a stub `anime.waapi` (as `tests/js/motion-enter.test.mjs`), trace on; `getBoundingClientRect`/`checkVisibility` stubbed per element. jsdom has no `showModal`: tests polyfill it as `tests/js/ui-dialog.test.mjs:8-30` does.

## Review Focus

1. **Input is never held:** a sheet closed by `data-rf-close`, Escape or the backdrop is not `:modal` in the same task and a click behind it 30 ms later lands; the same for a dialog, the palette, a menu, a toast and the phone sidebar. → s3-T2, s3-T3; s3-T6 case 2.
2. **One animation per property:** `panel-in` and the Basecoat open transition never both move `scale`/`translate`; the toast's `toast-up` keyframes are off when `toast-in` plays. → s3-T2; s3-T6 case 3.
3. **Reveal-only entries:** re-filling the label picker, search or feedback content while open plays nothing; a banner re-render with a new count plays nothing; a hidden pass of `pending.js` on `htmx:afterSwap` plays no FLIP. → s3-T1 cases 5, 6.
4. **Focus and modality:** the `dialog.js` fix keeps focus return for every way of closing, and a late `close` from the previous opening leaves the reopened dialog alone. → s3-T3.
5. **The one exception:** only `sidebar-sheet` carries `exception: 'visibility'`, and no inline `transform`/`visibility` stays on `#sidebar`. → s3-T1 case 4; s3-T6 case 4.

## File map

| Files | Task |
|---|---|
| `backend/app/static/js/ui/motion.js`, `backend/app/static/js/ui/motion-presets.js`, new `tests/js/motion-overlays.test.mjs`, new `tests/js/motion-reveals.test.mjs` | s3-T1 |
| `styles/motion.css`, `tests/js/motion-css.test.mjs` | s3-T2 |
| `backend/app/static/js/ui/dialog.js`, `tests/js/ui-dialog.test.mjs` | s3-T3 |
| `backend/app/templates/settings/partials/{feeds_list,labels_list,filters_list}.html`, `backend/app/templates/dev/ui.html`, `backend/tests/test_dev_ui.py`, new `backend/tests/test_motion_markup.py` | s3-T4 |
| `backend/app/static/css/tailwind.css`, `docs/ui-dom-contract.md`, `backend/tests/fixtures/dom_contract/*` | s3-T5 |
| new `tests/e2e/motion-overlays.spec.mjs`, `tests/e2e/motion.spec.mjs`, `tests/e2e/offline.spec.mjs`, `tests/e2e/motion-helpers.mjs`, `tests/e2e/fixtures/seed.py` | s3-T6 |
| `CLAUDE.md`, `CHANGELOG.md`, `backend/app/content/features.yml`, `FEATURES.md` | s3-T7 |

## Tasks

### Task s3-T1: The layer: overlay presets, the selector registry and its wiring

**Size** L · agent: worker · blocked_by: — · verifierRequired: true

**Files:** `backend/app/static/js/ui/motion.js` · `backend/app/static/js/ui/motion-presets.js` · `tests/js/motion-overlays.test.mjs` (new) · `tests/js/motion-reveals.test.mjs` (new)

**Checks** `[{"id":"s3-T1-js","name":"layer parses; overlay and reveal tests; s2 suites stay green; guard","cmd":"node --check backend/app/static/js/ui/motion.js && node --check backend/app/static/js/ui/motion-presets.js && TMPDIR=/var/tmp node --test tests/js/motion-overlays.test.mjs tests/js/motion-reveals.test.mjs tests/js/motion.test.mjs tests/js/motion-presets.test.mjs tests/js/motion-enter.test.mjs tests/js/motion-flip.test.mjs tests/js/motion-state.test.mjs tests/js/motion-counters.test.mjs tests/js/motion-article.test.mjs tests/js/motion-swipe.test.mjs tests/js/motion-vt.test.mjs tests/js/motion-detail-vt.test.mjs tests/js/ui-pending.test.mjs tests/js/ui-toast.test.mjs tests/js/ui-palette.test.mjs && node scripts/check-motion-calls.mjs","timeoutSec":600}]`

**Interfaces.**
- Consumes: as-built `motion.js` (`fadeUp` `:307-311`, `list-enter` `:347-370`, `definePreset` `:276-292`, `run()` `:202-252`); `motion-presets.js` bookkeeping (`onMutations`, `handled`, `replacingHas`, `rendered`, `inView`, `DONE`, `SKIP`, the body observer `:365-399`, FLIP `:401-571`, local `springStep` `:592-595`); markup hooks (all existing, none added): `dialog.dialog|.alert-dialog|.command-dialog|.drawer[data-side]` (`ui/overlay.html:135-190`, `ui/nav.html:120`), `[data-popover]` with `[role=menu]` (`ui/overlay.html:92-102`), `#toaster` and `.toast > .toast-content > section > h2` (`ui/toast.js:108-150`), `#rf-palette-results` (`palette.js:77-80`), `#search-modal-overlay` / `#search-modal-content` (`main.html:174-185`), `#feedback-modal-overlay` (`main.html:189-207`), `#label-picker` (`main.html:214`, shown by `app.js:2845-2867`), `[role=tabpanel]` (Basecoat `tabs.min.js`), `<details>`, `[data-rf-delete-key]`, `[data-rf-pending-empty]`, `[data-rf-pending-sep]` (`pending.js:125-190`), `[data-rf-slot="offline-banner"]` (`main.html:293`, filled by `offline/page.js:1074-1077`), `[data-rf-logout-dialog]` / `[data-rf-logout-busy]` (`page.js:693-704`, `:712`, `:741`), `.mark-read-row` / `.feed-nav-row` with `touch-active` (`shell.js:307-319`), `html.mobile-sidebar-open` with `html[data-bucket="small"][data-sidebar-mode="hideable-up"]`, `#sidebar`, `#mobile-sidebar-backdrop` (`base.html:251-264`).
- Produces (design §6.3, §6.4.1 point 3, §6.4.2, §6.5, §6.7):
  - **`motion.js`, options only:** `fade-up` / `fade-up-short` builds take `opts.dy` (finite number, `|dy|` ≤ the preset's own distance 8 / 4, else the default) → `translate: ['0px ' + dy + 'px', 'rest']`. `list-enter` takes `opts.max` (integer, used only when 1 ≤ max < `--rf-stagger-max`) and `opts.step` (ms, used only when 0 < step < `--rf-stagger-step`); the hold step for items past the cap uses the same max and step. Header comment (`:1-21`) names both options. No other core change; line count reported.
  - **`motion-presets.js`, new last section `// === overlays and reveals (s3-T1)`**, listed in the header (`:11-17`) with §6.4.2, §6.5, §6.7.
  - Presets (all `definePreset`):
    - `panel-in`: keys `['translate', 'scale']`, budget `--t-med-max`; build `(t, {from = 'scale'})`: `'scale'` → `scale: [0.95, rest]`; `'right'` → `translate: ['100% 0px', rest]`, `'left'` → `['-100% 0px', rest]`, `'bottom'` → `['0px 100%', rest]`, `'top'` → `['0px -100%', rest]`; one `springStep(…, 'panel', --t-med-max)`.
    - `menu-in`: keys `['opacity', 'translate']`, budget 220 (not frequent); build `(t, {items})`, items default: the menu items of `t` (`[role=menuitem], [role=menuitemradio], [role=menuitemcheckbox]`, not `[aria-hidden=true]`); the first 8 in view get `opacity: [0, rest], translate: ['0px -4px', rest]`, duration `--t-fast`, delay `i × 12`.
    - `toast-in`: keys `['translate', 'scale']`, budget `--t-med-max`; `translate: ['0px 100%', rest], scale: [0.96, rest]`, spring `panel`.
    - `sidebar-sheet`: keys `['transform', 'visibility', 'opacity']`, `exception: 'visibility'`, budget `--t-med-max`; build `(t, {open = true, backdrop})`: open → `transform: ['translateX(-100%)', rest]` with spring `panel`, plus, when `backdrop` is a connected element, `opacity: [0, rest]` on it over `--t-fast-max`; close → `transform: ['translateX(0px)', rest], visibility: ['visible', 'visible']` over `--t-fast-max`, `--rf-ease-in`. The only preset in either file with an exception.
  - **Registry** (one frozen table, each entry `{selector, signal, play(el, record)}`), consulted by the existing body observer callbacks; an element that matches no entry costs one `matches` per record (§6.10). Signals and actions:
    - `open` added (`REVEAL.open`) on `dialog.dialog, dialog.alert-dialog, dialog.command-dialog` → `panel-in` on its first element child, `{from: 'scale'}`; on `dialog.drawer` → `panel-in` on its first element child, `{from: data-side or 'bottom'}`.
    - `class` token `hidden` removed (`REVEAL.class`) on `#search-modal-overlay` → `panel-in` `{from: 'scale'}` on `#search-modal-content`; on `#feedback-modal-overlay` → the same on its panel (the last element child, the one without `data-action`); on `#label-picker` → `pop` on the picker; on `#detail-share-picker` (the phone «поделиться» menu, a class-toggled `div`, `main.html:218`, opened by `app.js:3615-3630`) → `menu-in` on it with `items` = its `button` children.
    - `aria-hidden` `true` → other on `[data-popover]` holding a `[role=menu]` → `menu-in` on that menu (a popover without a menu gets nothing: CSS only, §6.5).
    - `hidden` removed on `[role=tabpanel]` → `fade-up-short` on it; on `[data-rf-delete-key]` → `fade-up` and `flash` on the row (Undo, or a failed send putting it back); on `[data-rf-pending-empty]`, `[data-rf-pending-sep]` → `fade-up-short`.
    - `class` token `touch-active` added on `.mark-read-row` → `pop` on its `[data-action="mark-read"]`, on `.feed-nav-row` → `pop` on its `[data-action="feed-refresh"]`.
    - `childList` (`enterAdded` path, nodes not in `handled`): a `.toast` added to `#toaster` → `toast-in`; a text or child change of the `h2` of a `.toast` in `#toaster` that was not added in the same batch → `fade-up-short` on the `h2`; new element children of `#rf-palette-results` → one `list-enter` on it with `items` = the `[role=menuitem]` **descendants** of the new children (`palette_results.html` renders them inside `command_items` groups) and `{max: 6, step: 15}` (a `[data-rf-palette-state]` paragraph gets nothing); an element added to `[data-rf-slot="offline-banner"]` **in a batch whose records removed no element from that slot** → `fade-up` `{dy: -8}` on it; a `[data-rf-logout-dialog]` or `[data-rf-logout-busy]` added to `<body>` → `pop` on its first element child (the panel, not the scrim).
  - **`<details>`:** one capture `toggle` listener on `document` (it does not bubble); only `e.target.tagName === 'DETAILS'` and `open` true (dialogs and popovers fire `toggle` too); `fade-up-short` on the element children after its first `<summary>` that are rendered and in view, at most 10. Closing plays nothing.
  - **Phone sidebar:** one `MutationObserver` on `document.documentElement` (`attributes`, `attributeFilter: ['class']`, `attributeOldValue`), started with the body observer (`start()`, so nothing on first paint). Only when the token `mobile-sidebar-open` changes and `html[data-bucket="small"][data-sidebar-mode="hideable-up"]`: added → `sidebar-sheet` on `#sidebar` `{open: true, backdrop: #mobile-sidebar-backdrop}`; removed → `{open: false}`. Changes of `mobile-detail-open`, `story-detail-open`, `deeplink-detail-open`, `search-modal-open` play nothing (§6.5; the View Transition of §6.6.1 shows them).
  - Every entry skips: reduced motion and hidden tabs (through `play`), elements under `[data-motion-skip]`, elements not rendered; reveal entries skip elements out of view except panels (`panel-in` always plays when the overlay opened). No entry plays on first paint.
- [ ] **RED**, six cases (real `htmx.min.js` where swaps matter, real `motion.js` + `motion-presets.js`, stub `anime.waapi`, trace on, `showModal` polyfill):
  - `tests/js/motion-overlays.test.mjs`:
    1. `motion overlays: list-enter takes a smaller cap and step, fade-up a signed offset, both only within the tokens` (6 of 9 items 15 ms apart, the rest held at 75 ms; `max: 20`/`step: 40` ignored; `dy: -8` → `'0px -8px'`, `dy: 30` → `'0px 8px'`).
    2. `motion overlays: an opening dialog, alert dialog, palette or sheet plays panel-in once on its panel, scale or the sheet's edge; the search and feedback overlays do so on reveal and not when their content is swapped` (table over the six surfaces; `from` per `data-side`, none → `bottom`; reduced → no call).
    3. `motion overlays: a menu's items cascade in, at most 8, 12 ms apart, a plain popover's do not; a new toast plays toast-in, a changed title fades up, a new toast's own title does not; palette results cascade at most 6, 15 ms apart`.
    4. `motion overlays: the phone sidebar slides in with its backdrop and out with the visibility exception, only in the hideable phone mode; sidebar-sheet is the only preset with an exception` (§9 item 10: every preset of both files checked; close frames `transform: ['translateX(0px)', rest]`, `visibility: ['visible', 'visible']`; `mobile-detail-open` changes → nothing; first paint → nothing).
  - `tests/js/motion-reveals.test.mjs`:
    5. `motion reveals: details open, a revealed tab panel and the label picker answer once per reveal; closing, an htmx-request class change and re-filling the open picker play nothing` (§9 item 5, `toggle` and `[role=tabpanel]` parts; a `toggle` on a `<dialog>` → nothing).
    6. `motion reveals: a pending delete flips its neighbours, Undo brings the row back with fade-up and flash, the empty text and the separator fade in, a hide pass plays nothing; the banner enters from above only from empty; the logout panel pops; a long press pops the row's button` (real `pending.js` and `toast.js` loaded, trusted-click stub as in `motion-flip.test.mjs`; banner: empty → filled → re-filled with a new count gives one `fade-up`).
- [ ] Run `s3-T1-js`. Expected: the six new cases fail (no presets, no registry); the s2 suites pass.
- [ ] **GREEN:** `s3-T1-js` → `ℹ fail 0`, `motion-calls: OK`. Report both files' line counts and, for case 6, which `pending.js` paths were exercised.

### Task s3-T2: Motion CSS: open panels, native sheet exit, menus, toasts, folds

**Size** M · agent: worker · blocked_by: — · verifierRequired: true

**Files:** `styles/motion.css` · `tests/js/motion-css.test.mjs`

**Checks** `[{"id":"s3-T2-js","name":"motion CSS tests","cmd":"TMPDIR=/var/tmp node --test tests/js/motion-css.test.mjs tests/js/tailwind-build.test.mjs tests/js/tailwind-layers.test.mjs tests/js/theme-tokens.test.mjs","timeoutSec":600},{"id":"s3-T2-build","name":"scratch build keeps the rules and their order; source checks","cmd":"mkdir -p /var/tmp/rf-s3-t2css && node scripts/build-css.mjs -i input.css -o /var/tmp/rf-s3-t2css/tailwind.css && grep -q 'aria-hidden=false' /var/tmp/rf-s3-t2css/tailwind.css && grep -q '#sidebar .collapsible' /var/tmp/rf-s3-t2css/tailwind.css && grep -q '.drawer:not(\\[open\\])::backdrop' /var/tmp/rf-s3-t2css/tailwind.css && node scripts/check-colours.mjs && node scripts/check-css-vars.mjs && node scripts/check-tw4-classes.mjs","timeoutSec":300}]`

**Interfaces.**
- Consumes: as-built `motion.css` (pointer-events rule `:104`, exits `:106-126`, reduced block `:144-206`); Basecoat rules in the built CSS (`.dialog > *` / `.command-dialog > .command` transition `all` with `scale` 95 % at start; `.drawer` and `.drawer::backdrop` `transition: all … allow-discrete` 0.5 s; `.drawer > *` `transition-property: transform, translate, scale, rotate` 0.5 s; `[data-popover]` 0.1 s; `.toaster .toast` `toast-up` keyframes); `sidebar.html:382-384` (`@layer utilities`, frozen); Basecoat `.sidebar > nav`, `.sidebar + *` 0.3 s.
- Produces (design §6.4.2 points 1–2, §6.5, §6.8 rule 2, §6.11), all inside `@media (prefers-reduced-motion: no-preference)` unless said otherwise:
  - **Open panels hand one property to `panel-in`:** `:is(.dialog, .alert-dialog, .command-dialog)[open] > * { transition-property: opacity; }` (the panel's `scale` and the rest are no longer transitioned while open; the dialog element and `::backdrop` keep their opacity transitions) and `.drawer[open]:not([data-closing]) > * { transition-property: transform, scale, rotate; }` (no `translate`; `:not([data-closing])` keeps Basecoat's fallback path intact). The closed state keeps Basecoat's properties, so exits still run.
  - **Native sheet exit (outside the media block, like the other exits):** `.drawer:not([open]), .drawer:not([open])::backdrop, .drawer:not([open]) > * { transition-duration: var(--t-fast-max); transition-timing-function: var(--rf-ease-in); }`; the drawer keeps `transition-behavior: allow-discrete` and `display`/`overlay` in its transition (Basecoat's `all`; the worker confirms in the scratch build that nothing in our CSS narrows it). The `.drawer[data-closing]` selector stays in the pointer-events rule (Basecoat's path when `dialog.js` is absent).
  - **Menus:** `[data-popover][aria-hidden='false'] { transition-duration: var(--t-fast-max); transition-timing-function: var(--rf-ease-overshoot); }`; closing stays `--t-fast` / `--rf-ease-in`.
  - **Toasts:** `.toaster .toast { animation: none; }` (Basecoat's `toast-up`; `toast-in` replaces it). The fold on close stays `--t-fast-max`.
  - **Sidebar folds (unlayered, wins over `sidebar.html`'s layered rule):** `#sidebar .collapsible, #sidebar .collapsible.collapsed, #sidebar .collapse-toggle svg { transition-duration: var(--t-fast-max); }` (curves unchanged). The reduced block already covers `#sidebar *`.
  - **Admin sidebar:** `.sidebar > nav, .sidebar + * { transition-duration: var(--t-med); }` (Basecoat 0.3 s, now on the token; reduced block unchanged).
  - Header comment (`:1-12`) names the stage-3 rules; every time is a token.
- [ ] **RED**, three new cases and one rewrite in `tests/js/motion-css.test.mjs`:
  1. `motion css: open panels leave scale and translate to panel-in inside no-preference, and the closed state keeps Basecoat's properties`.
  2. `motion css: menus open on --t-fast-max with the overshoot curve, toasts lose Basecoat's entrance keyframes, inside no-preference only`.
  3. `motion css: sidebar folds and the admin sidebar run on tokens, overriding the layered rules, and stay instant under reduced motion`.
  Rewrite `motion css: closing overlays stop catching the pointer at once and exit on tokens` (`:237`): a closing sheet (`.drawer:not([open])`, its backdrop and panel) exits on `--t-fast-max` with `--rf-ease-in`; no reduced rule sets `transition: none` on `.drawer` (inv. 11, existing case `:90` unchanged).
- [ ] Run `s3-T2-js`. Expected: three failures plus the rewrite.
- [ ] **GREEN:** `s3-T2-js`, `s3-T2-build` → `ℹ fail 0`, three `OK`. Never write `tailwind.css`.

### Task s3-T3: dialog.js: native sheet close and the late close event

**Size** M · agent: worker · blocked_by: — · verifierRequired: true

**Files:** `backend/app/static/js/ui/dialog.js` · `tests/js/ui-dialog.test.mjs`

**Checks** `[{"id":"s3-T3-js","name":"dialog tests; guard","cmd":"node --check backend/app/static/js/ui/dialog.js && TMPDIR=/var/tmp node --test tests/js/ui-dialog.test.mjs tests/js/ui-palette.test.mjs tests/js/ui-admin.test.mjs && node scripts/check-motion-calls.mjs","timeoutSec":300}]`

**Interfaces.**
- Consumes: as-built `dialog.js` (`returnFocus` `:51-56`, `open` `:58-64`, `basecoat:initialized` capture listener `:211-213`, `data-rf-close` `:272-279`); vendored `drawer.min.js` (wraps `t.close` with `data-closing` and a timer of the panel's transition + 50 ms, calls `t.close()` from its `cancel` and backdrop `pointerup` handlers, dispatches `basecoat:initialized` after wrapping, `_destroy` restores the bound native close).
- Produces (design §6.4.2 point 2, §9 item 16; backlog "Motion stage 2 follow-ups" item 1):
  - **Native sheet close:** in the existing `basecoat:initialized` capture listener, when the target is a `dialog.drawer`, `target.close = HTMLDialogElement.prototype.close` (own property, replacing Basecoat's wrapper; the vendor file is untouched). Also applied once at load to every `.drawer[data-drawer-initialized]` already there. Because Basecoat calls `t.close()` by property, Escape and the backdrop become instant too; `data-rf-close` keeps calling `dialog.close()`. A sheet Basecoat re-initialises (its `_destroy`, then a new `basecoat:initialized`) gets the native close again. Nothing else changes for sheets: no `data-closing`, no timer; the CSS exit is s3-T2's.
  - **Late close guard (same shape as `palette.js:250-255`):** the per-opening `addEventListener('close', returnFocus, {once: true})` (`:62`) is replaced by **one** capture `close` listener on `document` that acts only when `event.target` is a `<dialog>` with an entry in `openers` and `!event.target.open`; it deletes the entry and returns focus as today. A `close` queued by the previous opening that arrives after a reopen therefore neither steals focus from the open dialog nor consumes the listener: the real close later returns focus to the second opener. `open()` keeps `if (dialog.open) return;` and `openers.set`.
  - Header comment (`:1-34`): native sheet close, the close listener, the global listener count.
  - Sidebar behaviour (`:66-244`) unchanged; `window.RFDialog = {open}` unchanged.
- [ ] **RED**, three new cases in `tests/js/ui-dialog.test.mjs` (the file's `showModal`/`close` polyfill; Basecoat's drawer either the real `vendor/basecoat/drawer.min.js` with `basecoat.min.js` when jsdom runs them, or a stub doing what it does: own `close` wrapper setting `data-closing` and a timer, `cancel`/`pointerup` handlers calling `t.close()`, then `basecoat:initialized`; the worker reports which):
  1. `dialog: after basecoat:initialized a sheet closes natively at once by close(), data-rf-close, Escape and the backdrop` (no `data-closing`, `open` gone and `close` fired in the same task, focus back on the opener).
  2. `dialog: a late close event of the previous opening leaves the reopened dialog and its opener alone; the real close returns focus` (mirror of `ui-palette.test.mjs:368-388`: close without the event, reopen from a second opener, deliver the stale event → focus stays inside; real close → focus on the second opener).
  3. `dialog: a sheet Basecoat initialises again gets the native close again, and plain dialogs keep theirs`.
- [ ] Run `s3-T3-js`. Expected: three failures.
- [ ] **GREEN:** `s3-T3-js` → `ℹ fail 0`, `motion-calls: OK`.

### Task s3-T4: Templates: pending-delete FLIP containers and the gallery

**Size** S · agent: worker · blocked_by: — · verifierRequired: false

**Files:** `backend/app/templates/settings/partials/feeds_list.html` · `backend/app/templates/settings/partials/labels_list.html` · `backend/app/templates/settings/partials/filters_list.html` · `backend/app/templates/dev/ui.html` · `backend/tests/test_dev_ui.py` · `backend/tests/test_motion_markup.py` (new)

**Checks** `[{"id":"s3-T4-py","name":"markup, gallery, CSP, snapshot untouched","cmd":"node scripts/check-colours.mjs && node scripts/check-tw4-classes.mjs && node scripts/check-motion-calls.mjs && git diff --quiet 1e26611 -- backend/app/templates/app/partials backend/app/templates/ui && cd backend && SECRET_KEY=ci-test-secret-key-0123456789abcdef ENCRYPTION_KEY=ci0123456789abcdef0123456789abcd DATABASE_URL=postgresql+asyncpg://readfine:readfine@127.0.0.1:4253/rf_motion_nodb .venv/bin/pytest -q -p no:cacheprovider tests/test_dev_ui.py tests/test_motion_markup.py tests/test_csp.py tests/test_offline_template_version.py tests/test_partials_online_unchanged.py","timeoutSec":300}]`

**Interfaces.**
- Consumes: preset names from s3-T1 (markup only; the gallery's existing click branch `dev/ui.html:466-471` plays any name with `demo[name]` options).
- Produces:
  - `data-motion-flip` on the container whose children are the `[data-rf-delete-key]` rows: `labels_list.html:14` `<ul class="space-y-2">`, `filters_list.html:31` `<ul class="space-y-3">`, `feeds_list.html:107` `<tbody class="divide-y divide-border">` (folder header rows are its children and slide too). No other attribute, no class change.
  - `dev/ui.html` `#ui-motion` Replay list (`:387-389`): `panel-in` (a bordered card, default `scale`), `menu-in` (a `div` with three `role="menuitem"` buttons), `toast-in` (a `div` styled like a toast), `sidebar-sheet` (a small bordered box; default `{open: true}`, no backdrop). Each with exactly one `data-ui-demo-target`. The existing dialog, sheet, menu and toast demos (`:239-305`) animate through the registry with no change.
  - `test_dev_ui.py`: extend `test_gallery_replays_each_stage_preset` (`:90-107`) with the four names (rewrite, not new).
  - `test_motion_markup.py`: `test_pending_lists_opt_into_flip`: rendering the three partials (the routes' templates with minimal context, or a source read with a regex that ties `data-motion-flip` to the element directly holding the `data-rf-delete-key` loop) shows the attribute on exactly those containers.
- [ ] **RED:** the rewrite and the new test. Run `s3-T4-py`. Expected: two failures.
- [ ] **GREEN:** `s3-T4-py` → three `OK`, `motion-calls: OK`, `git diff --quiet` silent, `passed`.

### Task s3-T5: Regeneration: CSS, DOM contract, contract goldens

**Size** S · agent: worker · blocked_by: s3-T1, s3-T2, s3-T3, s3-T4 · verifierRequired: true

**Files:** `backend/app/static/css/tailwind.css` · `docs/ui-dom-contract.md` · `backend/tests/fixtures/dom_contract`

**Checks** `[{"id":"s3-T5-css","name":"committed CSS equals a fresh build","cmd":"mkdir -p /var/tmp/rf-s3-t5css && node scripts/build-css.mjs -i input.css -o /var/tmp/rf-s3-t5css/tailwind.css && cmp backend/app/static/css/tailwind.css /var/tmp/rf-s3-t5css/tailwind.css","timeoutSec":300},{"id":"s3-T5-sources","name":"check:sources","cmd":"npm run check:sources","timeoutSec":300},{"id":"s3-T5-py","name":"contract pages, drift, version, gallery","cmd":"cd backend && SECRET_KEY=ci-test-secret-key-0123456789abcdef ENCRYPTION_KEY=ci0123456789abcdef0123456789abcd DATABASE_URL=postgresql+asyncpg://readfine:readfine@127.0.0.1:4253/rf_motion_nodb .venv/bin/pytest -q -p no:cacheprovider tests/test_dom_contract_pages.py tests/test_offline_drift.py tests/test_offline_template_version.py tests/test_partials_online_unchanged.py tests/test_dev_ui.py tests/test_motion_markup.py","timeoutSec":600},{"id":"s3-T5-js","name":"npm test","cmd":"TMPDIR=/var/tmp PYTHON=backend/.venv/bin/python npm test","timeoutSec":900}]`

**Interfaces.**
- Consumes: s3-T1…T4 as applied.
- Produces: `tailwind.css` from `npm run build` (vendor and fonts unchanged: `git status --porcelain -- backend/app/static/js/vendor backend/app/static/fonts` empty); the contract from `node scripts/check-dom-contract.mjs --write` (expected: `motion-presets.js` added as consumer of `#toaster`, `#rf-palette-results`, `#search-modal-overlay`, `#search-modal-content`, `#feedback-modal-overlay`, `#label-picker`, `[data-popover]`, `[role=tabpanel]`, `[data-rf-delete-key]`, `[data-rf-pending-empty]`, `[data-rf-pending-sep]`, `[data-rf-slot="offline-banner"]`, `[data-rf-logout-dialog]`, `[data-rf-logout-busy]`, `.mark-read-row`, `.feed-nav-row`, `#sidebar`, `#mobile-sidebar-backdrop`, `mobile-sidebar-open`; `data-motion-flip` gains the three settings partials; any removal is checked against the task reports); goldens with `RF_UPDATE_GOLDENS=1` on the `s3-T5-py` line only if `test_dom_contract_pages.py` asks (settings pages with `data-motion-flip`).
- [ ] **RED:** `s3-T5-css`, `s3-T5-sources`, `s3-T5-py`. Expected: `cmp` differs; `dom-contract: FAIL` with missing items; possibly golden mismatches on the settings pages.
- [ ] **GREEN:** build, `--write`, goldens, all four checks → `cmp` silent; five `OK`; `passed`; `ℹ fail 0`.

### Task s3-T6: Browser acceptance: overlays, click-through, no traces, phone sidebar, offline

**Size** L · agent: worker · blocked_by: s3-T5 · verifierRequired: true

**Files:** `tests/e2e/motion-overlays.spec.mjs` (new) · `tests/e2e/motion.spec.mjs` · `tests/e2e/offline.spec.mjs` · `tests/e2e/motion-helpers.mjs` · `tests/e2e/fixtures/seed.py`

**Checks** `[{"id":"s3-T6-e2e","name":"overlay specs Chrome and WebKit; touched specs; repeats","cmd":"export PATH=\"$HOME/.local/bin:$PATH\" && sh scripts/motion-e2e-db.sh && export TMPDIR=/var/tmp E2E_DATABASE_URL=postgresql+asyncpg://readfine:readfine@127.0.0.1:4253/readfine_e2e && npx playwright test tests/e2e/motion-overlays.spec.mjs tests/e2e/motion.spec.mjs tests/e2e/offline.spec.mjs tests/e2e/shell.spec.mjs tests/e2e/settings.spec.mjs tests/e2e/sources.spec.mjs --project=chrome && npx playwright test tests/e2e/motion-overlays.spec.mjs --project=chrome -g 'click through' --repeat-each=20 && RF_E2E_CPU_THROTTLE=6 npx playwright test tests/e2e/motion-overlays.spec.mjs --project=chrome -g 'click through' --repeat-each=5 && npx playwright test tests/e2e/offline.spec.mjs --project=chrome -g 'log' --repeat-each=10 && npx playwright test tests/e2e/shell.spec.mjs --project=chrome -g 'palette' --repeat-each=10 && npx playwright test tests/e2e/motion-overlays.spec.mjs tests/e2e/motion.spec.mjs --project=webkit","timeoutSec":3600,"heavy":true},{"id":"s3-T6-sources","name":"no new DOM-contract item","cmd":"npm run check:sources","timeoutSec":300}]`

**Repair rule:** only these five files; a defect elsewhere returns to its owner task, then that task and s3-T5 are reconfirmed.

**Interfaces.**
- Consumes: the assembled s3 tree; `motion-helpers.mjs` (`idle`, `clearTrace`, `traceNames`, `inlineState`, `leftovers`, `center`, the trace init script); the s2-T1 hold technique for closing overlays (pause the running exit in a `MutationObserver` microtask, click, play; fallback: inject a long exit for that overlay only) and the `RF_E2E_CPU_THROTTLE` hook (`motion.spec.mjs` case 3); `seed.py` `make_feed` (`:136`), `Label` (`:65`, `:211-212`).
- Produces:
  - `seed.py`, additively (alice, bob, carol untouched): the `motion` user gets three labels (`Motion A`, `Motion B`, `Motion C`) and two more feeds without articles (the Sources table has three rows); the `--out` JSON gains `motion.labels: [ids]`, `motion.feeds: [ids]`.
  - `motion-helpers.mjs`: a shared `holdExit(page, selector, attr)` and `clickThrough(page, point)` lifted from the s2 closing-overlay case (that case imports them; its behaviour unchanged).
  - `motion.spec.mjs`, two rewrites (no new cases): the reduced case (`:420`) also checks Basecoat's behaviour under reduced motion with the s3 CSS (§9 e2e 4): a popover with `[autofocus]` (injected into the page; Basecoat's observer initialises it) gets focus after opening; a closed toast leaves the DOM; a closed sheet and dialog drop `:modal`; no running animation (the `dialog-scroll-lock` filter stays). The long-list case (`:1012`, backlog s2 follow-up 6) is renamed `motion e2e: a long list animates at most 10 rows` and keeps that assertion; the long-task observation stays an annotation and is no longer in the name.
- [ ] **RED**, five new cases:
  - `motion-overlays.spec.mjs`:
    1. `motion overlays e2e: each stage-3 action answers with its preset` (design e2e 1, Chrome, table): shortcuts dialog → `panel-in` on its panel; palette (⌘K) → `panel-in`, typing two characters → `list-enter` on `#rf-palette-results`; source sheet on Sources → `panel-in`; account and View menus → `menu-in`; a toast (mark all read) → `toast-in`; search modal → `panel-in` on `#search-modal-content`; label picker (`t`) → `pop`; a `<details>` on the help page → `fade-up-short`; a pending delete on Labels (motion user) → `flip` on the next rows, Undo → `fade-up` and `flash` on the row; phone sidebar → `sidebar-sheet`.
    2. `motion overlays e2e: closed overlays let the click through at once` (design e2e 2; Chrome and WebKit): the source sheet closed by `data-rf-close`, by Escape and by the backdrop: `:modal` false at once and a click 30 ms later on the page behind lands (`elementFromPoint` and a fired handler); while a Chrome exit is held, the click still lands, the held exit is ≤ 165 ms, and a `pointer-events: auto !important` control on the closing sheet makes it land inside (the control keeps the case able to fail); the shortcuts dialog and the account menu the same way. WebKit: assert the click lands whether or not an exit runs; report whether WebKit ran an exit on the closing dialog and sheet (this closes backlog s2 follow-up 4, second half, either as verified or as the recorded limit).
    3. `motion overlays e2e: panels and restored rows leave no trace` (design e2e 5): after opening each panel and `RFMotion.idle()`, the panel's `style` equals its value before, exactly one animation ran per animated property (none of them a `CSSTransition` on `scale`/`translate`), and the toast's `getAnimations()` holds no `toast-up`; the Undo row has no inline style after idle; the label picker keeps the `top` that `app.js` wrote during its `pop`.
    4. `motion overlays e2e: the phone sidebar slides in and out without holding input` (390 × 844, `hideable-up`; Chrome and WebKit): open → `sidebar-sheet`; close by the backdrop → a tap on the list 30 ms later lands; after idle, no inline `transform`/`visibility`/`opacity` on `#sidebar` or `#mobile-sidebar-backdrop`.
  - `offline.spec.mjs`:
    5. `offline: the banner enters from above once and the logout dialog pops` (design e2e 6; Chrome): going offline → one `fade-up` on the banner; a queued change re-renders the banner → no second entrance; Log out with pending changes → `pop` on the dialog panel; CSP clean (`collectCsp`); the existing logout cases unchanged.
- [ ] Run `s3-T6-e2e`. Expected: new cases fail or pass with evidence; existing cases pass.
- [ ] **GREEN:** `s3-T6-e2e` → `passed`, 20/20, 5/5 and 10/10 on the repeats; `s3-T6-sources` → five `OK`; then the branch check `visual-layout`. Report-only, not gating: `npx playwright test tests/e2e/shell.spec.mjs tests/e2e/settings.spec.mjs tests/e2e/sources.spec.mjs --project=webkit` (same prefix); every failure is named and checked against `1e26611` (the known `shell.spec.mjs:104/118` failure is expected). Report the hold method per overlay, the held durations, the WebKit exit finding, and any surface whose preset was skipped by engine rule 3 (an opacity preset during a CSS opacity transition, for example the long-press button or a menu item).

### Task s3-T7: As-built documentation

**Size** S · agent: worker · blocked_by: s3-T6 · verifierRequired: false

**Files:** `CLAUDE.md` · `CHANGELOG.md` · `backend/app/content/features.yml` · `FEATURES.md`

**Checks** `[{"id":"s3-T7-docs","name":"docs carry the s3 contracts","cmd":"grep -q 'panel-in' CLAUDE.md && grep -q 'sidebar-sheet' CLAUDE.md && grep -q 'HTMLDialogElement.prototype.close' CLAUDE.md && grep -q 'data-motion-flip' CLAUDE.md && grep -q 'sheets close at once' CHANGELOG.md && backend/.venv/bin/python scripts/gen_features.py && ! git diff --quiet -- FEATURES.md && git diff --check -- CLAUDE.md CHANGELOG.md FEATURES.md backend/app/content/features.yml","timeoutSec":120}]`

**Interfaces.**
- Consumes: the as-built s3-T1…T6.
- Produces:
  - `CLAUDE.md` motion block, kept short: the overlays registry (selectors, not macro attributes, because of the snapshot); `panel-in`, `menu-in`, `toast-in`, `sidebar-sheet` (the one `visibility` exception); sheets close natively (`dialog.js` sets `HTMLDialogElement.prototype.close` after `basecoat:initialized`; never call Basecoat's drawer wrapper); the one `close` listener of `dialog.js`; `data-motion-flip` on the pending-delete containers; open-state transitions handed to presets in `motion.css`.
  - `CHANGELOG.md` Unreleased: `- **Motion:** dialogs, the palette and sheets come in on a spring and sheets close at once; menus, toasts, tabs, folding sections, the label picker and the phone menu get a short entrance; a pending delete lets its neighbours slide up and Undo brings the row back.`
  - `features.yml` + regenerated `FEATURES.md`: extend the motion entry by one sentence.
- [ ] Write; `s3-T7-docs` → exit 0. Hand over the spec material.

## Waves

**1** s3-T1 L, s3-T2 M, s3-T3 M, s3-T4 S (no shared files) · **2** s3-T5 S · **3** s3-T6 L · **4** s3-T7 S.

Why they share nothing: T1 owns both layer files and its two new test files; T2 owns `motion.css`; T3 owns `dialog.js`; T4 owns templates and their Python tests (gallery markup only needs the preset names). Unit tests of each run on its own files (T1's tests polyfill dialogs; T3's tests do not load the layer). Work norm about 240 + 60 + 60 + 30 + 20 + 180 + 20 ≈ 610 min (s2: ≈ 1150 over 20 tasks); critical path T1 → T5 → T6 → T7 ≈ 460 min. Seven tasks instead of the draft's seven-plus-chain because the layer is one task: two tasks on `motion-presets.js` would only have formed a serial chain.

### Segment branch checks

As approved for s1 and s2 (`branchChecks`), with the s3 database name and the s2 merge as visual base:

- `pytest-full` (heavy): `export PATH="$HOME/.local/bin:$PATH" && sh scripts/motion-e2e-db.sh && docker exec rf-int-pg-motion dropdb --if-exists --force -U readfine rf_motion_s3_branch && docker exec rf-int-pg-motion createdb -U readfine rf_motion_s3_branch && cd backend && export SECRET_KEY=ci-test-secret-key-0123456789abcdef ENCRYPTION_KEY=ci0123456789abcdef0123456789abcd DATABASE_URL=postgresql+asyncpg://readfine:readfine@127.0.0.1:4253/rf_motion_s3_branch && .venv/bin/alembic -q upgrade head && .venv/bin/pytest -q -p no:cacheprovider`
- `npm-test`: `TMPDIR=/var/tmp PYTHON=backend/.venv/bin/python npm test`
- `check-generated`: `npm run check:generated`
- `check-sources`: `npm run check:sources`
- `e2e-chrome` (heavy): `export PATH="$HOME/.local/bin:$PATH" && sh scripts/motion-e2e-db.sh && TMPDIR=/var/tmp E2E_DATABASE_URL=postgresql+asyncpg://readfine:readfine@127.0.0.1:4253/readfine_e2e npx playwright test --project=chrome`
- `e2e-touched-webkit` (heavy): the same prefix, `npx playwright test tests/e2e/motion.spec.mjs tests/e2e/motion-vt.spec.mjs tests/e2e/motion-overlays.spec.mjs tests/e2e/read.spec.mjs --project=webkit` (the motion specs s3 edits plus `read.spec`, as in s2). `offline.spec.mjs` stays Chrome-only (pre-existing WebKit offline-logout defect, backlog "s5 carry" item 9). `shell.spec`, `settings.spec` and `sources.spec` are not gating in WebKit: `shell.spec.mjs:104/118` (palette "Search failed") is a known open WebKit failure (backlog "[ui-redesign] s3 and s4 carry rows"); s3-T6 runs the three once in WebKit as a report and compares any failure with `1e26611`.
- `visual-layout` (heavy): the same prefix, `RF_VISUAL_BASE=1e26611 RF_VISUAL_MODE=layout npm run test:visual`

One heavy check at a time; afterwards `docker rm -f rf-int-pg-motion`. Expected: `passed` everywhere; `layout: A n/n strict`, `B n/n structural`; `motion-calls: OK`; `OFFLINE_TEMPLATE_VERSION` 7 and `git diff --quiet 1e26611 -- backend/app/templates/app/partials backend/app/templates/ui backend/app/static/js/offline/templates.js backend/app/services/sync/__init__.py`.

## Leftovers: where each goes

| Item (source) | Task | Note |
|---|---|---|
| `dialog.js:62` late `close` after reopen (backlog s2 follow-up 1) | s3-T3 | one guarded capture listener, test mirrors the palette one |
| Offline "Sync and log out" joining an in-flight sync (follow-up 2) | not s3 | offline product bug, outside motion; stays in backlog |
| `offline-decision.test.mjs:59` timing flake (follow-up 3) | not s3 | offline-freshness family; stays |
| iOS edge swipe, `instant` path (follow-up 4, first half) | not s3 | needs a real device; stays |
| WebKit closing-dialog `pointer-events` (follow-up 4, second half) | s3-T6 case 2 | verified, or recorded as "WebKit runs no exit" |
| A click during a ≤ 165 ms transition likely lost (follow-up 5) | not s3 | View Transition behaviour, no overlay involved; stays |
| Long-list e2e claim (follow-up 6) | s3-T6 | claim dropped from the name, ≤ 10 assertion kept |
| Design and s2 plan silent on post-plan additions (follow-up 7) | this plan, Reconciliation 11; s3-T7 | the design stays unchanged (approved); the as-built spec carries them |
| s2 Carry-over "panel-in, native drawer close, menus, toasts" | s3-T1, s3-T2, s3-T3 | |
| s2 Carry-over "phone sidebar (`transform`/`visibility` exception)" | s3-T1 | one preset `sidebar-sheet` (Reconciliation 8) |
| s2 Carry-over "`<details>`, tabs" | s3-T1 | `toggle` filtered to `DETAILS` |
| s2 Carry-over "pending delete (FLIP containers via `data-motion-flip`, already supported)" | s3-T4 (markup), s3-T1 (Undo) | stale: the code was ready, no template had the attribute |
| Relevance chips `data-motion-flip` (design §6.4.2, §7) | s4 | stage-4 row of §7 |
| Toast `onclick` / CSP backlog note (draft risk) | not s3 | `toast.js` builds its own buttons (`:9-13`); nothing to change for motion |
| Guard limits (backlog "Motion guard limits") | not s3 | no new outside call in s3 |
| `revert()` and inline writes during an animation (stage 4 inputs) | s3-T6 checks the label picker's `top`; rest s4 | |

## Design stage 3: what cannot be done as written

1. **Macro defaults (§6.2 last paragraph, §6.5 "помеченных", §8 `templates/ui/overlay.html`, `display.html`, `forms.html`) and the `motion=none` switch:** the macros are in the frozen snapshot closure; a change forces `OFFLINE_TEMPLATE_VERSION` 8 and a refetch on every device, which §6.7 forbids ("Ни один этап не правит снимок"). Replaced by registry selectors (Reconciliation 2); behaviour is the same, the opt-out per macro call is gone. If a page ever needs one, `data-motion-skip` on an ancestor already works for entrances; for panels it would need a registry exclusion.
2. **"`panel-in` слева" for the phone sidebar (§7):** played as `sidebar-sheet` (Reconciliation 8); the trace name differs from the inventory.
3. **Exit timings in WebKit:** WebKit runs no exit on a closing `<dialog>` (seen in s2); if it runs none on a sheet either, the visible exit of §7 ("нативный close + CSS `allow-discrete`, `--t-fast-max`") exists in Chromium only. Input is free in both.
4. **Long-press `pop` (§6.4.5) on devices that also have a hover pointer:** `sidebar.html:396-400` (`@media (any-hover: hover)`) gives the row buttons an opacity transition; while it runs, engine rule 3 skips any preset with an `opacity` key, so `pop` may not show. Accepted (rule 3 is a design rule); s3-T6 reports what it sees.
5. **`menu-in` items with their own opacity transition:** the same rule-3 skip; Basecoat's menu items are not known to transition opacity, s3-T6 reports.

## Coverage

Design §7, stage-3 rows → task (unit / browser): dialogs `panel-in` T1, T2 / T6-1, T6-3; palette open T1, T2 / T6-1; palette results T1 / T6-1; sheets `panel-in` T1, T2 / T6-1, T6-3; sheets close without delay T2, T3 / T6-2; menus and popovers T1, T2 / T6-1, T6-2; `<details>` T1 / T6-1; tabs T1 / —; label picker T1 / T6-1, T6-3; toasts T1, T2 / T6-1, T6-3; toast update T1 / —; pending hide FLIP T4 (markup; FLIP code s2) / T6-1; Undo T1 / T6-1, T6-3; pending empty and separator T1 / —; search modal T1 / T6-1; phone sidebar T1 / T6-1, T6-4; sidebar folds T2 / —; sidebar pinning unchanged / —; long press T1 / —; offline banner T1 / T6-5; logout dialog T1 / T6-5; admin sidebar T2 / —.

Design §9 → task: node 5 (`toggle`, `[role=tabpanel]`) T1; 10 (one exception) T1; 14 (CSS, reduced) T2; 16 T3; 17 unchanged (guard green). e2e 1 T6-1; 2 (sheet and menu click-through) T6-2; 4 (Basecoat under reduced) T6 rewrite; 5 (panels, rows) T6-3; 6 (banner) T6-5; 8 (WebKit phone sheet) T6-4. Visual: branch check `visual-layout`.

## Spec material for the spec-keeper

Outside the worktree; written after s3-T7.

- `spec-motion.md`: the overlays registry table (signal, selector, preset, target); the four s3 presets; `list-enter` `max`/`step` and `fade-up` `dy`; `dialog.js` native sheet close and the close listener; the `<html>` class observer; the `toggle` listener; the `motion.css` stage-3 rules; WebKit exit finding.
- `backlog.md` "Motion stage 2 follow-ups": close items 1, 6 and the WebKit half of 4 (to `backlog-resolved.md` with the fix); item 7 closed by the as-built spec. Add "Motion stage 3 follow-ups" for anything s3-T6 reports (rule-3 skips, WebKit exits).
- `handoff-motion.md` (stale since s1: still names `feat/animations`), `TRACKS.md`: s3 done, next s4.

## Carry-over

- s4: relevance chips (`data-motion-flip` on the chip row, OOB `delete`); `RFMotion.animate`/`stagger` and the legacy fence removed; `feeds-settings.js` → `play('flash')`; `busy-in` on `htmx-indicator`; settings `confirm`/`attention`; WR-3 for checkbox entrances; Sources sheet results `list-enter` (§7 stage 4); a possible split of `motion-presets.js` (≈ 1600 lines after s3) needs a design decision first (§6.1 allows two files).

## Decided questions

The owner pre-approved the plans, merges and deploys for s1–s4 on 2026-11-28; open points below are planner decisions for the orchestrator to confirm.

- **Q1 (Reconciliation 2):** overlays bound by registry selectors in `motion-presets.js`; no macro edit, no snapshot bump. Forced by the snapshot rule.
- **Q2 (Reconciliation 1):** no module calls the layer in s3; `dialog.js` changes only for the native close and the close listener; `ALLOW` unchanged.
- **Q3 (Reconciliation 8):** one preset `sidebar-sheet {open}` carries the only `visibility` exception and the `transform` key.
- **Q4 (Reconciliation 6):** `list-enter` takes `max`/`step` below the tokens (palette results 6 / 15 ms); `fade-up` takes a signed `dy` (banner from above, −8 px).
- **Q5:** the banner enters only when its slot goes from empty to filled; `page.js` re-renders it on every pending-count change (`page.js:1074-1077`) and those re-renders play nothing.
- **Q6:** the logout dialog and the "Logging out…" overlay `pop` on their inner panel, not the scrim.
- **Q7:** the feedback modal (a class-toggled `div`, not `showModal`) gets `panel-in` on reveal like the search modal, because §7 lists "отзыв" among the dialogs.
- **Q8:** a restore of a pending row plays `fade-up` and `flash` whether it comes from Undo or from a failed send: the layer cannot tell them apart and both mean "the row is back".
- **Q9:** `<details>` children fade in at most 10 at a time, in view only (the cascade cap of §6.10).
- **Q10:** the phone sidebar animates even when `popstate` site 3 changes `mobile-sidebar-open` beside a shell View Transition: under `data-rf-vt` the root's new snapshot is live, so the slide shows; avoiding it would need a new `_layer` member for no clear gain.
- **Q11:** sidebar folds and the admin sidebar are retuned from unlayered `motion.css`, leaving `sidebar.html` and `offline/templates.js` untouched.
- **Q12:** two layer files stay; s3 grows `motion-presets.js` to about 1600 lines. A third file is out of the design (§6.1) and would break `test_base_loads_motion_presets_after_motion`; recorded for s4 as a design question.
- **Q13 (owner, §15):** no Undo countdown bar.

## Verified for this plan, and limits

At `1e26611` (branch `feat/motion-s3`, worktree clean): design hash `8313dc206422…` unchanged; `motion.js` 1103 lines (`fadeUp` `:307-311`, `list-enter` `:347-370`, `definePreset` `:276-292` with the `visibility` exception, `run()` `:202-252`, `pageswap` `:645-652`); `motion-presets.js` 1099 lines (bookkeeping `:24-214`, entrances `:216-399`, `REVEAL` `:337-342`, `enterRevealed` `:344-363`, observer `:365-399`, FLIP `:401-571`, `deleteBoxes` `:462-467`); `dialog.js` 282 lines (`:58-64`, `:211-213`, `:272-279`); `drawer.min.js` (close wrapper, `cancel`/`pointerup` → `t.close()`, `basecoat:initialized` after wrapping, `_destroy`); `pending.js` (`hideRow` `:125-130`, `restoreRows` `:134-142`, `syncLists` `:166-192`, click `:351`, hide pass on `htmx:afterSwap` `:369`); `toast.js` (`show` `:108-150`); `palette.js` (`setResults` `:77-80`, close guard `:250-255`); `offline/page.js` (`modal` `:693-704`, banner `:1038-1046`, `:1074-1077`); `app.js` label picker `:2845-2867`, search modal `:1615`, `:1671`, feedback `:2068-2086`; `shell.js` `touch-active` `:307-319`; `base.html:251-264`; `main.html:174`, `:189`, `:214`, `:293`, `:321`; `sidebar.html:382-400`; `offline/templates.js:758-760`; settings partials `labels_list.html:14-16`, `filters_list.html:31-50`, `feeds_list.html:107`, `:150`, `:216`; built CSS: Basecoat dialog, drawer, popover and toast transitions as listed in s3-T2; `check-motion-calls.mjs` `ALLOW` `:58-66`; `motion-css.test.mjs:90`, `:237`; `ui-dialog.test.mjs` polyfill `:8-30`; `test_dev_ui.py:90-107`; `seed.py` `motion` user `:235-248`; `OFFLINE_TEMPLATE_VERSION` `"7"`, hash `6a5a389617b4977d`. Not run: any check of unwritten code, e2e, visual, full suites (no servers or databases started for this plan). Not probed in a browser: whether WebKit runs the sheet exit, whether `toggle` fires on dialogs in both engines (the filter makes it irrelevant), the rule-3 skips of Design-stage-3 points 4–5, and whether `translate` on a `<tr>` (Undo `fade-up` in the Sources table) renders as on a `<li>`; s3-T6 covers each.
