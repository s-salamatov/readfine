// Motion s2 end to end, View Transitions (motion design 2026-11-28, §6.6; plan s2-T19):
// an article opening in three columns, the phone's full-screen states, the story overlay
// and the deep link, the cross-document transition, and a browser without the API.
// recorder() (motion-helpers) records every native startViewTransition call: the scope
// html[data-rf-vt] had, how many transitions were still unfinished, and the
// ::view-transition* animations it ran.
import { test, expect } from '@playwright/test';
import { seed, login } from './helpers.mjs';
import { requireE2eDatabaseUrl } from './db-guard.mjs';
import {
  instrument, idle, center, recorder, recorded, clearRecorded, presets, settled,
} from './motion-helpers.mjs';
requireE2eDatabaseUrl(); // Reject an unsafe DSN at collection, before seeding.

let s;
let consoleLines;
let failedRequests; // only said beside a console failure, to name its cause
test.beforeEach(async ({ page }) => {
  s = seed();
  consoleLines = [];
  failedRequests = [];
  page.on('requestfailed', (r) => failedRequests.push(`${r.method()} ${new URL(r.url()).pathname} ${r.failure()?.errorText}`));
  page.on('console', (m) => {
    if (m.type() === 'error' || /view.?transition/i.test(m.text())) consoleLines.push(`${m.type()} ${m.text()}`);
  });
  page.on('pageerror', (e) => consoleLines.push(`pageerror ${e.message}`));
  await page.addInitScript(instrument);
  await page.addInitScript(recorder);
});

// ---- helpers -------------------------------------------------------------------------

const frames = (page, n = 2) => page.evaluate((k) => new Promise((resolve) => {
  const step = (i) => (i ? requestAnimationFrame(() => step(i - 1)) : resolve());
  step(k);
}), n);

const row = (page, id) => page.locator(`#article-list .article-row[data-article-id="${id}"]`);
const nthRow = (page, n) => page.locator('#article-list > .article-row').nth(n);
const detail = (page) => page.locator('#article-detail article[data-article-id]');
const rootAttr = (page) => page.evaluate(() => document.documentElement.getAttribute('data-rf-vt'));
const has = (page, cls) => page.evaluate((c) => document.documentElement.classList.contains(c), cls);

async function rest(page) {
  await settled(page);
  await frames(page);
  await idle(page);
  await expect.poll(() => page.evaluate(() => window.__rec.vts.every((v) => v.done)), { message: 'transitions over' }).toBe(true);
}

async function reader(page, path = '/app') {
  await login(page, s.motion.email, s.password);
  // Leaving the page login landed on with a request in flight makes WebKit report it
  // as a failed one.
  await page.waitForLoadState('networkidle');
  await page.goto(path);
  await expect(page.locator('#article-list > .article-row').first()).toBeVisible();
  await rest(page);
}

// Runs act() from rest, waits for done(), settles, and returns the transitions it ran.
async function transitions(page, act, done) {
  await rest(page);
  await clearRecorded(page);
  await act();
  await done();
  // Past the 300 ms veto window, and past anything a popstate could still start.
  await page.waitForTimeout(450);
  await rest(page);
  return (await recorded(page)).vts;
}

// One transition, with this scope, capped, only these groups, and nothing left behind.
async function expectOne(page, vts, scope, what, browserName) {
  expect(vts.map((v) => v.scope), `${what}: transitions`).toEqual([scope]);
  await checkTransition(page, vts[0], what, browserName);
}

async function checkTransition(page, v, what, browserName) {
  const anims = Object.entries(v.anims);
  const groups = [...new Set(anims.map(([k]) => /\(([^)]*)\)/.exec(k)[1]))].sort();
  test.info().annotations.push({ type: what, description: JSON.stringify({ ms: Math.round(v.finishedAt - v.t), anims: v.anims }) });
  if (browserName === 'chromium') {
    expect(groups, `${what}: animated groups (${v.skipped || 'not skipped'}, ${Math.round(v.finishedAt - v.t)} ms)`).toContain('rf-detail');
  }
  for (const g of groups) expect(['root', 'rf-detail'], `${what}: group ${g}`).toContain(g);
  for (const [k, end] of anims) expect(end, `${what}: ${k}`).toBeLessThanOrEqual(165);
  // Wrapper to finished includes the browser's own snapshots: the plan bounds it for the
  // three-column open only (soft over 250 ms, failing over 400); elsewhere it is noted.
  if (v.scope === 'detail' && browserName === 'chromium') expect(v.finishedAt - v.t, `${what}: wrapper to finished`).toBeLessThanOrEqual(400);
  expect(await rootAttr(page), `${what}: data-rf-vt after`).toBeNull();
}

async function expectClean(page) {
  expect((await recorded(page)).errors, 'uncaught errors and rejections').toEqual([]);
  expect(consoleLines, `console errors and view-transition warnings; failed requests: ${failedRequests.join(', ')}`).toEqual([]);
}

// Mean RGB and the share of differing pixels of a rectangle in two PNG screenshots.
async function compare(page, a, b, rect) {
  return page.evaluate(async ({ pngs, r }) => {
    const data = await Promise.all(pngs.map(async (b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const k = bmp.width / innerWidth;
      return ctx.getImageData(Math.round(r.x * k), Math.round(r.y * k), Math.round(r.width * k), Math.round(r.height * k)).data;
    }));
    const [x, y] = data;
    const mean = [0, 0];
    let differ = 0;
    for (let i = 0; i < x.length; i += 4) {
      mean[0] += (x[i] + x[i + 1] + x[i + 2]) / 3;
      mean[1] += (y[i] + y[i + 1] + y[i + 2]) / 3;
      if (Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]) > 24) differ++;
    }
    const n = x.length / 4;
    return { mean: mean.map((v) => +(v / n).toFixed(2)), differ: +(differ / n).toFixed(4) };
  }, { pngs: [a.toString('base64'), b.toString('base64')], r: rect });
}

// ---- 1. three columns ---------------------------------------------------------------

test.describe('three columns', () => {
  // No worker: WebKit hands page.route() none of the requests of a controlled page, and
  // the plain worker answers nothing anyway.
  test.use({ viewport: { width: 1400, height: 900 }, serviceWorkers: 'block' });

  test('motion vt: opening an article in three columns runs one transition within 165 ms and clears data-rf-vt', async ({ page, browserName }) => {
    await reader(page);
    expect(await page.evaluate(() => [document.documentElement.dataset.layout, typeof document.startViewTransition])).toEqual(['3', 'function']);
    const shows = (id) => async () => { await expect(detail(page)).toHaveAttribute('data-article-id', String(id)); };
    const ids = await page.$$eval('#article-list > .article-row', (els) => els.slice(0, 8).map((e) => e.dataset.articleId));

    // A real click on a row.
    let vts = await transitions(page, () => row(page, ids[1]).click(), shows(ids[1]));
    await expectOne(page, vts, 'detail', 'row click', browserName);
    // The transition is the animation: no entrance on the article besides it.
    expect((await presets(page)).filter((p) => /^fade-up.* article/.test(p)), 'no entrance besides the transition').toEqual([]);

    // j and k open without one.
    for (const [key, id] of [['j', ids[2]], ['k', ids[1]]]) {
      vts = await transitions(page, () => page.keyboard.press(key), shows(id));
      expect(vts, `${key}: no transition`).toEqual([]);
      expect((await presets(page)).join('\n'), `${key}: fade-up-short instead`).toContain('fade-up-short article');
    }

    // Two clicks inside 300 ms: the second swaps without a transition.
    await page.evaluate(() => {
      window.__swaps = [];
      document.addEventListener('htmx:afterSwap', (e) => { if (e.detail.target.id === 'article-detail') window.__swaps.push(performance.now()); });
    });
    // Both answers are fetched at once and held: the first goes to the page after both
    // clicks, the second just after the first transition started, so neither the server's
    // speed nor a click waiting out a transition decides the case.
    const release = {};
    for (const id of [ids[4], ids[6]]) {
      const held = new Promise((resolve) => { release[id] = resolve; });
      await page.route((u) => u.pathname === `/htmx/articles/${id}`, async (route) => {
        const response = await route.fetch();
        await held;
        await route.fulfill({ response });
      });
    }
    vts = await transitions(page, async () => {
      await row(page, ids[4]).locator('[data-article-title]').click();
      await row(page, ids[6]).locator('[data-article-title]').click();
      release[ids[4]]();
      await page.waitForFunction(() => window.__rec.vts.length === 1, null, { polling: 'raf' });
      release[ids[6]]();
    }, shows(ids[6]));
    const swaps = await page.evaluate(() => window.__swaps);
    expect(swaps.length, 'two swaps').toBe(2);
    expect(swaps[1] - vts[0].t, 'the second swap came inside the 300 ms window').toBeLessThan(300);
    expect(vts.map((v) => v.scope), 'two fast clicks').toEqual(['detail']);
    expect(await rootAttr(page)).toBeNull();

    // Fast clicks as they come: never two live transitions.
    vts = await transitions(page, async () => {
      for (const id of [ids[1], ids[3], ids[5], ids[7]]) await row(page, id).click();
    }, shows(ids[7]));
    expect(vts.map((v) => v.live), 'live transitions at each start').toEqual(vts.map(() => 0));
    expect(await rootAttr(page)).toBeNull();

    // After the window, a click transitions again.
    vts = await transitions(page, () => row(page, ids[2]).click(), shows(ids[2]));
    await expectOne(page, vts, 'detail', 'a later click', browserName);
    await expectClean(page);
  });

  test('motion vt: a story member opened by mouse and by Enter in three columns runs one transition', async ({ page, browserName }) => {
    await reader(page);
    const [lead, root] = s.motion.story.articles;
    const link = page.locator(`#article-detail [data-open-story-member="${root}"]`);
    for (const how of ['mouse', 'Enter']) {
      await row(page, lead).click();
      await expect(detail(page)).toHaveAttribute('data-article-id', String(lead));
      await rest(page);
      await page.locator(`#story-block-${lead} button`).click();
      await expect(link).toBeVisible();
      const vts = await transitions(page, async () => {
        if (how === 'mouse') await link.click();
        else { await link.focus(); await page.keyboard.press('Enter'); }
      }, async () => { await expect(detail(page)).toHaveAttribute('data-article-id', String(root)); });
      await expectOne(page, vts, 'detail', `story member by ${how}`, browserName);
    }
    await expectClean(page);
  });

  test('motion vt: the root shows the new state without brightening while a detail transition is held', async ({ page, browserName }, testInfo) => {
    await reader(page);
    // Two read articles: nothing in the sidebar changes by opening them.
    const [, , target] = s.motion.articles.read.map(String);
    await row(page, s.motion.articles.second).click();
    await expect(detail(page)).toHaveCount(1);
    await rest(page);
    // Holds every ::view-transition animation half way.
    await page.evaluate(() => {
      const start = document.startViewTransition;
      document.startViewTransition = function (...args) {
        const vt = start.apply(document, args);
        vt.ready.then(() => {
          const list = document.getAnimations().filter((a) => String(a.effect?.pseudoElement || '').startsWith('::view-transition'));
          list.forEach((a) => { a.pause(); a.currentTime = 80; });
          window.__held = list.length;
          window.__release = () => list.forEach((a) => a.play());
        }, () => { window.__held = -1; });
        return vt;
      };
    });
    await row(page, target).click();
    await expect.poll(() => page.evaluate(() => window.__held ?? 0)).toBeGreaterThan(0);
    await expect(detail(page)).toHaveAttribute('data-article-id', target);
    const held = await page.screenshot({ caret: 'hide' });
    expect(await rootAttr(page), 'still in the transition').toBe('detail');
    await page.evaluate(() => window.__release());
    await rest(page);
    const after = await page.screenshot({ caret: 'hide' });
    const side = await page.locator('#sidebar').boundingBox();
    const region = { x: side.x + 4, y: side.y + 4, width: side.width - 8, height: Math.min(side.height - 8, 600) };
    const out = await compare(page, held, after, region);
    testInfo.annotations.push({ type: 'sidebar, held vs resting', description: JSON.stringify(out) });
    console.log(`root blend (${browserName}), sidebar held vs after: ${JSON.stringify(out)}`);
    // Two opaque root snapshots added together would wash the sidebar's text out.
    expect(Math.abs(out.mean[0] - out.mean[1]), JSON.stringify(out)).toBeLessThan(1);
    expect(out.differ, JSON.stringify(out)).toBeLessThan(0.005);
    await expectClean(page);
  });

  test('motion vt: a hidden tab opens an article with no transition and no entrance', async ({ page }) => {
    await reader(page);
    await page.evaluate(() => Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }));
    const id = await nthRow(page, 2).getAttribute('data-article-id');
    const vts = await transitions(page, () => nthRow(page, 2).click(),
      async () => { await expect(detail(page)).toHaveAttribute('data-article-id', id); });
    expect(vts).toEqual([]);
    expect(await presets(page)).toEqual([]);
    await expectClean(page);
  });

  test('motion vt: a closing dialog stops catching the pointer at once', async ({ page, browserName }, testInfo) => {
    await reader(page);
    await page.locator('body').press('Control+k');
    const dlg = page.locator('#rf-palette');
    await expect(dlg).toHaveJSProperty('open', true);
    await rest(page);
    const at = await center(dlg.locator(':scope > *').first());
    // Every frame of the exit: what a pointer would hit where the panel is.
    const seen = await dlg.evaluate(async (el, p) => {
      el.close();
      const log = [];
      const t0 = performance.now();
      do {
        log.push({
          shown: getComputedStyle(el).display,
          pointerEvents: getComputedStyle(el).pointerEvents,
          hitInside: el.contains(document.elementFromPoint(p.x, p.y)),
        });
        await new Promise((resolve) => requestAnimationFrame(resolve));
      } while (performance.now() - t0 < 300);
      return log;
    }, at);
    testInfo.annotations.push({ type: 'closing palette, first and last frame', description: JSON.stringify([seen[0], seen.at(-1), seen.length]) });
    expect(seen.filter((f) => f.hitInside), 'frames in which the closing dialog catches the pointer').toEqual([]);
    // pointer-events is part of the exit transition (allow-discrete: it flips half way),
    // so its value is read once the exit has finished, however few frames a loaded host
    // painted. The hit test above holds in every phase.
    const resting = await dlg.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {})));
      return getComputedStyle(el).pointerEvents;
    });
    expect(resting).toBe('none');
    // WebKit runs no exit on a closing dialog; there the rule holds from the first frame.
    if (browserName === 'webkit') expect(seen[0].pointerEvents).toBe('none');
  });
});

// ---- 2. the full-screen states -------------------------------------------------------

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('motion vt: one transition per action on the phone', async ({ page, browserName }) => {
    await reader(page);
    expect(await page.evaluate(() => document.documentElement.dataset.bucket)).toBe('small');
    const id = await nthRow(page, 1).getAttribute('data-article-id');
    const opened = async () => {
      await expect.poll(() => has(page, 'mobile-detail-open')).toBe(true);
      await expect(detail(page)).toHaveAttribute('data-article-id', id);
    };
    const closed = async () => { await expect.poll(() => has(page, 'mobile-detail-open')).toBe(false); };
    const open = () => nthRow(page, 1).locator('[data-article-title]').click();

    // Open: the shell's transition only, no transition:true swap beside it.
    let vts = await transitions(page, open, opened);
    await expectOne(page, vts, 'shell-open', 'phone open', browserName);

    // The Back button: history.back() and its popstate add nothing.
    vts = await transitions(page, () => page.locator('#mobile-detail-back-btn').click(), closed);
    await expectOne(page, vts, 'shell-close', 'phone Back button', browserName);
    expect(await page.evaluate(() => location.hash)).toBe('');

    vts = await transitions(page, open, opened);
    await expectOne(page, vts, 'shell-open', 'phone open again', browserName);
    vts = await transitions(page, () => page.goBack(), closed);
    await expectOne(page, vts, 'shell-close', 'browser Back', browserName);

    // Another article inside the open full screen: no transition, a short fade.
    vts = await transitions(page, open, opened);
    await expectOne(page, vts, 'shell-open', 'phone open for Next', browserName);
    const next = await nthRow(page, 2).getAttribute('data-article-id');
    vts = await transitions(page, () => page.locator('#article-detail [data-bottom-next]:visible').first().click(),
      async () => { await expect(detail(page)).toHaveAttribute('data-article-id', next); });
    expect(vts, 'Next inside the full screen').toEqual([]);
    expect((await presets(page)).filter((p) => p === 'fade-up-short article'), 'the next article fades up').toHaveLength(1);
    await expectClean(page);
  });

  test('motion vt: a key pressed before the transition runs its update sees the new state', async ({ page }) => {
    // What app.js's own capture keydown listener on document finds when it is called.
    await page.addInitScript(() => {
      window.__atApp = [];
      const add = Document.prototype.addEventListener || EventTarget.prototype.addEventListener;
      document.addEventListener = function (type, fn, options) {
        const capture = options === true || !!options?.capture;
        if (type !== 'keydown' || !capture || !/\/js\/app\.js/.test(new Error().stack)) return add.call(this, type, fn, options);
        return add.call(this, type, function (e) { window.__atApp.push(window.__ran); return fn.call(this, e); }, options);
      };
    });
    await reader(page);
    const seen = await page.evaluate(() => {
      window.__ran = false;
      window.__atApp.length = 0;
      window._shellTransition('mobile-detail-open:on', () => { window.__ran = true; });
      const before = window.__ran;
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }));
      return { before, atApp: window.__atApp };
    });
    expect(seen.before, 'the update waits for the transition').toBe(false);
    expect(seen.atApp.length, "app.js's capture keydown listeners seen").toBeGreaterThan(0);
    expect(seen.atApp, 'the update had run when each was called').toEqual(seen.atApp.map(() => true));
    await rest(page);
    expect(await rootAttr(page)).toBeNull();
    await expectClean(page);
  });
});

test.describe('two columns', () => {
  test.use({ viewport: { width: 900, height: 900 } });

  test('motion vt: the story overlay opens and closes with one transition each, the member fading up', async ({ page, browserName }) => {
    await reader(page);
    expect(await page.evaluate(() => document.documentElement.dataset.layout)).toBe('2');
    const [lead, root] = s.motion.story.articles;
    await row(page, lead).locator('[data-article-title]').click();
    const inline = page.locator('#inline-article-detail-content');
    await expect(inline.locator(`#story-block-${lead} button`)).toBeVisible();
    await rest(page);
    await inline.locator(`#story-block-${lead} button`).click();
    const link = inline.locator(`[data-open-story-member="${root}"]`);
    await expect(link).toBeVisible();

    for (const close of ['Escape', 'Back']) {
      let vts = await transitions(page, () => link.click(), async () => {
        await expect(detail(page)).toHaveAttribute('data-article-id', String(root));
        await expect.poll(() => has(page, 'story-detail-open')).toBe(true);
      });
      await expectOne(page, vts, 'shell-open', 'story overlay open', browserName);
      expect((await presets(page)).filter((p) => p === 'fade-up-short article'), 'the answer fades up').toHaveLength(1);

      vts = await transitions(page, async () => {
        if (close === 'Escape') await page.keyboard.press('Escape');
        else await page.goBack();
      }, async () => { await expect.poll(() => has(page, 'story-detail-open')).toBe(false); });
      await expectOne(page, vts, 'shell-close', `story overlay, ${close}`, browserName);
    }
    await expectClean(page);
  });

  test('motion vt: a deep-linked article opens without a transition and closes with one', async ({ page, browserName }) => {
    await reader(page);
    const id = s.motion.articles.first;
    await page.goto(`/app?open_article_id=${id}`);
    await expect(detail(page)).toHaveAttribute('data-article-id', String(id));
    await expect.poll(() => has(page, 'deeplink-detail-open')).toBe(true);
    await rest(page);
    expect((await recorded(page)).vts, 'no transition on load').toEqual([]);
    const vts = await transitions(page, () => page.locator('#mobile-detail-back-btn').click(),
      async () => { await expect.poll(() => has(page, 'deeplink-detail-open')).toBe(false); });
    await expectOne(page, vts, 'shell-close', 'deep link Back', browserName);
    await expectClean(page);
  });
});

// ---- 3. between documents ------------------------------------------------------------

test.describe('between documents', () => {
  test.use({ viewport: { width: 1400, height: 900 } });

  test('motion vt: the cross-document transition still works and the shell stays under an open modal', async ({ page, browserName }, testInfo) => {
    test.skip(browserName !== 'chromium', 'cross-document View Transitions are observed in Chrome only (pagereveal.viewTransition)');
    // What the old document looked like when it was captured.
    await page.addInitScript(() => {
      window.addEventListener('pageswap', () => {
        const d = document.getElementById('rf-palette');
        sessionStorage.setItem('rf-e2e-swap', JSON.stringify(d && {
          modal: d.matches(':modal'), display: getComputedStyle(d).display, opacity: getComputedStyle(d).opacity,
        }));
      });
    });
    const arrive = async (go) => {
      await page.goto('/app');
      await idle(page);
      await go();
      await page.waitForURL((u) => u.pathname.startsWith('/settings'));
      await page.waitForFunction(() => window.__vt?.[0]?.done, null, { polling: 'raf', timeout: 15_000 });
      const out = await page.evaluate(() => ({ rec: window.__vt[0], swap: JSON.parse(sessionStorage.getItem('rf-e2e-swap')) }));
      for (const a of out.rec.anims) expect(a.endTime, JSON.stringify(a)).toBeLessThanOrEqual(165);
      expect(out.rec.after).toBe(0);
      return { ...out, pseudos: out.rec.anims.map((a) => a.pseudo) };
    };
    const shell = (list) => list.filter((p) => /\(rf-(sidebar|tab-bar)\)/.test(p));
    await login(page, s.motion.email, s.password);

    const plain = await arrive(() => page.locator('#sidebar a[href="/settings"]:visible').first().click());
    expect(plain.rec.vt, JSON.stringify(plain.rec)).toBe(true);
    expect(plain.pseudos).toEqual(expect.arrayContaining(['::view-transition-old(root)', '::view-transition-new(root)']));
    expect(shell(plain.pseudos).length, 'the shell is named without a modal').toBeGreaterThan(0);

    const openPalette = async () => {
      await page.locator('body').press('Control+k');
      await expect(page.locator('#rf-palette')).toHaveJSProperty('open', true);
      await page.locator('#rf-palette-input').fill('settings');
      await expect(page.locator('#rf-palette').getByRole('menuitem', { name: 'Settings', exact: true })).toBeVisible();
      await idle(page);
    };
    // A navigation while the palette stays open (the link followed by script).
    const left = await arrive(async () => {
      await openPalette();
      await page.evaluate(() => window.location.assign('/settings'));
    });
    testInfo.annotations.push({ type: 'palette left open', description: JSON.stringify(left) });
    expect(left.swap.modal, 'still modal when captured').toBe(true);
    expect(left.rec.vt).toBe(true);
    expect(shell(left.pseudos), 'no shell group over the open palette').toEqual([]);

    // The palette's own item: command.js closes the dialog before the link is followed,
    // so the old page is captured with the palette no longer modal but still on screen.
    const item = await arrive(async () => {
      await openPalette();
      await page.locator('#rf-palette').getByRole('menuitem', { name: 'Settings', exact: true }).click();
    });
    testInfo.annotations.push({ type: 'palette item', description: JSON.stringify({ swap: item.swap, pseudos: item.pseudos }) });
    console.log(`palette item: at pageswap ${JSON.stringify(item.swap)}, shell groups ${JSON.stringify(shell(item.pseudos))}`);
    expect(item.rec.vt).toBe(true);
    expect(shell(item.pseudos), `no shell group over the leaving palette (${JSON.stringify(item.swap)})`).toEqual([]);
  });
});

// ---- 4. without the API --------------------------------------------------------------

test.describe('without the View Transition API', () => {
  test.use({ viewport: { width: 1400, height: 900 } });

  test('motion vt: without the API the article opens with fade-up-short and no override', async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      window.__nativeVt = typeof Document.prototype.startViewTransition;
      delete Document.prototype.startViewTransition;
      window.__attr = [];
      new MutationObserver(() => window.__attr.push(document.documentElement.getAttribute('data-rf-vt')))
        .observe(document, { subtree: true, attributes: true, attributeFilter: ['data-rf-vt'] });
    });
    await reader(page);
    testInfo.annotations.push({ type: 'native API', description: await page.evaluate(() => window.__nativeVt) });
    expect(await page.evaluate(() => typeof document.startViewTransition)).toBe('undefined');
    const id = await nthRow(page, 1).getAttribute('data-article-id');
    await clearRecorded(page);
    await nthRow(page, 1).click();
    await expect(detail(page)).toHaveAttribute('data-article-id', id);
    await expect.poll(() => presets(page).then((p) => p.join('\n'))).toContain('fade-up-short article');
    await rest(page);

    // The phone's classes change in the same task as the action.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.bucket)).toBe('small');
    await rest(page);
    await page.evaluate(() => {
      window.__atSettle = null;
      document.addEventListener('htmx:afterSettle', (e) => {
        if (e.detail.target.id === 'article-detail') window.__atSettle = document.documentElement.classList.contains('mobile-detail-open');
      });
    });
    await nthRow(page, 3).locator('[data-article-title]').click();
    await expect.poll(() => page.evaluate(() => window.__atSettle)).toBe(true);
    await rest(page);
    const openAfterBack = await page.evaluate(() => {
      document.getElementById('mobile-detail-back-btn').click();
      return document.documentElement.classList.contains('mobile-detail-open');
    });
    expect(openAfterBack).toBe(false);
    expect(await page.evaluate(() => window.__attr)).toEqual([]);
    await expectClean(page);
  });
});
