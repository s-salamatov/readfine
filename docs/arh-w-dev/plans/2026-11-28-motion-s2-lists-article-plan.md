# Motion s2: lists, article and article actions. Implementation plan

Status: plan / draft · 2026-11-28 · run `run-24209be3-a48b-4f12-a7a1-b7eb02530254`, segment `s2` of 4 · `native` (workers never commit, spawn, publish or approve) · branch `feat/motion-s2` from `selfhost` `54a0d51` (s1 merged, PR #10).

**Goal:** lists cascade in, rows leave without delaying state (FLIP), the star answers with a spring and particles, read, archive, mark-all and counters respond, the swipe snaps back through a preset, AI blocks fade in when ready. The three-column article opens through a View Transition whose animation is at most 165 ms. Phone full-screen states go through one shell helper. This stage also closes the stage-1 review leftovers. The offline snapshot stays unchanged.

**Architecture:** the layer is two static files (design §6.1): `ui/motion.js` keeps the core, presses and everything View-Transition-related; the new `ui/motion-presets.js` (loaded right after it) holds the s2 presets and their wiring (entrances, FLIP, particles, state, counters, swipe) and talks to the core only through `RFMotion.play`, `RFMotion.definePreset` and a small layer-internal bridge `RFMotion._layer`. `app.js` gets `_shellTransition` and its six call sites, nothing else. `read.js` gets the snap-back call and one domain event. The guard learns the second home file.

**Tech stack:** anime.js 4.5.0, htmx 2.0.4, Basecoat 1.1.0, Tailwind 4, Jinja2, node:test, jsdom, Playwright, pytest; no new dependencies.

**Design:** `docs/arh-w-dev/designs/2026-11-28-motion-design.md` (sha256 `8313dc206422…`, unchanged), §10 point 2 with §6.1–6.4.6, §6.6–6.6.2, §6.7–6.8, §6.10, §7 (stage-2 rows), §9. Owner (§15): star particles **yes**; Undo countdown, swipe-to-close, vibration **no**. As built: `/projects/readfine/specs/spec-motion.md`, `handoff-motion.md`.

## Коротко для владельца

1. Списки появляются каскадом: анимируются не больше 10 строк, остальные показываются вместе с последней.
2. «Прочитано», архив, звезда, счётчики и «прочитать всё» дают короткий отклик. У звезды пружина и шесть искр (если звезду ничто не закрывает).
3. Удалённая строка исчезает сразу, соседи подъезжают на её место.
4. Статья в трёх колонках открывается переходом не дольше 165 мс. На телефоне полноэкранная статья, оверлей истории и глубокая ссылка дают один переход на одно действие.
5. Свайп возвращается пружиной. Когда палец проходит порог, иконка действия коротко «вспыхивает».
6. Закрыты долги этапа 1: нестабильный тест закрытия оверлея, рывок цветных кружков меток при нажатии, неверные строки в CLAUDE.md.
7. Офлайн-снимок не меняется, экраны в покое не меняются.

## Reconciliation with stage 1 as built

What the draft got wrong, or what the code forces. Each point is settled here; questions are in "Decided questions".

1. **`app.js` scope (draft s2-T3 contradicts design §8 and the guard).** The draft put the swap override, veto, star, read, archive, wave and FLIP into `app.js`. Design §8 allows only `_shellTransition` and the six sites of §6.6.1 there, and the guard rejects `RFMotion.play` in `app.js` (`ALLOW`, `check-motion-calls.mjs:44-53`). Everything else is layer wiring: s2-T4 and s2-T10…T15.
2. **`read.js` scope (draft s2-T4 contradicts design §6.4.5, §6.7).** The draft had `read.js` consume presets for the row clear, the mark-all wave (`:108`) and the skeleton (`:168-207`). The layer watches those itself: `rf:markedall` in capture, and `childList` on `#article-list` for `.article-list-loading`. `read.js` changes only `snapBack` (`read.js:249-262`) plus one domain event (point 9).
3. **Presets (draft s2-T1).** The draft lists `exit-collapse`, which §6.3 says no longer exists. It omits these stage-2 rows of §7: `revert`, archive `pop`, `busy-in` on `summaryStarted`, `fade-up-short` with the cursor-row flash on j/k, and the `fade-up` of the Saved empty state. All are planned below. `flash` (the CSS class `.rf-flash`) becomes a real preset now, because j/k needs it. s4 reuses it for `feeds-settings.js`.
4. **Entrance listener in `motion.js`.** As built, `motion.js:757-764` calls `enter(root)` on every `htmx:afterSwap`. `enter` marks the swap target itself `data-motion-done`, so a persistent container plays once and never again (T17-R2). Two listeners would race. s2-T2 removes it from `motion.js`, and s2-T10 rewires entrances in `motion-presets.js`. `RFMotion.enter(root)` stays for the `/dev/ui` gallery.
5. **Pinned as-built tests, rewritten per §9 (not weakened).** `motion.test.mjs:104` ("enter runs once per element on afterSwap", §9 item 5 says rewrite it) is rewritten in s2-T2. `motion.test.mjs:140` ("transition skips a running view transition…", `transition(update)` without key) is rewritten in s2-T3 (§9 item 12). The s1 cascade case in `motion-presets.test.mjs` pins exactly 10 calls; s2-T2 rewrites it for the hold rule (point 6).
6. **`list-enter` past the cap (design-vs-code contradiction, s1 finding `s1-T1-v7-list-enter-rest`).** §6.3: the elements past the 10th "appear without animation, together with the last animated one". As built (`motion.js:307-324`) they are visible from the first frame, and the comment at `:307-308` claims otherwise. Decision: every child **in view** past the cap gets a hold step `opacity: [0, 'rest']`, `duration: 1`, `delay: (max − 1) × step` (180 ms). It is not an animation you can see, it only keeps the row hidden until the last animated row starts. Rows out of view get nothing. Trace still records one `list-enter`; `activeCount()` counts the holds.
7. **Swatch snap (WR-1).** Press keyframes start at a literal 1 (`motion.js:293, :297`), so an element with a resting CSS scale (label swatches, `hover:scale-110`) jumps 1.1 → 1. Decision: `play` stops the target's own live instances that share the preset's keys **before** `build` (the stop rule 3 already does in `run()`, moved earlier; the one in `run()` then finds nothing). The press `build` then reads the resting computed `scale` `r` (a single number; `none` or anything else counts as 1) and plays `[r, r × depth, 'rest']`. For elements with no scale this stays `[1, 0.94|0.985, 'rest']`. A second quick press still stops the first and starts again from rest, which is 1 there. So e2e case 1 (`scale[0] === '1'`), §6.4.3 and §9 item 9 still hold. `data-motion-press="off"` on the swatches was rejected because the swatches would lose their press.
8. **Swipe "commit" trigger (design-vs-code contradiction).** §6.4.5 and §7 trigger `swipe-commit` on "a change of `data-rf-swipe`" when the finger passes the commit threshold. In the code, `data-rf-swipe` is set at the 10 px axis lock and on every move (`read.js:285-293`), not at the threshold. Its edge is a `box-shadow` on the row, and §6.8 rule 3 forbids presets on row `opacity`. Decision: `read.js` dispatches the domain event `rf:swipearmed` (`{detail: {dir: 'right'|'left'}}`, bubbles, on the row) each time `|dx|` rises past `threshold(row)` within a gesture; invariant 9 allows domain events. The layer plays `swipe-commit` = `scale [1, 1.25, 'rest']` (`--t-fast`) on the action icon of that row (`[data-star-btn]` for right, `.rf-unread-dot` for left). The edge "opacity pulse" is dropped (rule 3).
9. **Second file and bridge.** Design §6.1 permits `motion-presets.js` once `motion.js` passes about 800 lines; s2 adds about 900 lines, and `motion.js` is 765 lines already. `motion-presets.js` uses `RFMotion.play`, `RFMotion.definePreset` and `RFMotion._layer`: a non-enumerable, frozen object `{ REST: 'rest', vtSwap(target) → boolean, claim(key) → boolean }` that s2-T2 creates (`vtSwap` returns `false`) and s2-T4 implements. The guard treats `_layer` outside the two home files as a violation (s2-T7). The file is in no ALLOW list. It is a home file with the engine rules, and anime calls are forbidden in it (all anime calls stay in `motion.js`, §6.13).
10. **`static_url` needs the file.** The `base.html` tag for `motion-presets.js` (s2-T9) waits for s2-T10 to create the file; `test_dev_ui.py` `UI_SCRIPTS` (`:22-35`) and the `backend/tests/fixtures/dom_contract/*` goldens (they embed the script tags) change with it.
11. **Revert undoes inline writes made during an animation (WR-3).** Grep at `54a0d51` finds inline `opacity`/`translate`/`scale` writes only on settings and Catch-me-up checkboxes (`scope-selector.js:27`, `filter-edit.js:274,291`, `label-selector.js:27`, `catchup.js:202-231`) and the copy textarea (`app.js:3536`). `read.js` writes `transform` (not `translate`) on rows and `top` on the skeleton veil. No s2 target is affected; carried to s4 (checkbox entrances).
12. **anime registers custom properties globally (WR-2).** One line in CLAUDE.md (s2-T20).

## Global Constraints

- Everything from the s1 plan's Global Constraints still holds: anime 4.5.0 public API in `motion.js` only (`anime.waapi.animate`, `anime.spring`, `anime.waapi.convertEase`); the five engine rules; keys `opacity`, `scale`, `translate` only (no `transform`/`visibility` in s2); durations 125/165/300/400/700 ms; springs `press` 0.35/140→165, `pop` 0.5/220→400, `panel` 0.15/280→400, `snap` 0.25/160→165; cascade 10 visible, 20 ms apart, each ≤ 165, all ≤ 400; frequent ≤ 165; nothing past 700; reduced motion → no preset, `activeCount()` 0, no inline style, no View Transition (in-document: no override, `beforeTransition` cancelled, `_shellTransition` synchronous).
- No animation delays state or input: removals, swaps and class changes happen as today; FLIP and particles only follow.
- One owner per state change (§6.4.4, inv. 13): star/read/archive only from `articleStarChanged`/`articleReadChanged`/`articleArchiveChanged` with a last-shown-value `Map`; counters only from the counter path; the wave never pops counters itself.
- Same-id replacement is an update on every path; OOB never plays an entrance or FLIP (inv. 12).
- The layer never writes text or structure in elements other code owns; temporary nodes only in `#rf-motion-layer` (spans without `id`, `data-*`, `hx-*`, `aria-*`), inert, `aria-hidden`.
- **Snapshot closure is read-only** (same list as s1: `app/partials/{ai_blocks,archive_button,article_content,article_detail,article_meta_date,article_row,article_title,chat,error_bar,read_button,readable_progress,row_poll,saved_icons,score_badge,share_button,star_icon,story_block}.html`, `ui/{display,forms,nav,overlay,readfine}.html`); `OFFLINE_TEMPLATE_VERSION` stays `7`, hash `6a5a389617b4977d`. Rows, stars, badges and `<article>` are bound by registry selectors in `motion-presets.js`.
- Static `<script src>` only; CSP unchanged; colours from tokens; resting screens pixel-identical (inv. 8).
- **Generated files belong to s2-T16** (`backend/app/static/css/tailwind.css`, `docs/ui-dom-contract.md`, `backend/tests/fixtures/dom_contract/*`). Before it the only excused gaps are missing contract items, a stale `tailwind.css` and stale DOM-contract goldens. Browsers from s2-T18 (s2-T1 runs its own spec only).
- At most 5 new tests per task; no weakened tests (rewrites named above are per §9); stop after 3 failed approaches.

### Test environment

`/bin/sh -c` from `/projects/readfine/ui-redesign`, no `ARH_W_DEV_*`. Present: `backend/.venv`, `node_modules`, vendored anime/Basecoat/htmx, Chrome, WebKit.

- Node: `TMPDIR=/var/tmp node --test <files>` → `ℹ fail 0`.
- No-database pytest uses the dummy URL `postgresql+asyncpg://readfine:readfine@127.0.0.1:4253/rf_motion_nodb`.
- E2E, visual, full pytest: throwaway `rf-int-pg-motion` (rootless docker, `postgres:16-alpine`, tmpfs, `127.0.0.1:4253` only, db `readfine_e2e`) through `sh scripts/motion-e2e-db.sh` with `uv` on `PATH` (`export PATH="$HOME/.local/bin:$PATH"`). Never 4250, `readfine_pytest`/`readfine_test` or production (`db-guard.mjs` refuses). One heavy check at a time; afterwards `docker rm -f rf-int-pg-motion`. Scratch CSS: `/var/tmp/rf-s2-<task>css`.
- jsdom tests that need htmx semantics (§13 risk "swapOverride and htmx event order") load the real `backend/app/static/js/htmx.min.js` the way `tests/js/offline-sync.test.mjs` does; `app.js` tests use `tests/js/harness.mjs` `browser()`.

## Review Focus

1. **Double animation and one owner:** an optimistic star, its server confirmation and the OOB re-render give one `star-on`; a counter seen by the observer and by `afterSettle` gives one `count-pop`; a VT swap plays no entrance. → s2-T12, s2-T13, s2-T14; s2-T18 inventory table.
2. **Input never waits:** a click on row 2 during `list-enter` opens row 2; FLIP after Saved removal; the shell transition's deferred update is flushed on `htmx:beforeSwap` and `keydown`. → s2-T3, s2-T11; s2-T18 `input is never blocked`.
3. **No traces:** a read row (`opacity-75`) after `list-enter` and after FLIP keeps no inline `opacity`; a native `cancel()` mid-cascade leaves nothing; `pointerdown` during `swipe-snap` leaves no `translate`; `#rf-motion-layer` empty at rest and in the visual harness. → s2-T18.
4. **One transition per action on the phone and the 300 ms veto:** Back plus `popstate` gives 1; Escape over the story overlay gives 1; j/k gives 0; `html[data-rf-vt]` is gone after each. → s2-T3, s2-T4, s2-T5; s2-T19.
5. **Replacement is not removal or entrance:** OOB `outerHTML` of a row, `row_poll`, JS `replaceWith` with the same id. → s2-T10, s2-T11.

## File map

| Files | Task |
|---|---|
| `tests/e2e/motion.spec.mjs` (cases 1 and 3), `scripts/motion-e2e-db.sh`, new `tests/js/motion-e2e-db.test.mjs` | s2-T1 |
| `backend/app/static/js/ui/motion.js`, `tests/js/motion.test.mjs`, `tests/js/motion-presets.test.mjs` | s2-T2 |
| `backend/app/static/js/ui/motion.js`, `tests/js/motion.test.mjs`, new `tests/js/motion-vt.test.mjs` | s2-T3 |
| `backend/app/static/js/ui/motion.js`, new `tests/js/motion-detail-vt.test.mjs` | s2-T4 |
| `backend/app/static/js/app.js`, new `tests/js/app-motion.test.mjs` | s2-T5 |
| `backend/app/static/js/ui/read.js`, `tests/js/ui-read.test.mjs` | s2-T6 |
| `scripts/check-motion-calls.mjs`, `tests/js/check-motion-calls.test.mjs` | s2-T7 |
| `styles/motion.css`, `tests/js/motion-css.test.mjs` | s2-T8 |
| `backend/app/templates/app/main.html`, `backend/app/templates/base.html`, `backend/app/templates/dev/ui.html`, `backend/tests/test_dev_ui.py` | s2-T9 |
| new `backend/app/static/js/ui/motion-presets.js`, new `tests/js/motion-enter.test.mjs` | s2-T10 |
| `ui/motion-presets.js`, new `tests/js/motion-flip.test.mjs` | s2-T11 |
| `ui/motion-presets.js`, new `tests/js/motion-state.test.mjs` | s2-T12 |
| `ui/motion-presets.js`, new `tests/js/motion-counters.test.mjs` | s2-T13 |
| `ui/motion-presets.js`, new `tests/js/motion-article.test.mjs` | s2-T14 |
| `ui/motion-presets.js`, new `tests/js/motion-swipe.test.mjs` | s2-T15 |
| `backend/app/static/css/tailwind.css`, `docs/ui-dom-contract.md`, `backend/tests/fixtures/dom_contract/*` | s2-T16 |
| `tests/e2e/fixtures/seed.py`, new `tests/e2e/motion-helpers.mjs`, `tests/e2e/motion.spec.mjs` (imports) | s2-T17 |
| `tests/e2e/motion.spec.mjs`, `tests/e2e/read.spec.mjs`, `tests/visual/key-screens.spec.mjs` | s2-T18 |
| new `tests/e2e/motion-vt.spec.mjs`, `tests/e2e/offline.spec.mjs` | s2-T19 |
| `CLAUDE.md`, `CHANGELOG.md`, `backend/app/content/features.yml`, `FEATURES.md` | s2-T20 |

## Tasks

### Task s2-T1: Robust closing-overlay e2e and an honest e2e database script

**Size** M · agent: worker · blocked_by: — · verifierRequired: true

**Files:** `tests/e2e/motion.spec.mjs` (cases 1 and 3 only) · `scripts/motion-e2e-db.sh` · `tests/js/motion-e2e-db.test.mjs`

**Checks** `[{"id":"s2-T1-js","name":"db script fails loudly; shell syntax","cmd":"sh -n scripts/motion-e2e-db.sh && TMPDIR=/var/tmp node --test tests/js/motion-e2e-db.test.mjs","timeoutSec":120},{"id":"s2-T1-e2e","name":"motion spec, case 3 repeated and under CPU throttling","cmd":"export PATH=\"$HOME/.local/bin:$PATH\" && sh scripts/motion-e2e-db.sh && export TMPDIR=/var/tmp E2E_DATABASE_URL=postgresql+asyncpg://readfine:readfine@127.0.0.1:4253/readfine_e2e && npx playwright test tests/e2e/motion.spec.mjs --project=chrome && npx playwright test tests/e2e/motion.spec.mjs --project=chrome -g 'closing' --repeat-each=20 && RF_E2E_CPU_THROTTLE=6 npx playwright test tests/e2e/motion.spec.mjs --project=chrome -g 'closing' --repeat-each=5 && npx playwright test tests/e2e/motion.spec.mjs --project=webkit -g 'closing'","timeoutSec":2400,"heavy":true}]`

**Interfaces.**
- Consumes: the s1 spec helpers (`idle`, `center`, `__label`, `lastPair`) and the s1 CSS (`motion.css:34`, the closing-overlay `pointer-events: none` rule; unchanged).
- Produces:
  - **Case 3 (`motion.spec.mjs:389-455`) without a race.** What it proves stays the same: the click lands while the overlay is still exiting (`exiting === true`), and it reaches the element below (`inside === false`). The proxy bound `delta < 125` (`:431`, `:451`) is dropped. Instead the exit is **held**: a `MutationObserver` on the overlay (`aria-hidden` for the menu, `open` for the dialog) reacts to the closing mutation in its microtask, in the same task as the close. It forces style (`getComputedStyle(el).opacity`), records each running `CSSTransition`/`CSSAnimation` of the overlay and its subtree with `effect.getTiming().duration`, and `pause()`s them. Then comes the Playwright click. Then everything is `play()`ed and the test asserts the overlay hidden (and `!:modal`). New load-independent timing check: every held exit duration ≤ 165 ms (`--t-fast-max`); the menu and the dialog exits are `--t-fast`, 125 ms. Allowed fallback, if pausing does not hold in a browser: inject, for these two overlays only, a long exit (`transition-duration: 2s` on the closing state) with `page.addStyleTag`, leaving the `pointer-events` rule untouched. The worker reports which one works.
  - **Negative control in the same case** (keeps it able to fail): a style `pointer-events: auto !important` on the closing state of the menu (and of the dialog where a hold was established). The same Escape-hold-click sequence must then report `inside === true`. Remove the style afterwards.
  - **WebKit, accepted limit:** WebKit runs no exit on a closing `<dialog>` (seen 2026-11-28: nothing running 41 ms after Escape), so there is nothing to hold. In WebKit the dialog half asserts `inside === false` only and skips the control; the note stays at `:448-450`.
  - **CPU throttle hook:** when `process.env.RF_E2E_CPU_THROTTLE` is set and the browser is Chromium, case 3 sends `Emulation.setCPUThrottlingRate` with that rate through a CDP session before Escape, and resets it to 1 at the end.
  - **Case 1 row press (`:254`, finding F2):** also `toBeLessThan(1)` on `scale[1]`.
  - **`motion-e2e-db.sh` (finding F3):** keep the reuse/recreate logic and the throwaway scope. `docker rm -f` may fail silently (the container may be absent). The output of `docker run` is captured, and a failure prints `motion-e2e-db: docker run failed` plus that output to stderr, then exits 1 at once without entering the 60 s wait. A wait timeout prints `motion-e2e-db: rf-int-pg-motion not ready after 60 s` plus `docker logs --tail 20` to stderr. A failed alembic run prints its captured output after the existing message. A success path stays quiet.
- [ ] **RED**, three cases in `tests/js/motion-e2e-db.test.mjs` (run the script with `child_process.spawnSync('sh', [script])`, `PATH` = a temp dir holding stub `docker` and `uv` scripts first, then `/usr/bin:/bin`; no real docker):
  1. `motion db script: a failed docker run is reported with its output and stops at once`: stub `docker exec` → exit 1, `docker run` → prints `stub: no space left` to stderr and exits 125; the script exits non-zero within 5 s, and its stderr contains `docker run failed` and `stub: no space left`.
  2. `motion db script: a failed migration shows alembic's own output`: `docker exec` → 0, `uv` → prints `stub: alembic boom`, exit 1; exit non-zero; stderr contains `alembic upgrade failed` and `stub: alembic boom`.
  3. `motion db script: a ready container and a good migration stay quiet`: all stubs exit 0; exit 0; stdout and stderr empty.
  The e2e changes (case 3 hold, the negative control, case 1 bound) are rewrites of existing cases, not new tests.
- [ ] Run `s2-T1-js`. Expected: cases 1 and 2 fail (the script loops 60 s or hides the stub output; use a 10 s spawn timeout).
- [ ] **GREEN:** `s2-T1-js` → `ℹ fail 0`; `s2-T1-e2e` → all `passed`, 20/20 and 5/5 on the repeated runs. Report: the hold method used, the held durations, and that the control turned `inside` true.

### Task s2-T2: Core follow-ups in motion.js (press from the resting scale, layer skip, cascade hold, flash, bridge)

**Size** M · agent: worker · blocked_by: — · verifierRequired: true

**Files:** `backend/app/static/js/ui/motion.js` · `tests/js/motion.test.mjs` · `tests/js/motion-presets.test.mjs`

**Checks** `[{"id":"s2-T2-js","name":"motion.js parses; motion unit tests","cmd":"node --check backend/app/static/js/ui/motion.js && TMPDIR=/var/tmp node --test tests/js/motion.test.mjs tests/js/motion-presets.test.mjs tests/js/ui-read.test.mjs && node scripts/check-motion-calls.mjs","timeoutSec":300}]`

**Interfaces.**
- Consumes: as-built `motion.js` (presets `:291-324`, `pressTarget` `:412-424`, `afterSwap` listener `:757-764`, api `:737-755`).
- Produces:
  - `play(name, target, opts)`: before `build`, stops the target's own live instances that share any of the preset's keys (as `stopOwn`, `:163`).
  - `press`/`press-soft` build: `r` = the target's resting computed `scale` when it is one number, else 1; frames `scale: [r, r × 0.94 | r × 0.985, 'rest']`. Unchanged for elements without a scale.
  - `pressTarget` returns `null` for anything inside `#rf-motion-layer` (§6.4.3; s1 finding `s1-T1-v3-rf-motion-layer-skip`; kept here because `pressTarget` lives in `motion.js`).
  - `list-enter`: items are `opts.items` (an array of elements) when given, else `target.children`; as now for the first `--rf-stagger-max` items in view; every further item **in view** gets a hold step `{frames: {opacity: [0, 'rest']}, duration: 1, delay: (max − 1) × step}`; children out of view get nothing. The comment at `:307-308` says exactly that.
  - `flash` preset (CSS kind, §6.3/§6.8 point 6): `RFMotion.play('flash', el)` → `null` under the usual conditions; otherwise removes `rf-flash`, forces a reflow, adds `rf-flash`, records the trace, counts in `activeCount()` until `animationend` (own, `animationName === 'rf-flash'`) or a safety timer of `--t-slow` + 100 ms removes the class; `handle.stop()` removes the class at once. `presets.flash` = `{keys: [], budget: 700, frequent: false, css: 'rf-flash'}`; `definePreset` stays closed to other `css` presets (only the core registers one).
  - `motion.js` no longer listens to `htmx:afterSwap` (entrances move to s2-T10); `RFMotion.enter(root)` keeps its contract for `/dev/ui`.
  - `RFMotion._layer`: `Object.defineProperty(api, '_layer', {enumerable: false, value: Object.freeze({REST: 'rest', vtSwap: function () { return vtSwapImpl.apply(null, arguments); }, claim: function (key) { … }})})` with `vtSwapImpl = () => false` until s2-T4; `claim(key)` returns `true` the first time a key is claimed, `false` afterwards (the second file's double-load guard).
  - Header comment (`:1-16`): two files, the bridge, no global `afterSwap` listener here.
- [ ] **RED**, four new cases in `tests/js/motion-presets.test.mjs` plus two rewrites:
  1. `motion press: starts from the element's resting scale and still dips`: `getComputedStyle` stub `scale: '1.1'` → frames `[1.1, ≈1.034, '1.1']`; with `none` → `[1, 0.94, 'none']`; a second press stops the first (native `cancel()` logged) **before** `getComputedStyle` is read, and starts again from rest.
  2. `motion press: nothing inside #rf-motion-layer is pressed`: a `<button>` inside `<div id="rf-motion-layer">` → no `waapi.animate` call.
  3. `motion flash: a CSS-class preset that cleans up after itself`: class added, trace entry, `activeCount() === 1`, removed on `animationend` and on the timer (fake clock), replay restarts, reduced → `null` and no class.
  4. `motion layer bridge: _layer is frozen, hidden from keys, REST is 'rest', vtSwap is false, claim is true once per key`.
  Rewrites (named, per §9): the s1 cascade case (`list-enter animates at most 10 visible children…`) now asserts: children 0–9 animate with delays 0…180 and end ≤ 400; children 10–29 in view get one `opacity` step `[0, rest]` with duration 1 and delay 180; children out of view get none; with `opts.items` only those items count. `motion.test.mjs:104` becomes `motion: enter(root) plays each element once; motion.js alone plays nothing on afterSwap`.
- [ ] Run `s2-T2-js`. Expected: the four new cases and the two rewrites fail.
- [ ] **GREEN:** `s2-T2-js` → `ℹ fail 0`, `motion-calls: OK`. Report the line count of `motion.js`.

### Task s2-T3: View Transition wrapper, transition keys and the flush

**Size** M · agent: worker · blocked_by: s2-T2 · verifierRequired: true

**Files:** `backend/app/static/js/ui/motion.js` · `tests/js/motion.test.mjs` · `tests/js/motion-vt.test.mjs`

**Checks** `[{"id":"s2-T3-js","name":"VT wrapper and transition tests","cmd":"node --check backend/app/static/js/ui/motion.js && TMPDIR=/var/tmp node --test tests/js/motion.test.mjs tests/js/motion-presets.test.mjs tests/js/motion-vt.test.mjs && node scripts/check-motion-calls.mjs","timeoutSec":300}]`

**Interfaces.**
- Consumes: s2-T2's `motion.js`.
- Produces (design §6.6.1, §6.6.2 "Обёртка"):
  - At load, if `document.startViewTransition` exists, it is wrapped **once** (own property on `document`; the double-load guard holds). The wrapper: (1) if `pendingScope` is set, writes `html[data-rf-vt]` = scope **before** calling the original, records the `detail` start time when scope is `detail`, clears `pendingScope`; (2) calls the original with `this === document` and the same arguments; (3) stores every returned transition as `current` and clears the attribute on `finished` (resolve and reject) **only if `current` is still that transition**; (4) if the original throws: clears the attribute, runs the update callback synchronously, returns a resolved stand-in `{finished, ready, updateCallbackDone, skipTransition}`. `pendingScope` is also reset on `htmx:afterSettle` and `htmx:swapError`.
  - `RFMotion.transition(update, opts?)`, `opts = {key, scope}`: reduced motion or no API → `update()` synchronously (old contract). Otherwise `update` is wrapped once-only; while a transition's update has not run, a call with the **same** `key` returns the current handle and does not call its own `update`; a call with a **different** key first runs the pending update synchronously, then skips the old transition and starts the new one. Sets `pendingScope = opts.scope` and goes through `document.startViewTransition` (so the wrapper sees it).
  - Flush: capture listeners on `document` for `htmx:beforeSwap` and `keydown` run a pending update synchronously (once) and `skipTransition()` it.
  - `idle()` waits for `current.finished` (replaces `running`, `:459-473`).
  - Internal `vtStartedAt('detail')` for s2-T4.
- [ ] **RED**, five cases in `tests/js/motion-vt.test.mjs` (stub `document.startViewTransition` returning `{finished, ready, updateCallbackDone, skipTransition}` with controllable promises; the callback is called on a microtask, like the browser after its snapshot) plus one rewrite:
  1. `motion vt: the wrapper is installed once, sets data-rf-vt before the original and keeps this and arguments` (§9 items 1, 13).
  2. `motion vt: the attribute clears on resolve and on reject, never by a stale transition's finished` (§9 item 13).
  3. `motion vt: an unscoped transition becomes current and clears; a throwing original clears and runs the update; pendingScope resets on afterSettle and swapError` (§9 item 13).
  4. `motion transition: one key folds into one transition and one update; another key flushes first` (§9 item 12).
  5. `motion transition: beforeSwap and keydown run the pending update once; reduced motion runs it synchronously` (§9 items 2, 12).
  Rewrite `motion.test.mjs:140` as `motion: transition without opts keeps the old contract through the wrapper`.
- [ ] Run `s2-T3-js`. Expected: the five new cases fail.
- [ ] **GREEN:** `s2-T3-js` → `ℹ fail 0`.

### Task s2-T4: Article open through a View Transition in three columns

**Size** M · agent: worker · blocked_by: s2-T3 · verifierRequired: true

**Files:** `backend/app/static/js/ui/motion.js` · `tests/js/motion-detail-vt.test.mjs`

**Checks** `[{"id":"s2-T4-js","name":"swapOverride and veto on the real htmx","cmd":"node --check backend/app/static/js/ui/motion.js && TMPDIR=/var/tmp node --test tests/js/motion-detail-vt.test.mjs tests/js/motion-vt.test.mjs tests/js/motion.test.mjs tests/js/motion-presets.test.mjs && node scripts/check-motion-calls.mjs","timeoutSec":300}]`

**Interfaces.**
- Consumes: s2-T3's wrapper (`pendingScope`, `vtStartedAt`); `data-motion-transition="detail"` on `#article-detail` (s2-T9; tests build their own markup).
- Produces (design §6.6.2, §9 item 11):
  - Trust: the capture listener on `htmx:configRequest` stores `triggeringEvent.isTrusted` per requesting element; capture listeners on `pointerdown`/`click` remember the last trusted one on `[data-open-story-member]` (for `htmx.ajax` from `_openStoryMember`, which has no `triggeringEvent`).
  - Capture listener on `htmx:beforeSwap` sets `detail.swapOverride` only when all hold: `detail.shouldSwap`; the target has `data-motion-transition`; the requesting element is `.article-row` or `[data-open-story-member]`; `html[data-layout="3"]` and `html[data-bucket]` ≠ `small`; not reduced; `!document.hidden`; `document.startViewTransition` exists; the trigger was trusted; and the last `detail` start (`vtStartedAt`) is ≥ 300 ms ago. Value: `(detail.swapOverride || inherited hx-swap of the requesting element || htmx.config.defaultSwapStyle)` + ` transition:true` when it has no `transition:`, + ` settle:0ms` when it has no `settle:`.
  - Capture listener on `htmx:beforeTransition`: the same conditions as veto (`preventDefault()`); otherwise `pendingScope = 'detail'`.
  - `_layer.vtSwap(target)`: `true` from an override set for that target until its `htmx:afterSettle`, unless the `beforeTransition` was vetoed.
- [ ] **RED**, five cases in `tests/js/motion-detail-vt.test.mjs` (real `htmx.min.js` in jsdom, server answers stubbed at the XHR level as in `offline-sync.test.mjs`; stub `startViewTransition`):
  1. `motion detail vt: a trusted row click in three columns gets the full swap spec plus transition:true settle:0ms` (row `hx-swap`, `HX-Reswap`, an `htmx.ajax` swap; an existing `settle:` not doubled).
  2. `motion detail vt: no override and a vetoed beforeTransition for an untrusted click, reduced motion, layout 2, bucket small, no API, shouldSwap false, a non-row requester`.
  3. `motion detail vt: the 300 ms window is measured from the wrapper's start, so the first open is not vetoed by itself and a second open within 300 ms is`.
  4. `motion detail vt: a story member opened by htmx.ajax after a trusted pointerdown on it qualifies; after an untrusted one it does not`.
  5. `motion detail vt: _layer.vtSwap is true for the target during the transitioned swap and false after afterSettle or a veto`.
- [ ] Run `s2-T4-js`. Expected: five failures.
- [ ] **GREEN:** `s2-T4-js` → `ℹ fail 0`.

### Task s2-T5: `_shellTransition` and its six call sites in app.js

**Size** M · agent: worker · blocked_by: — · verifierRequired: true

**Files:** `backend/app/static/js/app.js` · `tests/js/app-motion.test.mjs`

**Checks** `[{"id":"s2-T5-js","name":"shell helper tests; app.js suites; guard","cmd":"node --check backend/app/static/js/app.js && TMPDIR=/var/tmp node --test tests/js/app-motion.test.mjs tests/js/story-overlay.test.mjs tests/js/story-unfold.test.mjs tests/js/keyboard-shortcuts.test.mjs tests/js/mark-read-on-scroll.test.mjs tests/js/landing-compat.test.mjs && node scripts/check-motion-calls.mjs","timeoutSec":300}]`

**Interfaces.**
- Consumes: `RFMotion.transition(fn, {key, scope})` (s2-T3; tests stub it, so this task runs beside the core chain).
- Produces (design §6.6.1 table, verified at `54a0d51`):
  - `function _shellTransition(key, fn)`: `scope` from the suffix (`:on` → `shell-open`, `:off` → `shell-close`); `window.RFMotion && typeof window.RFMotion.transition === 'function'` → `RFMotion.transition(fn, {key, scope})`, else `fn()` synchronously. The only `RFMotion.transition(` in `app.js`.
  - Site 1, `app.js:3520` (afterSettle, phone fullscreen, not yet open): `_shellTransition('mobile-detail-open:on', …)` wraps the class add and `scrollTop = 0`; `pushState` stays synchronous outside; the `replaceState` branch (`:3517-3518`) is not wrapped.
  - Site 2, `:3505` (Back button, last branch): `_dwellSend()` before, `_shellTransition('mobile-detail-open:off', …)` removes both classes, `history.back()` right after the call.
  - Site 3, `:3774` (popstate, phone): `mobile-sidebar-open` toggles synchronously outside; `mobile-detail-open` is wrapped only when `contains('mobile-detail-open') !== !!state.mobileDetailOpen`, with key `state.mobileDetailOpen ? 'mobile-detail-open:on' : 'mobile-detail-open:off'` (the one allowed ternary form).
  - Site 4, `:1396` (`_openStoryMember`): the class add in `_shellTransition('story-detail-open:on', …)`; `pushState` synchronous outside.
  - Sites 5 and 6, `:1406-1414` and `:1048-1055`: after the `contains` check, the whole body (`_dwellSend`, class removal, panel clear, `_dwellResume` for 5) runs inside `_shellTransition('story-detail-open:off' | 'deeplink-detail-open:off', …)`; the function still returns `true`/`false` synchronously.
  - Not wrapped: `:164`, `:171` (layout changes), `:1038` (first paint).
- [ ] **RED**, five cases in `tests/js/app-motion.test.mjs` (`harness.mjs` `browser()` with a `before` hook installing a stub `RFMotion.transition` that records `{key, scope}` and runs `fn` on a microtask; plus a source read of `app.js`):
  1. `app motion: _shellTransition derives the scope from the key and runs fn at once without the layer`.
  2. `app motion: exactly six helper calls, each keyed by a listed literal or the one two-literal ternary, and one RFMotion.transition inside the helper` (§9 item 12, source read with the guard's `blankJsComments`).
  3. `app motion: Back on the phone sends dwell first, wraps the class change, then calls history.back` (sites 2 and 1: open via a settled swap pushes state outside and toggles the class inside).
  4. `app motion: popstate wraps mobile-detail-open only when it changes and keeps the sidebar class synchronous` (site 3).
  5. `app motion: closing the story and deep-link overlays returns synchronously and runs dwell, class and panel clear inside the transition` (sites 5, 6, and 4's open).
- [ ] Run `s2-T5-js`. Expected: five failures (no helper yet).
- [ ] **GREEN:** `s2-T5-js` → `ℹ fail 0`, `motion-calls: OK` (the s1 bounds already allow it).

### Task s2-T6: Swipe snap-back through `swipe-snap`, the armed event

**Size** S · agent: worker · blocked_by: — · verifierRequired: false

**Files:** `backend/app/static/js/ui/read.js` · `tests/js/ui-read.test.mjs`

**Checks** `[{"id":"s2-T6-js","name":"read tests; no alias, no animate","cmd":"node --check backend/app/static/js/ui/read.js && TMPDIR=/var/tmp node --test tests/js/ui-read.test.mjs && ! grep -nE '=\\s*window\\.RFMotion\\b|\\.animate\\s*\\(' backend/app/static/js/ui/read.js && node scripts/check-motion-calls.mjs","timeoutSec":120}]`

**Interfaces.**
- Consumes: `RFMotion.play('swipe-snap', row, {from: dx})` (preset in s2-T15; tests stub it).
- Produces:
  - `snapBack(row, dx)` (`read.js:249-262`): `clearRow(row)` first (attribute and inline `transform` gone, end state at once), then, if `dx` and `window.RFMotion && typeof window.RFMotion.play === 'function'`, the literal call `window.RFMotion.play('swipe-snap', row, {from: dx})`. No local alias of `RFMotion`, no `.animate(`, no reduced check (the layer does it). The header comment at `:224-225` matches.
  - `rf:swipearmed`: in `pointermove`, when `|dx|` rises to `≥ threshold(row)` from below within the gesture, `row.dispatchEvent(new CustomEvent('rf:swipearmed', {bubbles: true, detail: {dir: dx > 0 ? 'right' : 'left'}}))`; again only after it fell below and rose again.
- [ ] **RED**, three new cases in `tests/js/ui-read.test.mjs` (`swipeRig`, stub `RFMotion.play` recording calls and the row's state at call time):
  1. `read: snap-back clears the row first, then plays swipe-snap with the drag distance`.
  2. `read: without RFMotion or play the row is cleared at once and nothing throws`.
  3. `read: rf:swipearmed fires once per crossing of the threshold, with the direction, never for a mouse or a vertical pan`.
  The existing reduced-motion case (`:246`, real `motion.js`) stays green unchanged: under reduced `play` returns `null` after `clearRow`.
- [ ] Run `s2-T6-js`. Expected: the three new cases fail; the grep fails on the alias.
- [ ] **GREEN:** `s2-T6-js` → `ℹ fail 0`, grep silent, `motion-calls: OK`.

### Task s2-T7: The guard learns the second home file and closes the alias gaps

**Size** M · agent: worker · blocked_by: s2-T6 · verifierRequired: true

**Files:** `scripts/check-motion-calls.mjs` · `tests/js/check-motion-calls.test.mjs`

**Checks** `[{"id":"s2-T7-js","name":"guard tests; the tree passes","cmd":"TMPDIR=/var/tmp node --test tests/js/check-motion-calls.test.mjs && node scripts/check-motion-calls.mjs","timeoutSec":120}]`

**Interfaces.**
- Consumes: s2-T6's `read.js` (no `.animate(`, no alias).
- Produces:
  - `export const PRESETS = \`${JS}/ui/motion-presets.js\``; `HOMES = [MOTION, PRESETS]`. For `PRESETS`: the engine rules (`persist`, `commitStyles`, transform keys) and every outside rule except `rfmotion-play`, `rfmotion-enter` (both allowed there, unbounded); additionally `waapi` and `anime` mentions are hits (`anime-call`, `window-anime`, new `waapi-call` `\bwaapi\b`); `.animate(` is a hit there too.
  - New outside rule `rfmotion-alias`: an assignment, initialiser or destructuring whose value is `RFMotion`/`window.RFMotion` itself (`var m = window.RFMotion;`, `m = RFMotion`, `const {play} = window.RFMotion`) outside the homes; comparisons (`===`, `!==`) and member reads (`window.RFMotion.reduced()`, `if (window.RFMotion && …)`) stay allowed. The exact regex is the worker's; `assistant.js:217` and `feeds-settings.js:60-65` keep passing.
  - New outside rule `rfmotion-layer`: `RFMotion${DOT}_layer` outside the homes.
  - Shell helper: `_shellTransition(` outside `app.js` → `shell-transition-outside`; in `app.js` the call pattern also counts `window._shellTransition(` (drop `.` from the lookbehind at `:72`, keep the definition exempt), with the same count and key checks.
  - `ALLOW`: the transitional `read.js` `animate-call` entry (`:51`) is removed; the `read.js` `rfmotion-play` entry (`names: ['swipe-snap']`, max 1) stays.
  - Header comment (`:1-24`) rewritten: two homes, the alias rule (aliases are now hits, so the "not seen" limit shrinks to computed access).
- [ ] **RED**, four new cases and one rewrite in `tests/js/check-motion-calls.test.mjs` (in-memory fixtures):
  1. `motion calls: motion-presets.js is a home for play and definePreset but may not call anime or waapi or break the engine rules`.
  2. `motion calls: aliasing RFMotion outside the homes is reported, reading its members is not`.
  3. `motion calls: _layer outside the homes is reported`.
  4. `motion calls: window._shellTransition counts in app.js and the helper anywhere else is reported`.
  Rewrite `motion calls: transitional calls are bounded…` (`:248`): `read.js` has no transitional allowance; an `.animate(` there is a hit; `feeds-settings.js` keeps one until s4.
- [ ] Run `s2-T7-js`. Expected: four failures plus the rewrite.
- [ ] **GREEN:** `s2-T7-js` → `ℹ fail 0`, `motion-calls: OK (N files)`.

### Task s2-T8: Motion CSS for in-document transitions, the layer and the reduced gaps

**Size** M · agent: worker · blocked_by: — · verifierRequired: true

**Files:** `styles/motion.css` · `tests/js/motion-css.test.mjs`

**Checks** `[{"id":"s2-T8-js","name":"motion CSS tests","cmd":"TMPDIR=/var/tmp node --test tests/js/motion-css.test.mjs tests/js/tailwind-build.test.mjs tests/js/tailwind-layers.test.mjs tests/js/theme-tokens.test.mjs","timeoutSec":600},{"id":"s2-T8-build","name":"scratch build keeps the rules; source checks","cmd":"mkdir -p /var/tmp/rf-s2-t8css && node scripts/build-css.mjs -i input.css -o /var/tmp/rf-s2-t8css/tailwind.css && grep -q 'rf-detail' /var/tmp/rf-s2-t8css/tailwind.css && grep -q 'rf-motion-layer' /var/tmp/rf-s2-t8css/tailwind.css && node scripts/check-colours.mjs && node scripts/check-css-vars.mjs && node scripts/check-tw4-classes.mjs","timeoutSec":300}]`

**Interfaces.**
- Consumes: s1 `motion.css`.
- Produces:
  - Under `html[data-rf-vt]` (§6.6.2): `#article-detail { view-transition-name: rf-detail }`; `#sidebar, #tab-bar { view-transition-name: none }`; `::view-transition-group/old/new(root) { animation: none }`; `html[data-rf-vt="shell-open"]::view-transition-new(rf-detail)` enters from `translate: 16px 0` with `opacity` 0 → 1 (`@keyframes rf-detail-in`), `html[data-rf-vt="shell-close"]::view-transition-old(rf-detail)` leaves to `translate: 16px 0`, opacity → 0 (`rf-detail-out`); `detail` uses the default cross-fade of `rf-detail`; all capped by the existing `(*)` rule at `--t-fast-max`, easing `--rf-ease-out`/`--rf-ease-in`. No `transform` on `#article-detail` itself.
  - **Shell not over an open modal during a cross-document transition** (s1 finding `s1-T2-v4-vt-named-over-overlays`): inside the no-preference block, `html:has(:modal) :is(#sidebar, #tab-bar) { view-transition-name: none }`.
  - `#rf-motion-layer { position: fixed; inset: 0; pointer-events: none; z-index: 45; overflow: hidden }` (above the phone sidebar 30 and the full-screen article 40, below the banner 50; the full-screen bottom-bar star needs > 40); `#rf-motion-layer > span { position: absolute; width: 0.375rem; height: 0.375rem; margin: -0.1875rem 0 0 -0.1875rem; border-radius: 9999px; background-color: var(--rf-star); opacity: 0 }` (rest is invisible; particles animate to it).
  - Reduced block: add `.sidebar + *` and `.sidebar details > summary::after` to the `transition-duration: 0.01ms !important` list (Basecoat `sidebar.css:14-15, 89-92`; s1 finding `s1-T2-v4-pseudo-and-sibling`).
- [ ] **RED**, three new cases and one rewrite in `tests/js/motion-css.test.mjs`:
  1. `motion css: in-document transition rules live only under html[data-rf-vt], with only root and rf-detail named` (§9 item 14).
  2. `motion css: shell names drop while a modal is open, inside no-preference only`.
  3. `motion css: the particle layer is fixed, ignores the pointer, sits at z 45 and its particles rest invisible in the star colour`.
  Rewrite case 2 (`:111`, the pinned selector list) to include `.sidebar + *` and `.sidebar details > summary::after`.
- [ ] Run `s2-T8-js`. Expected: three failures plus the rewrite.
- [ ] **GREEN:** `s2-T8-js`, `s2-T8-build` → `ℹ fail 0`, three `OK`. Never write `tailwind.css`.

### Task s2-T9: Templates: the transition target, the second script tag, the gallery

**Size** S · agent: worker · blocked_by: s2-T10 · verifierRequired: false

**Files:** `backend/app/templates/app/main.html` · `backend/app/templates/base.html` · `backend/app/templates/dev/ui.html` · `backend/tests/test_dev_ui.py`

**Checks** `[{"id":"s2-T9-py","name":"gallery, script tags, CSP, snapshot untouched","cmd":"node scripts/check-colours.mjs && node scripts/check-tw4-classes.mjs && node scripts/check-motion-calls.mjs && cd backend && SECRET_KEY=ci-test-secret-key-0123456789abcdef ENCRYPTION_KEY=ci0123456789abcdef0123456789abcd DATABASE_URL=postgresql+asyncpg://readfine:readfine@127.0.0.1:4253/rf_motion_nodb .venv/bin/pytest -q -p no:cacheprovider tests/test_dev_ui.py tests/test_csp.py tests/test_offline_template_version.py tests/test_partials_online_unchanged.py","timeoutSec":300}]`

**Interfaces.**
- Consumes: the file `static/js/ui/motion-presets.js` (s2-T10); preset names from s2-T2 and s2-T10…T15 (markup only).
- Produces:
  - `main.html:321`: `<main id="article-detail" data-motion-transition="detail" …>` (outside the snapshot closure).
  - `base.html`: `<script src="{{ static_url('js/ui/motion-presets.js') }}" defer></script>` right after `:576` (`motion.js`), before `ui/dialog.js`.
  - `test_dev_ui.py` `UI_SCRIPTS`: `"ui/motion-presets.js"` after `"ui/motion.js"`.
  - `dev/ui.html` `#ui-motion`: Replay pairs (`data-ui-demo-play` / `data-ui-demo-target`) for `flash`, `flip`, `star-on`, `star-off`, `revert`, `read-dot`, `count-pop`, `swipe-snap`, `swipe-commit`, `busy-in`; targets are buttons or a `div` with a dot/badge; presets with options use their build defaults (`flip` `{dx: 0, dy: 24}`, `swipe-snap` `{from: 48}`, `read-dot` `{read: false}`). No new `RFMotion` call (the existing click branch serves all).
- [ ] **RED:** extend `test_gallery_replays_each_stage_preset` to the s2 names (rewrite, not new) and add `test_base_loads_motion_presets_after_motion`: the order is `motion.js` < `motion-presets.js` < `ui/dialog.js`, both `defer`, static.
- [ ] Run `s2-T9-py`. Expected: two failures.
- [ ] **GREEN:** `s2-T9-py` → three `OK`, `motion-calls: OK`, `passed`.

### Task s2-T10: motion-presets.js and entrances (navigation vs refresh, same id, visibility)

**Size** L · agent: worker · blocked_by: s2-T2, s2-T7 · verifierRequired: true

**Files:** `backend/app/static/js/ui/motion-presets.js` (new) · `tests/js/motion-enter.test.mjs` (new)

**Checks** `[{"id":"s2-T10-js","name":"entrance wiring on the real htmx","cmd":"node --check backend/app/static/js/ui/motion-presets.js && TMPDIR=/var/tmp node --test tests/js/motion-enter.test.mjs tests/js/motion-presets.test.mjs && node scripts/check-motion-calls.mjs","timeoutSec":300}]`

**Interfaces.**
- Consumes: `RFMotion.play`, `definePreset`, `reduced`, `tokens`, `_layer.REST`, `_layer.vtSwap` (s2-T2; s2-T4 makes `vtSwap` real, tests stub it).
- Produces (design §6.4.1, §6.7 skeleton, §6.9):
  - File skeleton: an IIFE that returns unless `window.RFMotion && RFMotion._layer`, and returns unless `RFMotion._layer.claim('motion-presets')` is `true` (double-load guard, §6.1); sections in this order, each owned by the named task: *swap bookkeeping, entrances* (T10), *FLIP* (T11), *state and particles* (T12), *counters, wave, AI* (T13), *article* (T14), *swipe* (T15). The header names the design sections and the bridge.
  - Swap bookkeeping (shared by later tasks; exported inside the IIFE as functions `isPoll(elt)`, `replacingHas(id)`, `onSettled(fn)`): `htmx:configRequest` (capture) marks a request as poll (§6.4.1 rule 2) when `detail.triggeringEvent.type` is `sidebarRefresh` or `every`-driven, or the requesting element's `hx-trigger` contains `every`, or contains `load` while the element sits inside already-shown content (not `#article-list` itself, not a navigation target). A missing `triggeringEvent` is **not** a poll: `htmx.ajax` navigation carries none (folder chips and palette `read.js:40-45`, `_autoLoadArticleList` `app.js:968`); `replacing` gets ids from `htmx:oobBeforeSwap` (target id when `detail.fragment` has an element with that id), from `htmx:beforeSwap` when the effective style (override, inherited `hx-swap`, default) is `outerHTML`, and from observer batches where an added element's id equals a removed one's; cleared on that request's `htmx:afterSettle` and on the next frame after an observer batch; a `WeakSet` of handled nodes; nodes with `htmx-added` are left to the htmx path.
  - Entrances: on `htmx:afterSwap` (the connected dispatch target, as s1) and on observer `childList` for containers with `data-motion` (each new child plays the container's preset and gets `data-motion-done`; the container itself is never marked). Registry: `#article-list` → `list-enter` on a navigation swap of the whole list (one pass, flag from `beforeSwap`) with `items` = its direct `.article-row` children (the list also holds the header, chips, the relevance intro, the sentinel and a spacer, `article_list.html:71-245`); the pagination append (`#load-more-sentinel`, `hx-swap="outerHTML"`, `article_list_append.html`) → one `list-enter` on `#article-list` with `items` = the new rows only, same cap. Visibility source: one `MutationObserver` on `body` (`childList`, `subtree`, `attributes`, `attributeFilter: ['hidden', 'class', 'aria-hidden', 'open']`, `attributeOldValue`) treats as "became visible" only: `hidden` removed; `aria-hidden` `true` → other; `open` added; `class` old value with the `hidden` token and new without; then `checkVisibility()`. Skipped: poll requests, `[data-motion-skip]` ancestors, OOB swaps (never), ids in `replacing` (marked done at once), VT swaps (`_layer.vtSwap(target)`), elements out of view (marked done).
  - Skeleton: a `.article-list-loading` child added to `#article-list` plays `fade-up-short` on itself.
  - No entrance on first paint (only swaps and mutations after `DOMContentLoaded`).
- [ ] **RED**, five cases in `tests/js/motion-enter.test.mjs` (real `htmx.min.js` + real `motion.js` + `motion-presets.js` in jsdom, stub `anime.waapi`, trace on; `getBoundingClientRect`/`checkVisibility` stubbed per element):
  1. `motion enter: a container plays on every new child of every swap, the container itself stays unmarked` (T17-R2 regression; JS-appended child too).
  2. `motion enter: poll swaps (every, sidebarRefresh, load inside shown content) and data-motion-skip play nothing, while an htmx.ajax swap of #article-list cascades`.
  3. `motion enter: a same-id replacement plays nothing on any path` (OOB `outerHTML` row inside `#article-list` with both `afterSwap` and the observer pair; JS `replaceWith`; main `outerHTML` with the same id).
  4. `motion enter: only the four visibility signals count` (`htmx-request`/`htmx-settling`/`active` class changes → nothing; each of the four → one `fade-up-short` on a `[data-motion="fade-up-short"]`).
  5. `motion enter: #article-list cascades on navigation, the append cascades only its new rows, the skeleton fades in, a VT swap plays nothing`.
- [ ] Run `s2-T10-js`. Expected: `Cannot find module`/file missing, then five failures.
- [ ] **GREEN:** `s2-T10-js` → `ℹ fail 0`, `motion-calls: OK`. Report the line count.

### Task s2-T11: FLIP for rows and chips that leave

**Size** M · agent: worker · blocked_by: s2-T10 · verifierRequired: true

**Files:** `backend/app/static/js/ui/motion-presets.js` · `tests/js/motion-flip.test.mjs`

**Checks** `[{"id":"s2-T11-js","name":"FLIP tests","cmd":"node --check backend/app/static/js/ui/motion-presets.js && TMPDIR=/var/tmp node --test tests/js/motion-flip.test.mjs tests/js/motion-enter.test.mjs && node scripts/check-motion-calls.mjs","timeoutSec":300}]`

**Interfaces.**
- Consumes: s2-T10's bookkeeping (`isPoll`, `replacingHas`, `onSettled`, the observer).
- Produces (design §6.4.2 point 3, §6.10):
  - Preset `flip`: keys `['translate']`, budget `--t-fast-max`, frequent; build `(t, {dx = 0, dy = 0})` → `translate: [dx + 'px ' + dy + 'px', 'rest']`, `--rf-ease-out`.
  - FLIP containers: `#article-list` (registry) and `[data-motion-flip]`.
  - Snapshots, capture on `document`: synchronous causes (trusted `click`, `keydown`, `pointerup`; `savedArticleRemoved`, `rf:markedall`) record rects of the visible children of the nearest FLIP container in the affected area (target's container; the row of `[data-rf-delete]`; the event's article row), at most 40, rects only; dropped on the next frame. Server causes (`htmx:beforeSwap`, `htmx:oobBeforeSwap` of non-poll requests) live until that request's `htmx:afterSettle`.
  - Confirmation: the observer sees a child of the container removed or hidden (`hidden` attribute, `hidden` class token); in that same observer callback (before paint) new rects are read and each moved sibling plays `flip` with `{dx: old.left − new.left, dy: old.top − new.top}`, at most 10. No FLIP when: the id is reconnected or in `replacing`; the whole container is the swap target; the request is a poll; `articleArchiveChanged` (no snapshot at all).
  - Saved removal: when `savedArticleRemoved` empties the open panel (`app.js:722-724`), the new empty-state `div` in `#article-detail` plays `fade-up`.
- [ ] **RED**, five cases in `tests/js/motion-flip.test.mjs` (stub rects that shift when a child goes):
  1. `motion flip: a synchronous removal after a click moves only shifted siblings, at most 10` (the inline-article close and the story collapse shapes).
  2. `motion flip: a snapshot without a removal in the same task is dropped, and a later removal plays nothing`.
  3. `motion flip: an OOB delete answering a user request flips, one answering a poll does not, a same-id OOB replacement does not` (§9 item 5 FLIP parts).
  4. `motion flip: swapping the whole container and articleArchiveChanged take no snapshot`.
  5. `motion flip: savedArticleRemoved removes the row, the siblings flip and the empty state fades up`.
- [ ] Run `s2-T11-js`. Expected: five failures.
- [ ] **GREEN:** `s2-T11-js` → `ℹ fail 0`.

### Task s2-T12: Star with particles, read, archive (one owner)

**Size** M · agent: worker · blocked_by: s2-T11 · verifierRequired: true

**Files:** `backend/app/static/js/ui/motion-presets.js` · `tests/js/motion-state.test.mjs`

**Checks** `[{"id":"s2-T12-js","name":"state and particle tests","cmd":"node --check backend/app/static/js/ui/motion-presets.js && TMPDIR=/var/tmp node --test tests/js/motion-state.test.mjs tests/js/motion-flip.test.mjs tests/js/motion-enter.test.mjs && node scripts/check-motion-calls.mjs","timeoutSec":300}]`

**Interfaces.**
- Consumes: the events `articleStarChanged` (`app.js:2732, 2742`; server/offline repeats), `articleReadChanged`, `articleArchiveChanged`; star hooks `[data-star-btn], [data-bottom-star], [data-header-star]` (`app.js:2702`); `#rf-motion-layer` CSS (s2-T8).
- Produces (design §6.4.2 layer, §6.4.4):
  - Presets: `star-on` keys `['scale', 'opacity', 'translate']`, budget `--t-med-max`: button `scale: [1, 1.2, 'rest']` with `springEase('pop')`, plus, when `opts.particles` is a list of spans, each span `opacity: [1, 'rest']`, `translate: ['0px 0px', 'rest']` over `--t-med` with `--rf-ease-out`. `star-off`: `scale: [1, 0.85, 'rest']`, `--t-fast`, frequent. `revert`: `translate: ['3px 0px', '-3px 0px', '3px 0px', '-3px 0px', '3px 0px', '-3px 0px', 'rest']`, `--t-fast-max`, frequent. `read-dot`: on `.rf-unread-dot`, to unread `scale: [0.4, 'rest'], opacity: [0, 'rest']`, to read `scale: [1.6, 'rest']`, `--t-fast`, frequent.
  - One owner: capture listeners on `document` per event; a `Map` per state (article id → last shown value). Star: if unknown, the old value is read from the DOM like `_starIsStarred` (`app.js:2718-2723`: svg `fill`, else the `★` glyph); on a real change the play is queued in a microtask (after `app.js` redraws). `htmx:responseError`/`htmx:sendError` on a star element → `revert` on it and the map rolls back. Targets: every star button of the article (the `app.js:2706-2716` lookup).
  - Particles: `#rf-motion-layer` is created on first need, appended to `body`, with `aria-hidden="true"` and `inert`; 6 `<span>` (no attributes but inline `left`/`top` at the star's centre and a resting `translate` at radius 16 px, angles k × 60°); only when `document.elementFromPoint(centre)` is the star or inside it; at most 2 bursts at once (a third gets the pop without particles); spans removed on `finished` and by a timer at `--t-med-max` + 100 ms. Without a need the layer is never created.
  - Read: `read-dot` on the row's `.rf-unread-dot` on a real change. Row opacity stays CSS (§6.8 rule 3).
  - Archive: `pop` on the row's `[data-archived-indicator]` when it becomes visible, and on `[data-bottom-archive]` / `[data-header-archive]` of that article; no snapshot, no FLIP.
- [ ] **RED**, five cases in `tests/js/motion-state.test.mjs`:
  1. `motion state: click, server confirmation and a repeat of the same star give one star-on; an OOB redraw of the header star adds none` (§9 item 6).
  2. `motion state: a failed star request plays revert and the next real change animates again`.
  3. `motion state: particles live in an inert hidden layer without ids or data attributes and are gone after finishing; a covered star gets the pop only` (§9 item 8, second half).
  4. `motion state: read changes play read-dot once per real change and never touch the row`.
  5. `motion state: archive pops the indicator and the buttons and takes no FLIP snapshot`.
- [ ] Run `s2-T12-js`. Expected: five failures.
- [ ] **GREEN:** `s2-T12-js` → `ℹ fail 0`.

### Task s2-T13: Counters, the mark-all wave, AI blocks and busy-in

**Size** M · agent: worker · blocked_by: s2-T12 · verifierRequired: true

**Files:** `backend/app/static/js/ui/motion-presets.js` · `tests/js/motion-counters.test.mjs`

**Checks** `[{"id":"s2-T13-js","name":"counter, wave and AI tests","cmd":"node --check backend/app/static/js/ui/motion-presets.js && TMPDIR=/var/tmp node --test tests/js/motion-counters.test.mjs tests/js/motion-state.test.mjs tests/js/motion-enter.test.mjs && node scripts/check-motion-calls.mjs","timeoutSec":300}]`

**Interfaces.**
- Consumes: s2-T10 bookkeeping; `rf:markedall` (`read.js:108`, offline `router.js:450`); `summaryStarted` (`app.js:2692`); AI ids `ai-summary-{id}`, `ai-context-{id}` (`ai_blocks.html`).
- Produces (design §6.4.1 point 8, §6.4.4, §6.4.6):
  - `count-pop`: keys `['scale']`, budget `--t-fast-max`, frequent; `scale: [1, opts.big ? 1.25 : 1.15, 'rest']`, `springEase('press')`. Targets: `#sidebar .mark-read-badge` (keyed by the nearest ancestor id), `[data-saved-count]`, the badge inside `#label-badge-*`, `#mobile-title-count`, `#article-list [data-view-unread-count]`, `[data-motion-count]`. Old values: a `characterData`/`childList` observer on the targets (`WeakMap` by element, id map for replaced ones) and id snapshots on `htmx:beforeSwap`/`oobBeforeSwap` compared on `htmx:afterSettle`; one memory, so one change gives one pop; `big` when `|Δ| > 1`; at most 8 pops at once. Never writes text.
  - `mark-all-wave`: keys `['scale', 'opacity']`, budget 300; on `rf:markedall` with `count > 0`, `read-dot`-shaped steps on the `.rf-unread-dot` of visible unread rows top to bottom, delay `i × 15` ms, at most 12. It pops no counter (the counter path does).
  - `ai-ready`: when the snapshot of `ai-summary-*`/`ai-context-*` at `beforeSwap` was a poll stub (`[hx-trigger*="every"]` or `.ai-loading-indicator`) and the element with that id after `afterSettle` is not, play `fade-up` on it.
  - `busy-in`: keys `['opacity']`, budget 275 (150 + `--t-fast`); `opacity: [0, 'rest']`, `delay: 150`, `duration: --t-fast`. On `summaryStarted {id}`, the spinner that replaces `#ai-summary-{id}` plays it after its `afterSettle` (it is a same-id replacement, so no entrance).
- [ ] **RED**, five cases in `tests/js/motion-counters.test.mjs`:
  1. `motion counters: the text is final at once and one change seen by the observer and by afterSettle pops once` (§9 item 7; no new nodes).
  2. `motion counters: a jump of more than one peaks higher, at most 8 pop at once, a poll sidebar swap pops only changed numbers`.
  3. `motion wave: mark-all ripples over at most 12 visible unread dots, 15 ms apart, within 300 ms, without popping counters itself`.
  4. `motion ai: a poll stub replaced by the finished block fades it up; a stub replaced by a stub does not` (§9 item 5 AI part).
  5. `motion busy: summaryStarted makes the swapped-in spinner fade in after 150 ms`.
- [ ] Run `s2-T13-js`. Expected: five failures.
- [ ] **GREEN:** `s2-T13-js` → `ℹ fail 0`.

### Task s2-T14: Article entrances and the j/k cursor flash

**Size** M · agent: worker · blocked_by: s2-T13 · verifierRequired: true

**Files:** `backend/app/static/js/ui/motion-presets.js` · `tests/js/motion-article.test.mjs`

**Checks** `[{"id":"s2-T14-js","name":"article entrance tests","cmd":"node --check backend/app/static/js/ui/motion-presets.js && TMPDIR=/var/tmp node --test tests/js/motion-article.test.mjs tests/js/motion-enter.test.mjs && node scripts/check-motion-calls.mjs","timeoutSec":300}]`

**Interfaces.**
- Consumes: `_layer.vtSwap`; s2-T10 bookkeeping; `flash` (s2-T2).
- Produces (design §6.4.1 "Цель появления в статье", §6.4.4 j/k, §6.6 list):
  - A swap into `#article-detail` without a transition (j/k, a vetoed one, phone "Next", the answer that lands in a raised story overlay, no API): `fade-up-short` on the new `<article>` in it when the panel is visible (`checkVisibility()` and in view); nothing when `_layer.vtSwap` was true or the panel is hidden.
  - Inline article: after `htmx:afterSettle` on `#inline-article-detail-content`, `fade-up` on its `<article>`.
  - j/k: an untrusted `click` whose `target` is the `.article-row` itself (from `_kbOpenRow`, `app.js:2240-2245`), capture, plays `flash` on that row. Untrusted clicks on a control inside the row (the swipe commit's `star.click()`, `read.js:265-266`) do not.
  - Never on the wrapper (the chat modal `fixed inset-0` sits beside `<article>`).
- [ ] **RED**, four cases in `tests/js/motion-article.test.mjs`:
  1. `motion article: a swap without a transition fades the new article in, never its wrapper`.
  2. `motion article: a transitioned swap or a hidden panel plays nothing`.
  3. `motion article: the inline article fades up after settle`.
  4. `motion article: a keyboard-opened row flashes; a trusted click on it and an untrusted click on its star do not`.
- [ ] Run `s2-T14-js`. Expected: four failures.
- [ ] **GREEN:** `s2-T14-js` → `ℹ fail 0`.

### Task s2-T15: Swipe presets

**Size** S · agent: worker · blocked_by: s2-T14 · verifierRequired: false

**Files:** `backend/app/static/js/ui/motion-presets.js` · `tests/js/motion-swipe.test.mjs`

**Checks** `[{"id":"s2-T15-js","name":"swipe preset tests","cmd":"node --check backend/app/static/js/ui/motion-presets.js && TMPDIR=/var/tmp node --test tests/js/motion-swipe.test.mjs tests/js/ui-read.test.mjs && node scripts/check-motion-calls.mjs","timeoutSec":300}]`

**Interfaces.**
- Consumes: `rf:swipearmed` and the `play('swipe-snap', row, {from})` call (s2-T6).
- Produces (design §6.4.5):
  - `swipe-snap`: keys `['translate']`, budget `--t-fast-max`, frequent; `translate: [from + 'px 0px', 'rest']`, `springEase('snap')`; `from` 0 or absent → no step (`null`). Inline `transform` untouched.
  - A capture `pointerdown` on `document` stops (`handle.stop()`) a live `swipe-snap` of the row under the pointer before `read.js` sees it.
  - `swipe-commit`: keys `['scale']`, budget `--t-fast`, frequent; on `rf:swipearmed` from a row, `scale: [1, 1.25, 'rest']` on its `[data-star-btn]` (`dir: 'right'`) or `.rf-unread-dot` (`'left'`).
- [ ] **RED**, three cases in `tests/js/motion-swipe.test.mjs`:
  1. `motion swipe: snap animates translate from the drag distance to rest with the snap spring and leaves transform alone`.
  2. `motion swipe: a new pointerdown on the row stops the running snap first`.
  3. `motion swipe: the armed event pulses the action icon of its row`.
- [ ] Run `s2-T15-js`. Expected: three failures.
- [ ] **GREEN:** `s2-T15-js` → `ℹ fail 0`.

### Task s2-T16: Regeneration: CSS, DOM contract, contract goldens

**Size** S · agent: worker · blocked_by: s2-T2, s2-T3, s2-T4, s2-T5, s2-T6, s2-T7, s2-T8, s2-T9, s2-T15 · verifierRequired: true

**Files:** `backend/app/static/css/tailwind.css` · `docs/ui-dom-contract.md` · `backend/tests/fixtures/dom_contract`

**Checks** `[{"id":"s2-T16-css","name":"committed CSS equals a fresh build","cmd":"mkdir -p /var/tmp/rf-s2-t16css && node scripts/build-css.mjs -i input.css -o /var/tmp/rf-s2-t16css/tailwind.css && cmp backend/app/static/css/tailwind.css /var/tmp/rf-s2-t16css/tailwind.css","timeoutSec":300},{"id":"s2-T16-sources","name":"check:sources","cmd":"npm run check:sources","timeoutSec":300},{"id":"s2-T16-py","name":"contract pages, drift, version, gallery","cmd":"cd backend && SECRET_KEY=ci-test-secret-key-0123456789abcdef ENCRYPTION_KEY=ci0123456789abcdef0123456789abcd DATABASE_URL=postgresql+asyncpg://readfine:readfine@127.0.0.1:4253/rf_motion_nodb .venv/bin/pytest -q -p no:cacheprovider tests/test_dom_contract_pages.py tests/test_offline_drift.py tests/test_offline_template_version.py tests/test_partials_online_unchanged.py tests/test_dev_ui.py","timeoutSec":600},{"id":"s2-T16-js","name":"npm test","cmd":"TMPDIR=/var/tmp PYTHON=backend/.venv/bin/python npm test","timeoutSec":900}]`

**Interfaces.**
- Consumes: s2-T2…T15 as applied.
- Produces: `tailwind.css` from `npm run build` (vendor and fonts unchanged: `git status --porcelain -- backend/app/static/js/vendor backend/app/static/fonts` empty); the contract from `node scripts/check-dom-contract.mjs --write` (expected additions: `rf-motion-layer`, `data-motion-transition`, `data-motion-flip`, `data-motion-count`, `data-motion-skip`, `rf-flash`, `rf-unread-dot` and `mark-read-badge` consumers, the star/archive hooks gaining `motion-presets.js` as consumer; a removal is checked against the task reports); goldens with `RF_UPDATE_GOLDENS=1` on the `s2-T16-py` line only if `test_dom_contract_pages.py` asks (the new script tag).
- [ ] **RED:** `s2-T16-css`, `s2-T16-sources`, `s2-T16-py`. Expected: `cmp` differs; `dom-contract: FAIL` with missing items; golden mismatch on the script tag.
- [ ] **GREEN:** build, `--write`, goldens, all four checks → `cmp` silent; five `OK`; `passed`; `ℹ fail 0`.

### Task s2-T17: E2E support: a motion seed user and shared motion helpers

**Size** S · agent: worker · blocked_by: s2-T16, s2-T1 · verifierRequired: true

**Files:** `tests/e2e/fixtures/seed.py` · `tests/e2e/motion-helpers.mjs` (new) · `tests/e2e/motion.spec.mjs` (imports only)

**Checks** `[{"id":"s2-T17-e2e","name":"seed and motion spec still pass","cmd":"export PATH=\"$HOME/.local/bin:$PATH\" && sh scripts/motion-e2e-db.sh && TMPDIR=/var/tmp E2E_DATABASE_URL=postgresql+asyncpg://readfine:readfine@127.0.0.1:4253/readfine_e2e npx playwright test tests/e2e/motion.spec.mjs tests/e2e/read.spec.mjs tests/e2e/shell.spec.mjs --project=chrome","timeoutSec":2400,"heavy":true}]`

**Interfaces.**
- Consumes: `seed.py` `make_user`/`make_feed`/`make_article`/`state` (`:119-168`), its `reset()` scope (`*@e2e.example`).
- Produces:
  - In `seed()`, additively (alice, bob and carol untouched, so no other spec changes): user `motion` (`motion@e2e.example`, same password) with one feed of 200 articles without images (ages 1…200 h), articles 2, 5 and 9 read, two saved (whatever field the Saved view reads; the worker finds it in `UserArticleState`), and, if the schema clusters stories (the worker checks the model), one story of two articles; otherwise `story: null` in the output and s2-T19 skips the story cases with that reason. The `--out` JSON gains `motion: {email, articles: {first, second, saved: [...], read: [...]}, story}`.
  - `tests/e2e/motion-helpers.mjs`: `idle`, `clearTrace`, `traceNames`, `inlineState`, `leftovers`, `rowSpot`, `center`, and the trace and press init script, moved out of `motion.spec.mjs` (it imports them; its behaviour is unchanged).
- [ ] No new tests: run `s2-T17-e2e` before and after the move. Expected: same pass count; `motion` in the seed output.

### Task s2-T18: Browser acceptance: inventory, input, no traces, visual harness

**Size** L · agent: worker · blocked_by: s2-T17 · verifierRequired: true

**Files:** `tests/e2e/motion.spec.mjs` · `tests/e2e/read.spec.mjs` · `tests/visual/key-screens.spec.mjs`

**Checks** `[{"id":"s2-T18-chrome","name":"full Chrome suite","cmd":"export PATH=\"$HOME/.local/bin:$PATH\" && sh scripts/motion-e2e-db.sh && TMPDIR=/var/tmp E2E_DATABASE_URL=postgresql+asyncpg://readfine:readfine@127.0.0.1:4253/readfine_e2e npx playwright test --project=chrome","timeoutSec":3600,"heavy":true},{"id":"s2-T18-sources","name":"no new DOM-contract item","cmd":"npm run check:sources","timeoutSec":300}]`

**Repair rule:** only these three files; a defect elsewhere returns to its owner task, then that task and s2-T16 are reconfirmed.

**Interfaces.**
- Consumes: the assembled s2 tree; `tests/e2e/motion-helpers.mjs` and the `motion` seed user (s2-T17: 200 rows, read and unread, saved); alice's queued AI summary never finishes, so `ai-ready` and `busy-in` stay at unit level (s2-T13).
- Produces:
  - `key-screens.spec.mjs` `capture()`/`boxes()`: after `RFMotion.idle()`, assert `#rf-motion-layer` is absent or empty.
  - `read.spec.mjs`: the reduced test (`:443-466`) also stars a row, marks one read and switches a view, and asserts an empty `trace` and `activeCount() === 0` after each.
- [ ] **RED**, five new cases in `motion.spec.mjs`:
  1. `motion e2e: each stage-2 action answers with its preset` (table, design e2e 1, Chrome): view switch → `list-enter` on `#article-list`; load more → `list-enter` on new rows ≤ 10; star → `star-on` on the row star (plus 6 spans that vanish); unstar → `star-off`; read toggle → `read-dot`; archive → `pop` on indicator; mark all → `mark-all-wave` and `count-pop`; Saved removal → `flip` and `fade-up`; j/k → `fade-up-short` on `<article>` and `flash` on the row; swipe (CDP touch) → `swipe-snap`, past the threshold `swipe-commit`.
  2. `motion e2e: input is never blocked` (design e2e 2): a click on row 2 during `list-enter` opens row 2; a star during the cascade sticks; the Saved removal removes the row at once (no wait for FLIP).
  3. `motion e2e: lists and FLIP leave no trace` (design e2e 5): read row (`opacity-75`) after `list-enter` and after FLIP: equal inline values, no `opacity` `transitionrun`; native `cancel()` of all `document.getAnimations()` mid-cascade: no inline trace; `activeCount() === 0`.
  4. `motion e2e: a swipe interrupted during its snap leaves no translate` (CDP touch; `transform` belongs to `read.js`).
  5. `motion e2e: a long list cascades at most 10 rows without long tasks from the layer` (design e2e 7, Chrome, `motion` user's 200 rows: at most 10 rows carry a running `translate` animation, the trace has one `list-enter`; soft: `PerformanceObserver('longtask')` entries > 50 ms during the switch reported as annotation, failing only when attributed to `motion-presets.js`/`motion.js`).
- [ ] Run `s2-T18-chrome`. Expected: new cases fail or pass with evidence; existing tests pass.
- [ ] **GREEN:** `s2-T18-chrome`, `s2-T18-sources`, then the branch check `visual-layout` (this task owns the harness). `e2e-touched-webkit` runs at the segment end, because it includes s2-T19's spec. Expected: `passed`; five `OK`; `layout: A n/n strict`, `B n/n structural`.

### Task s2-T19: Browser acceptance: View Transitions, phone, offline, WebKit

**Size** L · agent: worker · blocked_by: s2-T17 · verifierRequired: true

**Files:** `tests/e2e/motion-vt.spec.mjs` (new) · `tests/e2e/offline.spec.mjs`

**Checks** `[{"id":"s2-T19-e2e","name":"VT and offline specs, Chrome and WebKit","cmd":"export PATH=\"$HOME/.local/bin:$PATH\" && sh scripts/motion-e2e-db.sh && export TMPDIR=/var/tmp E2E_DATABASE_URL=postgresql+asyncpg://readfine:readfine@127.0.0.1:4253/readfine_e2e && npx playwright test tests/e2e/motion-vt.spec.mjs tests/e2e/offline.spec.mjs --project=chrome && npx playwright test tests/e2e/motion-vt.spec.mjs --project=webkit","timeoutSec":3600,"heavy":true}]`

**Repair rule:** only these two files; as s2-T18.

**Interfaces.**
- Consumes: `tests/e2e/motion-helpers.mjs` and the `motion` seed user (s2-T17; story cases skip with a reason when `story` is `null`). An init script, added before `motion.js`, counts `document.startViewTransition` calls (the layer wraps it), sets `data-rf-motion-trace`, and records `::view-transition*` animations (`effect.pseudoElement`, duration).
- Produces, five cases:
  1. `motion vt: opening an article in three columns runs one transition within 165 ms and clears data-rf-vt` (Chrome: every `::view-transition-*` animation ≤ 165 ms; only `root` and `rf-detail` groups; wrapper-to-`finished` ≤ 250 ms soft (annotation, fails only > 400); `html[data-rf-vt]` absent after; j/k makes 0 calls; two fast clicks never have two live transitions).
  2. `motion vt: one transition per action on the phone` (390 × 844, fullscreen mode): open article = 1 (and no `transition:true` swap); Back button = 1 though `popstate` follows; `page.goBack()` = 1; Escape over the story overlay = 1; story overlay in 2 columns = 1 plus `fade-up-short` in `trace` after the answer.
  3. `motion vt: the cross-document transition still works and the shell stays under an open modal` (Chrome: Reader → Settings records `::view-transition-old/new(root)` ≤ 165 ms; navigating from the open palette records no `rf-sidebar`/`rf-tab-bar` group).
  4. `motion vt: without the API the article opens with fade-up-short and no override` (WebKit branch or `startViewTransition` deleted by init script in Chrome: no `data-rf-vt`, `trace` has `fade-up-short` on `#article-detail article`; phone classes change synchronously).
  5. `offline: a list from the worker cascades` in `offline.spec.mjs` (design e2e 6: `list-enter` in `trace`, CSP clean via `collectCsp`, the shell opens offline with `motion-presets.js` cached).
- [ ] Run `s2-T19-e2e`. Expected: new cases fail or pass with evidence; existing offline cases pass.
- [ ] **GREEN:** `s2-T19-e2e` → `passed` (WebKit: the cases that need Chromium-only APIs are skipped with a reason).

### Task s2-T20: As-built documentation

**Size** S · agent: worker · blocked_by: s2-T18, s2-T19 · verifierRequired: false

**Files:** `CLAUDE.md` · `CHANGELOG.md` · `backend/app/content/features.yml` · `FEATURES.md`

**Checks** `[{"id":"s2-T20-docs","name":"docs carry the s2 contracts","cmd":"grep -q 'motion-presets.js' CLAUDE.md && grep -q '_shellTransition' CLAUDE.md && grep -q 'data-rf-vt' CLAUDE.md && grep -q 'rf-motion-layer' CLAUDE.md && grep -q 'registerProperty' CLAUDE.md && grep -q 'while it is being swiped' CLAUDE.md && ! grep -q 'Browser tests await' CLAUDE.md && grep -q 'removed rows let their neighbours slide up' CHANGELOG.md && backend/.venv/bin/python scripts/gen_features.py && ! git diff --quiet -- FEATURES.md && git diff --check -- CLAUDE.md CHANGELOG.md FEATURES.md backend/app/content/features.yml","timeoutSec":120}]`

**Interfaces.**
- Consumes: the as-built s2-T1…T19.
- Produces:
  - `CLAUDE.md` motion block (`:272-312`), kept short:
    - fix the two s1 claims: "the e2e motion spec and the visual harness await `RFMotion.idle()`" instead of "Browser tests await…"; presses skip "a row while it is being swiped (`data-rf-swipe`)";
    - WR-2: "anime registers `--translate*`, `--scale*`, `--rotate*`, `--skew*`, `--perspective` with `CSS.registerProperty` (`inherits: false`) on first use; do not name custom properties so";
    - s2: the two files and `_layer`; `data-motion-transition`, `data-motion-flip`, `data-motion-count`, `data-motion-skip`; `html[data-rf-vt]` (set only by the wrapper); `_shellTransition` and its keys; `#rf-motion-layer` (particles only); `rf:swipearmed`; counters never write text; the guard's alias rule.
  - `CHANGELOG.md` Unreleased: `- **Motion:** lists cascade in, removed rows let their neighbours slide up, the star, read, archive and counters answer with a short spring (the star with sparks), and the article opens with a short transition (at most 165 ms); the swipe snaps back with a spring.`
  - `features.yml` + regenerated `FEATURES.md`: extend the motion entry by one sentence.
- [ ] Write; `s2-T20-docs` → exit 0. Hand over the spec material.

## Waves

**1** s2-T1 M, s2-T2 M, s2-T5 M, s2-T6 S, s2-T8 M (no shared files) · **2** s2-T3 M, s2-T7 M · **3** s2-T4 M, s2-T10 L · **4** s2-T9 S, s2-T11 M · **5** s2-T12 M · **6** s2-T13 M · **7** s2-T14 M · **8** s2-T15 S · **9** s2-T16 S · **10** s2-T17 S · **11** s2-T18 L, s2-T19 L (separate files; their heavy checks run one at a time) · **12** s2-T20 S.

Parallel pairs and why they share nothing: `motion.js` (T2 → T3 → T4) runs beside `motion-presets.js` (T10 → T15); T5 owns `app.js`, T6 `read.js`, T8 `motion.css`, T1 its e2e files; T7 owns the guard (after T6, because it drops the `read.js` allowance); T9 owns the templates (after T10 because `static_url` needs the file). Work norm about 60+60+60+60+60+30+60+60+30+120+60+60+60+60+30+20+30+120+90+20 ≈ 1150 min (the draft's 380 min did not include the stage-1 leftovers, the e2e support or the split of the two oversized tasks); critical path T6 → T7 → T10 → T11 → T12 → T13 → T14 → T15 → T16 → T17 → T18 → T20 ≈ 720 min. The `motion-presets.js` chain is real: one file, design §6.1 allows only two.

### Segment branch checks

As approved for s1 (`branchChecks`), with the s2 database name and the s1 merge as visual base:

- `pytest-full` (heavy): `export PATH="$HOME/.local/bin:$PATH" && sh scripts/motion-e2e-db.sh && docker exec rf-int-pg-motion dropdb --if-exists --force -U readfine rf_motion_s2_branch && docker exec rf-int-pg-motion createdb -U readfine rf_motion_s2_branch && cd backend && export SECRET_KEY=ci-test-secret-key-0123456789abcdef ENCRYPTION_KEY=ci0123456789abcdef0123456789abcd DATABASE_URL=postgresql+asyncpg://readfine:readfine@127.0.0.1:4253/rf_motion_s2_branch && .venv/bin/alembic -q upgrade head && .venv/bin/pytest -q -p no:cacheprovider`
- `npm-test`: `TMPDIR=/var/tmp PYTHON=backend/.venv/bin/python npm test`
- `check-generated`: `npm run check:generated`
- `check-sources`: `npm run check:sources`
- `e2e-chrome` (heavy): `export PATH="$HOME/.local/bin:$PATH" && sh scripts/motion-e2e-db.sh && TMPDIR=/var/tmp E2E_DATABASE_URL=postgresql+asyncpg://readfine:readfine@127.0.0.1:4253/readfine_e2e npx playwright test --project=chrome`
- `e2e-touched-webkit` (heavy): the same prefix, `npx playwright test tests/e2e/motion.spec.mjs tests/e2e/motion-vt.spec.mjs tests/e2e/read.spec.mjs --project=webkit`
- `visual-layout` (heavy): the same prefix, `RF_VISUAL_BASE=54a0d51 RF_VISUAL_MODE=layout npm run test:visual`

One heavy check at a time; afterwards `docker rm -f rf-int-pg-motion`. Expected: `passed` everywhere; `layout: A n/n strict`, `B n/n structural`; `motion-calls: OK`; `OFFLINE_TEMPLATE_VERSION` 7 and `git diff --quiet 54a0d51 -- backend/app/templates/app/partials backend/app/templates/ui backend/app/static/js/offline/templates.js backend/app/services/sync/__init__.py`.

## Stage-1 leftovers: where each goes

| Item (source) | Task | Note |
|---|---|---|
| e2e case 3 125 ms bound flaky under load (handoff 5, F1) | s2-T1 | exit held, control keeps it failing; WebKit dialog half = accepted limit |
| Label swatch press snap (handoff 1, WR-1) | s2-T2 | press from the resting scale |
| anime registers custom properties globally (handoff 2, WR-2) | s2-T20 | one CLAUDE.md line; no code depends on those names |
| CLAUDE.md wrong claims (handoff 3, s1-T7 F1/F2) | s2-T20 | |
| Stale `list-enter` comment (handoff 4, s1-T7 F6) | s2-T2 | |
| `revert()` undoes inline writes (handoff 6, WR-3) | none in s2 → s4 | audit: no s2 target written inline (Reconciliation 11); s4 animates settings checkboxes |
| Row press assert lacks `< 1` (F2) | s2-T1 | |
| `motion-e2e-db.sh` hides errors (F3) | s2-T1 | |
| Shell view-transition names: under `html[data-rf-vt]` (§6.6.2) and over open overlays (s1-T2-v4) | s2-T8, checked in s2-T19 case 3 | |
| `list-enter` rows beyond 10 (s1-T1-v7) | s2-T2 | hold until the last starts |
| Press skip for `#rf-motion-layer` (s1-T1-v3) | s2-T2 | |
| Reduced motion on `.sidebar + *` margin and `summary::after` (s1-T2-v4) | s2-T8 | |
| `read.js` alias `motion.animate` not bounded (spec "Known limit") | s2-T6, s2-T7 | literal `window.RFMotion.play('swipe-snap', …)`; alias rule |
| `window._shellTransition(` not counted (s1-T3-v1) | s2-T7 | |
| Others from s1 left open (`?.` in a ternary key false positive, prose `anime.js` false positive, `<!--` in script strings, regex after keyword) | not s2 | the guard hits none in the tree; record in backlog |

## Coverage

Design §7, stage-2 rows → task (unit / browser): view switch `list-enter` T10 / T18-1; first list after load T10 / T18-1; skeleton T10 / —; load more T10 / T18-1; article open in 3 columns T4, T8, T9 / T19-1; j/k T14, T2 (flash) / T18-1, T19-1; inline article T14 / —; inline close FLIP T11 / —; phone full screen, story, deep link T3, T5, T8 / T19-2; article change inside an open full screen T14 / T19-2; star and particles T12 / T18-1; star revert T12 / —; read T12 / T18-1; archive T12 / T18-1; mark all T13 / T18-1; Saved removal T11 / T18-1, T18-2; story collapse T11 / —; saved-added flash unchanged / —; swipe snap T6, T15 / T18-1, T18-4; swipe commit T6, T15 / T18-1; counters T13 / T18-1; AI blocks T13 / —; OOB update T10, T11, T13 / —; generating indicator T13 / —; reading progress: none.

Design §9 → task: node 1 T3; 2 T3, T4, T10 (reduced paths); 3 s1 (unchanged); 4 T2; 5 T10, T11, T13; 6 T12; 7 T13; 8 T11, T12; 9 T2 (layer skip; rest s1); 10 s1 plus T10–T15 keys via `definePreset`; 11 T4; 12 T3, T5; 13 T3; 14 T8; 15 T6; 16 s3; 17 T7. e2e 1 T18; 2 T18; 3 T19; 4 T18 (`read.spec`); 5 T18, s1; 6 T19; 7 T18; 8 T19. Visual T18.

## Spec material for the spec-keeper

Outside the worktree; written after s2-T20.

- `spec-motion.md`: the two files and `_layer`; the s2 presets table (`flash` css, `flip`, `star-on`, `star-off`, `revert`, `read-dot`, `mark-all-wave`, `count-pop`, `busy-in`, `swipe-snap`, `swipe-commit`, list-enter hold); the wrapper and `html[data-rf-vt]`; `_shellTransition`; the guard's new rules; `rf:swipearmed`.
- `backlog.md` "Motion stage 1 inputs": close items 1, 3, 4, 5; item 2 → closed by the CLAUDE.md note; item 6 → move to "Motion stage 4 inputs" (settings checkboxes). Close backlog-resolved item 18 (T17-R2/R3). Add the remaining s1-T3 guard limits.
- `handoff-motion.md`, `TRACKS.md`: s2 done, next s3.

## Carry-over

- s3: `panel-in`, native drawer close, menus, toasts, the phone sidebar (`transform`/`visibility` exception), `<details>`, tabs, pending delete (FLIP containers via `data-motion-flip`, already supported).
- s4: `RFMotion.animate`/`stagger` and the legacy fence removed; `feeds-settings.js` → `play('flash')` (preset ready); `busy-in` on `htmx-indicator` (m10) reuses the s2 preset; WR-3 for checkbox entrances.

## Decided questions

The owner pre-approved the plans, merges and deploys for s1–s4 on 2026-11-28; open points below are planner decisions for the orchestrator to confirm.

- **Q1 (Reconciliation 8):** `rf:swipearmed` from `read.js` replaces the "`data-rf-swipe` change" trigger; `swipe-commit` is a scale pulse on the action icon, without the edge opacity pulse.
- **Q2 (Reconciliation 6):** rows in view past the cap are held invisible until the last animated row starts, with a 1 ms opacity step each.
- **Q3 (Reconciliation 9):** a second file `motion-presets.js` and a frozen, non-enumerable bridge `RFMotion._layer {REST, vtSwap, claim}`.
- **Q4 (Reconciliation 7):** the press starts from the element's resting scale; `play` stops own instances before `build`.
- **Q5:** `#rf-motion-layer` at z-index 45 (design §12 leaves it to the builder).
- **Q6 (not in the design):** `html:has(:modal) :is(#sidebar, #tab-bar) { view-transition-name: none }` under no-preference, so a cross-document navigation from an open palette or dialog does not paint the shell over it (s1 finding `s1-T2-v4-vt-named-over-overlays`). It only removes names; checked in s2-T19 case 3.

## Verified for this plan, and limits

At `54a0d51` (branch `feat/motion-s2`): design hash `8313dc206422…` unchanged; `motion.js` 765 lines, presets at `:291-324`, `pressTarget` `:412-424`, `afterSwap` listener `:757-764`; `read.js` `snapBack` `:249-262`, `data-rf-swipe` set at `:292`; `app.js` sites at `:1048-1055`, `:1396`, `:1406-1414`, `:3505`, `:3520`, `:3774` (the design's lines still hold); `main.html:321` `#article-detail`; `base.html:576` `motion.js`; `test_dev_ui.py` `UI_SCRIPTS` `:22-35`; DOM-contract goldens embed script tags; Basecoat `sidebar.css:14-15, 89-92`; `check-motion-calls.mjs` `ALLOW` `:44-53`, shell call lookbehind `:72`; `motion.spec.mjs` case 1 `:254`, case 3 `:389-455`; s1 `branchChecks` read from the run approval. Not run: any check of unwritten code, e2e, visual, full suites (no servers or databases started for this plan). The hold technique of s2-T1 and the hold step of s2-T2 are not probed in a browser yet; each task names a fallback or a browser check.
