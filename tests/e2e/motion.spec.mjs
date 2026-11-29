// Motion s1 end to end (motion design 2026-11-28, plan s1-T6): presses answer with one
// short scale animation and leave nothing behind, a closing menu or dialog lets the click
// through at once, reduced motion keeps overlays working and still, and moving between
// screens is a cross-document View Transition within --t-fast-max.
// Every page gets an init script that turns RFMotion's trace on (data-rf-motion-trace),
// snapshots the Web Animations a press starts (in the same task as the pointerdown, so
// a 165 ms animation is never raced), and records each pagereveal with the durations of
// its ::view-transition* animations.
import { test, expect } from '@playwright/test';
import { seed, login } from './helpers.mjs';
import { requireE2eDatabaseUrl } from './db-guard.mjs';
import {
  instrument, traceNames, clearTrace, idle, inlineState, leftovers, center, rowSpot, holdExit, clickThrough,
  recorder, recorded, clearRecorded, presets, settled, touchDrag,
} from './motion-helpers.mjs';
requireE2eDatabaseUrl(); // Reject an unsafe DSN at collection, before seeding.

let s;
test.beforeEach(async ({ page }) => {
  s = seed();
  await page.addInitScript(instrument);
});

// ---- helpers -------------------------------------------------------------------------

const frames = (page, n = 2) => page.evaluate((k) => new Promise((resolve) => {
  const step = (i) => (i ? requestAnimationFrame(() => step(i - 1)) : resolve());
  step(k);
}), n);

// Running animations, as in read.spec.mjs: Basecoat's dialog-scroll-lock (a no-op on
// <html>) and identity scale/translate transitions are left out; RFMotion's own count
// is reported too.
function runningAnimations(page) {
  return page.evaluate(() => {
    const identity = (a) => {
      if (a.constructor.name !== 'CSSTransition' || !['scale', 'translate'].includes(a.transitionProperty)) return false;
      // 'none', '1' and '0px' are all the identity.
      const rest = (v) => (/^(none|1( 1)*|0px( 0px)*)$/.test(String(v).trim()) ? 'rest' : v);
      const values = a.effect.getKeyframes().map((k) => k[a.transitionProperty]);
      return values.every((v) => rest(v) === rest(values[0]));
    };
    const out = document.getAnimations()
      .filter((a) => a.playState === 'running')
      .filter((a) => a.animationName !== 'dialog-scroll-lock' && !identity(a))
      .map((a) => `${a.constructor.name} ${a.animationName || a.transitionProperty || ''} on ${a.effect?.target?.id || a.effect?.target?.className || a.effect?.target?.tagName || '?'} (${a.effect?.getComputedTiming().duration} ms, t ${Math.round(a.currentTime)})`);
    if (window.RFMotion && window.RFMotion.activeCount() > 0) out.push(`RFMotion.activeCount ${window.RFMotion.activeCount()}`);
    return out;
  });
}

// Clicks on these targets are swallowed (capture, on window), so presses can repeat
// without opening articles or menus; the press itself is pointerdown.
async function swallowClicks(page, selectors) {
  await page.evaluate((sel) => {
    window.__swallow = (e) => { if (e.target.closest?.(sel)) { e.preventDefault(); e.stopImmediatePropagation(); } };
    window.addEventListener('click', window.__swallow, true);
    window.addEventListener('dblclick', window.__swallow, true);
  }, selectors.join(', '));
}

// Navigates by clicking a link, which a cross-document View Transition needs (a
// browser-UI navigation such as page.goto need not get one), and returns the new
// document's pagereveal record once its transition is over.
async function navigateBy(page, link, path) {
  await Promise.all([page.waitForURL((u) => u.pathname.startsWith(path)), link.click()]);
  await page.waitForFunction(() => window.__vt && window.__vt.length && window.__vt[0].done, null, { polling: 'raf', timeout: 15_000 });
  return page.evaluate(() => window.__vt[0]);
}

// Mean RGB of a rectangle of a PNG screenshot, decoded on a canvas in the page.
async function meanColour(page, png, rect) {
  return page.evaluate(async ({ b64, r }) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    const d = ctx.getImageData(Math.round(r.x), Math.round(r.y), Math.max(1, Math.round(r.width)), Math.max(1, Math.round(r.height))).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) { sum[0] += d[i]; sum[1] += d[i + 1]; sum[2] += d[i + 2]; }
    const n = d.length / 4;
    return sum.map((v) => Math.round(v / n));
  }, { b64: png.toString('base64'), r: rect });
}

const toasts = (page) => page.locator('#toaster .toast');

// A computed transition-duration list ('0.01ms', '1e-05s, 0.1s') in milliseconds.
const durationMs = (v) => v.split(',').map((x) => x.trim()).map((x) => (x.endsWith('ms') ? parseFloat(x) : parseFloat(x) * 1000));
const isInstant = (v) => durationMs(v).every((n) => Math.abs(n - 0.01) < 1e-6);

// The reduced-motion reset as computed values, which no timing can hide: the overlay
// (for a dialog, its backdrop and panel too) takes 0.01 ms. Soft, so that one run names
// every overlay that lost the reset.
async function expectInstant(overlay, what) {
  const values = await overlay.evaluate((el) => {
    const out = { self: getComputedStyle(el).transitionDuration };
    if (el.tagName === 'DIALOG') {
      out.backdrop = getComputedStyle(el, '::backdrop').transitionDuration;
      out.panel = getComputedStyle(el.firstElementChild).transitionDuration;
    }
    return out;
  });
  for (const [part, v] of Object.entries(values)) {
    expect.soft(isInstant(v), `${what}, ${part}: transition-duration ${v}, expected 0.01ms`).toBe(true);
  }
}

// ---- 1. a press -----------------------------------------------------------------------

test('motion e2e: a press plays one short scale animation and the click still lands', async ({ page }) => {
  await login(page, s.alice.email, s.password);
  await page.goto('/app');
  const trigger = page.locator('#list-view-menu-trigger');
  await expect(trigger).toBeVisible();
  const menu = page.locator('#list-view-menu-popover');
  await idle(page);
  await clearTrace(page);

  // pointerdown on the list header's View options button: one script animation, on it,
  // scale 1 -> < 1 -> none, within --t-fast-max.
  const p = await center(trigger);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  const down = await page.evaluate(() => window.__presses.at(-1));
  expect(down.type).toBe('pointerdown');
  expect(down.animations, JSON.stringify(down)).toHaveLength(1);
  const [anim] = down.animations;
  expect(anim.target).toBe('button#list-view-menu-trigger');
  expect(anim.props).toEqual(['scale']);
  expect(anim.scale[0]).toBe('1');
  expect(Number(anim.scale[1])).toBeLessThan(1);
  expect(anim.scale.at(-1)).toBe('none');
  expect(anim.endTime).toBeLessThanOrEqual(165);
  // Release: the menu is open at once, and the only animations added on pointerup are
  // its items' entrance (menu-in), none on the pressed button.
  await page.mouse.up();
  expect(await trigger.getAttribute('aria-expanded')).toBe('true');
  await expect(menu).toBeVisible();
  expect(await page.evaluate(() => document.getAnimations().filter((a) => a.constructor.name === 'Animation' && !a.effect?.pseudoElement
    && !a.effect.target.closest('#list-view-menu-popover [role^=menuitem]')).length)).toBeLessThanOrEqual(1);
  const opened = ['press button#list-view-menu-trigger', 'menu-in div#list-view-menu-menu'];
  await expect.poll(() => traceNames(page)).toEqual(opened);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await idle(page);

  // A row answers with press-soft (scale ~0.985), and its click still opens the article.
  const id = s.articles.w2.id;
  const row = page.locator(`#article-row-${id}`);
  await clearTrace(page);
  const r = await rowSpot(row);
  await page.mouse.move(r.x, r.y);
  await page.mouse.down();
  const rowDown = await page.evaluate(() => window.__presses.at(-1));
  expect(rowDown.animations, JSON.stringify(rowDown)).toHaveLength(1);
  expect(rowDown.animations[0].target).toBe(`div#article-row-${id}.article-row`);
  expect(Number(rowDown.animations[0].scale[1])).toBeGreaterThan(0.95);
  expect(Number(rowDown.animations[0].scale[1])).toBeLessThan(1);
  expect(rowDown.animations[0].scale.at(-1)).toBe('none');
  expect(rowDown.animations[0].endTime).toBeLessThanOrEqual(165);
  await Promise.all([
    page.waitForResponse((res) => new URL(res.url()).pathname === `/htmx/articles/${id}` && res.request().method() === 'GET'),
    page.mouse.up(),
  ]);
  await expect(page.locator(`#article-detail article[data-article-id="${id}"]`)).toHaveCount(1);
  expect(await traceNames(page)).toContain(`press-soft div#article-row-${id}.article-row`);

  // Enter on a focused button presses once; a held key (repeat) adds nothing.
  // The open marks the row read 500 ms later, and the counts it changes pop: let that
  // answer arrive first, or it lands in the trace below.
  await expect.poll(() => traceNames(page).then((t) => t.filter((n) => n.startsWith('count-pop')).length)).toBeGreaterThan(0);
  await settled(page);
  await idle(page);
  await clearTrace(page);
  await trigger.focus();
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter'); // held: Playwright sends this keydown with repeat
  await page.keyboard.up('Enter');
  expect(await page.evaluate(() => window.__presses.filter((e) => e.type === 'keydown').length)).toBe(2);
  await expect.poll(() => traceNames(page)).toEqual(opened);
  await page.keyboard.press('Escape');
});

// ---- 2. no traces ---------------------------------------------------------------------

test('motion e2e: presses leave no trace', async ({ page }) => {
  await login(page, s.alice.email, s.password);
  await page.goto('/app');
  const button = page.locator('#list-view-menu-trigger');
  // w3 becomes read by opening it (opacity-75, base.html's opacity transition); w1 stays
  // unread.
  const readRow = page.locator(`#article-row-${s.articles.w3.id}`);
  const unreadRow = page.locator(`#article-row-${s.articles.w1.id}`);
  await readRow.click();
  await expect(page.locator(`#article-detail article[data-article-id="${s.articles.w3.id}"]`)).toHaveCount(1);
  await expect(readRow).toHaveAttribute('data-is-read', 'true');
  await page.waitForFunction(() => !document.querySelector('.htmx-request, .htmx-settling, .htmx-swapping'), null, { polling: 'raf' });
  await expect(unreadRow).toHaveAttribute('data-is-read', 'false');
  await expect(readRow).toBeVisible();
  // Inline state a press must keep: an inline transition and opacity on the button.
  await button.evaluate((el) => { el.style.transition = 'all 150ms'; el.style.opacity = '0.9'; });
  await idle(page);
  await swallowClicks(page, ['#list-view-menu-trigger', '.article-row']);
  await readRow.evaluate((el) => {
    window.__opacityRuns = 0;
    el.addEventListener('transitionrun', (e) => { if (e.propertyName === 'opacity') window.__opacityRuns++; });
  });

  // The element's own CSS transitions (the inline `all 150ms` above, a hover colour) are
  // over: computed values are compared at rest.
  const settleOwn = (target) => target.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {})));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  for (const [name, target] of [['button', button], ['read row', readRow], ['unread row', unreadRow]]) {
    await settleOwn(target);
    const before = await inlineState(target);
    const p = name === 'button' ? await center(target) : await rowSpot(target);
    await clearTrace(page);
    // Single, double (the second press lands during the first), cancelled (released off).
    await page.mouse.click(p.x, p.y);
    await page.mouse.dblclick(p.x, p.y);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x, p.y + 400, { steps: 4 });
    await page.mouse.up();
    const presses = await page.evaluate(() => window.__presses.filter((e) => e.type === 'pointerdown').length);
    expect(presses, name).toBe(4);
    expect((await traceNames(page)).length, `${name}: every press played`).toBe(4);
    await idle(page);
    const left = await leftovers(target);
    if (left.length) test.info().annotations.push({ type: `${name}: transitions left once idle`, description: JSON.stringify(left) });
    for (const l of left) {
      expect(l.kind === 'CSSTransition' && ['scale', 'translate'].includes(l.prop) && l.identity, `${name}: ${JSON.stringify(left)}`).toBe(true);
    }
    await settleOwn(target);
    const after = await inlineState(target);
    expect(after, `${name}: inline values after the presses`).toEqual(before);
    expect(await page.evaluate(() => window.RFMotion.activeCount()), name).toBe(0);
    expect(await target.evaluate((el) => el.getAnimations().filter((a) => a.constructor.name === 'Animation').length), name).toBe(0);
  }
  expect(await page.evaluate(() => window.__opacityRuns), 'no opacity transition on the read row').toBe(0);

  // Inside forms only the control dips, never the form (carried check 4): a submit
  // button of a plain form, and the non-control area of an hx-post form.
  await page.goto('/settings/profile');
  const form = page.locator('form[action="/settings/profile/name"]');
  const submit = form.getByRole('button', { name: 'Save name' });
  await expect(submit).toBeVisible();
  await idle(page);
  await page.evaluate(() => document.addEventListener('submit', (e) => e.preventDefault(), true));
  await clearTrace(page);
  const sp = await center(submit);
  await page.mouse.move(sp.x, sp.y);
  await page.mouse.down();
  const submitDown = await page.evaluate(() => window.__presses.at(-1));
  await page.mouse.up();
  expect(submitDown.animations.map((a) => a.target), JSON.stringify(submitDown)).toEqual(['button']);
  expect(await traceNames(page)).toEqual(['press button']);
  expect(await form.evaluate((el) => el.getAnimations().length)).toBe(0);

  await page.goto('/settings/reading');
  const hxForm = page.locator('#reading-form');
  await expect(hxForm).toHaveAttribute('hx-post', /./);
  await idle(page);
  await clearTrace(page);
  // A bare spot of the form, beside its fields.
  const spot = await rowSpot(hxForm);
  const hitForm = await page.evaluate(({ x, y }) => window.__label(document.elementFromPoint(x, y)), spot);
  // The spot is inside the form and on no control.
  expect(await hxForm.evaluate((form, { x, y }) => {
    const el = document.elementFromPoint(x, y);
    return form.contains(el) && !el.closest('a, button, [role=button], [role=switch], label, input, select, textarea');
  }, spot), hitForm).toBe(true);
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.down();
  const formDown = await page.evaluate(() => window.__presses.at(-1));
  await page.mouse.up();
  expect(formDown.animations, `${hitForm}: ${JSON.stringify(formDown)}`).toEqual([]);
  expect(await traceNames(page)).toEqual([]);
  expect(await hxForm.evaluate((el) => el.getAnimations().length)).toBe(0);
});

// ---- 3. closing overlays --------------------------------------------------------------

test('motion e2e: a closing menu lets the click through at once', async ({ page, browserName }) => {
  await login(page, s.alice.email, s.password);
  await page.goto('/app');
  // Record, in the page, each Escape. The exit is held (holdExit) so that no load can
  // race it, and the click after it (clickThrough) is swallowed, so the page stays as it
  // is.
  await page.evaluate(() => {
    window.__esc = [];
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.__esc.push({ type: 'escape', t: performance.now() }); }, true);
  });
  // Escape, hold the exit, click where the overlay was, let the exit finish.
  const escapeAndClick = async (selector, attr, point) => {
    const release = await holdExit(page, selector, attr);
    await page.keyboard.press('Escape');
    const click = await clickThrough(page, point, selector);
    const esc = await page.evaluate(() => window.__esc.at(-1));
    return { esc, click, delta: click.t - esc.t, held: await release() };
  };
  // Every exit is --t-fast (125 ms), and nothing held is past --t-fast-max.
  const expectShortExit = (pair) => {
    const what = JSON.stringify(pair);
    expect(pair.held.filter((h) => h.own).length, `a held exit: ${what}`).toBeGreaterThan(0);
    for (const h of pair.held) expect(h.duration, what).toBeLessThanOrEqual(165);
    for (const h of pair.held.filter((x) => x.own)) expect(h.duration, what).toBe(125);
  };
  // A slow machine on demand (Chromium only).
  const rate = Number(process.env.RF_E2E_CPU_THROTTLE || 0);
  const cdp = rate && browserName === 'chromium' ? await page.context().newCDPSession(page) : null;

  // The list header's View options menu.
  const trigger = page.locator('#list-view-menu-trigger');
  const pop = page.locator('#list-view-menu-popover');
  const openMenu = async () => {
    await trigger.click();
    await expect(pop).toBeVisible();
    await idle(page);
    await page.waitForFunction(() => document.querySelector('#list-view-menu-popover').getAnimations().every((a) => a.playState !== 'running'));
    return center(pop.getByRole('menuitemradio').first());
  };
  let ip = await openMenu();
  if (cdp) await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  const menuPair = await escapeAndClick('#list-view-menu-popover', 'aria-hidden', ip);
  expect(menuPair.click.inside, JSON.stringify(menuPair)).toBe(false);
  expect(menuPair.click.exiting, `the menu was still fading: ${JSON.stringify(menuPair)}`).toBe(true);
  expectShortExit(menuPair);
  await expect(pop).toBeHidden();
  // The negative control: the same sequence with the closing menu catching the pointer
  // again must put the click inside it, so the check above is able to fail. The dialog
  // has none: Chrome does not hit-test a closing <dialog> at all, even with the exit held
  // and pointer-events: auto !important (also on a bare page; Chrome 158, 2026-11-28).
  ip = await openMenu();
  const style = await page.addStyleTag({ content: "#list-view-menu-popover[aria-hidden='true'], #list-view-menu-popover[aria-hidden='true'] * { pointer-events: auto !important; }" });
  const controlPair = await escapeAndClick('#list-view-menu-popover', 'aria-hidden', ip);
  await style.evaluate((el) => el.remove());
  expect(controlPair.click.inside, `control: ${JSON.stringify(controlPair)}`).toBe(true);
  await expect(pop).toBeHidden();

  // The shortcuts dialog ('?').
  const dlg = page.locator('#shortcuts-dialog');
  const openDialog = async () => {
    await page.locator('body').focus();
    await page.keyboard.press('?');
    await expect(dlg).toHaveJSProperty('open', true);
    await idle(page);
    await page.waitForFunction(() => document.querySelector('#shortcuts-dialog').getAnimations({ subtree: true }).every((a) => a.playState !== 'running'));
    return center(dlg.locator('> *').first());
  };
  const expectClosed = async () => {
    await expect(dlg).toHaveJSProperty('open', false);
    await expect(dlg).toBeHidden();
    expect(await dlg.evaluate((el) => el.matches(':modal'))).toBe(false);
  };
  const dp = await openDialog();
  const dialogPair = await escapeAndClick('#shortcuts-dialog', 'open', dp);
  expect(dialogPair.click.inside, JSON.stringify(dialogPair)).toBe(false);
  // Chrome keeps a closing <dialog> fading (allow-discrete); in WebKit nothing was still
  // running on it 41 ms after Escape (2026-11-28), so there is nothing to hold, and the
  // passing click is enough.
  if (browserName === 'chromium') {
    expect(dialogPair.click.exiting, `the dialog was still fading: ${JSON.stringify(dialogPair)}`).toBe(true);
    expectShortExit(dialogPair);
  }
  await expectClosed();
  if (cdp) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  test.info().annotations.push({ type: 'closing overlays', description: JSON.stringify({ menu: menuPair, dialog: dialogPair }) });
});

// ---- 4. reduced motion ----------------------------------------------------------------

test('motion e2e: reduced motion keeps overlays working and still', async ({ page }) => {
  await login(page, s.alice.email, s.password);
  await page.goto('/app');
  await idle(page);
  // Turned on mid-session: from here nothing plays or is written.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await clearTrace(page);
  // WebKit can list a 0.01 ms transition as running (currentTime 0) for a few frames
  // after it starts: give it up to ten frames to end, then nothing may run. The retries
  // also outlast a 100 ms transition, so expectInstant is what proves the CSS reset.
  const still = async (what) => {
    let running = [];
    for (let i = 0; i < 5; i++) {
      await frames(page);
      running = await runningAnimations(page);
      if (!running.length) break;
    }
    expect(running, what).toEqual([]);
  };

  // A press: nothing.
  const trigger = page.locator('#list-view-menu-trigger');
  const p = await center(trigger);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  const down = await page.evaluate(() => window.__presses.at(-1));
  expect(down.animations).toEqual([]);
  expect(await page.evaluate(() => window.RFMotion.activeCount())).toBe(0);
  expect(await trigger.evaluate((el) => el.getAttribute('style'))).toBeNull();

  // The menu opens and closes, still.
  await page.mouse.up();
  const pop = page.locator('#list-view-menu-popover');
  await expect(pop).toBeVisible();
  await expectInstant(pop, 'menu open');
  await still('menu open');
  await page.keyboard.press('Escape');
  await expect(pop).toBeHidden();
  await expectInstant(pop, 'menu closed');
  await still('menu closed');

  // The shortcuts dialog: open, closed, not modal after.
  await page.locator('body').focus();
  await page.keyboard.press('?');
  const dlg = page.locator('#shortcuts-dialog');
  await expect(dlg).toHaveJSProperty('open', true);
  await expectInstant(dlg, 'dialog open');
  await still('dialog open');
  await page.keyboard.press('Escape');
  await expect(dlg).toHaveJSProperty('open', false);
  expect(await dlg.evaluate((el) => el.matches(':modal'))).toBe(false);
  await expectInstant(dlg, 'dialog closed');
  await still('dialog closed');

  // A toast: arrives without an entrance, and leaves the DOM when closed.
  await page.evaluate(() => { window.__toast = window.RFToast.show({ msg: 'Motion e2e reduced toast', duration: -1 }); });
  const toast = toasts(page).filter({ hasText: 'Motion e2e reduced toast' });
  await expect(toast).toBeVisible();
  await expectInstant(toast, 'toast open');
  await still('toast open');
  await page.evaluate(() => window.__toast.close());
  await expect(toast).toHaveCount(0);
  await still('toast closed');

  // A popover that wants focus (Basecoat moves it on transitionend, so the reset must
  // keep a transition): the markup ui/overlay.html emits, initialised by Basecoat.
  await page.evaluate(() => {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;top:5rem;left:20rem;z-index:20';
    host.innerHTML = '<div class="popover"><button type="button" class="btn" id="rf-e2e-pop-trigger" aria-expanded="false" aria-controls="rf-e2e-pop-popover">Pop</button><div id="rf-e2e-pop-popover" data-popover aria-hidden="true"><input id="rf-e2e-pop-input" autofocus></div></div>';
    document.body.appendChild(host);
  });
  const own = page.locator('#rf-e2e-pop-popover');
  await page.waitForFunction(() => typeof document.getElementById('rf-e2e-pop-popover').parentElement._destroy === 'function');
  await page.locator('#rf-e2e-pop-trigger').click();
  await expect(page.locator('#rf-e2e-pop-input')).toBeFocused();
  await expectInstant(own, 'popover open');
  await still('popover open');
  await page.keyboard.press('Escape');
  await expect(own).toBeHidden();
  await still('popover closed');

  // A sheet: open, closed at once, not modal after.
  const sheet = page.locator('#rf-source-sheet');
  await sheet.evaluate((el) => window.RFDialog.open(el, document.body));
  await expect(sheet).toHaveJSProperty('open', true);
  await expectInstant(sheet, 'sheet open');
  await still('sheet open');
  await page.keyboard.press('Escape');
  expect(await sheet.evaluate((el) => [el.open, el.matches(':modal'), el.hasAttribute('data-closing')])).toEqual([false, false, false]);
  await expect(sheet).toBeHidden();
  await expectInstant(sheet, 'sheet closed');
  await still('sheet closed');

  expect(await traceNames(page)).toEqual([]);
  expect(await page.evaluate(() => window.RFMotion.activeCount())).toBe(0);

  // No View Transition from /app to /settings (pagereveal fires, without one).
  const rec = await navigateBy(page, page.locator('#sidebar a[href="/settings"]:visible').first(), '/settings');
  expect(rec.vt, JSON.stringify(rec)).toBe(false);

  // Carried check 1: switches (and their ::before thumbs) and a line tab's ::after
  // underline take 0.01 ms. The seed has no AI panel (the one line-tab user, gated on AI
  // config) and /dev/ui needs DEBUG, so the tab is the markup ui/nav.html emits.
  await page.goto('/settings/reading');
  const sw = page.locator('input[role=switch]').first();
  await expect(sw).toBeAttached();
  const durations = await page.evaluate(() => {
    const host = document.createElement('div');
    host.className = 'tabs';
    host.innerHTML = '<nav role="tablist" aria-orientation="horizontal" data-variant="line"><button type="button" role="tab" aria-selected="true" tabindex="0">One</button><button type="button" role="tab" aria-selected="false" tabindex="-1">Two</button></nav>';
    document.body.appendChild(host);
    const sw = document.querySelector('input[role=switch]');
    const tab = host.querySelector('[role=tab]');
    const out = {
      switch: getComputedStyle(sw).transitionDuration,
      switchBefore: getComputedStyle(sw, '::before').transitionDuration,
      tabAfter: getComputedStyle(tab, '::after').transitionDuration,
    };
    host.remove();
    return out;
  });
  for (const [k, v] of Object.entries(durations)) {
    expect(isInstant(v), `${k}: ${JSON.stringify(durations)}`).toBe(true);
  }
});

// ---- 5. between screens ---------------------------------------------------------------

test('motion e2e: navigating between screens cross-fades within --t-fast-max', async ({ page, browserName }, testInfo) => {
  await login(page, s.alice.email, s.password);
  await page.goto('/app');
  const supported = await page.evaluate(() => typeof document.startViewTransition === 'function' && 'onpagereveal' in window);

  // Carried check 2: #sidebar is a view-transition-name stacking context. The account
  // menu still opens inside the viewport and on top, and resting pixels (menu open and
  // closed) equal those without the name.
  const shot =() => page.screenshot({ animations: 'disabled', caret: 'hide' });
  // The same page with the name taken off #sidebar (an inline !important declaration, so
  // the CSP's style-src cannot block it), checked on the computed value both ways.
  const sidebarName = () => page.locator('#sidebar').evaluate((el) => getComputedStyle(el).viewTransitionName);
  const named = await sidebarName();
  if (supported) expect(named).toBe('rf-sidebar');
  const unnamed = async (fn) => {
    await page.locator('#sidebar').evaluate((el) => el.style.setProperty('view-transition-name', 'none', 'important'));
    try {
      expect(await sidebarName()).toBe('none');
      return await fn();
    } finally {
      await page.locator('#sidebar').evaluate((el) => el.style.removeProperty('view-transition-name'));
      expect(await sidebarName()).toBe(named);
    }
  };
  await idle(page);
  await frames(page);
  expect(await shot(), 'resting /app, with and without the name').toEqual(await unnamed(shot));
  const accTrigger = page.locator('#account-menu-trigger');
  const accPop = page.locator('#account-menu-popover');
  await accTrigger.click();
  await expect(accPop).toBeVisible();
  await page.waitForFunction(() => document.querySelector('#account-menu-popover').getAnimations({ subtree: true }).every((a) => a.playState !== 'running'));
  await idle(page);
  const fit = await accPop.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const corners = [[r.left + 4, r.top + 4], [r.right - 4, r.top + 4], [r.left + 4, r.bottom - 4], [r.right - 4, r.bottom - 4]];
    return { inView: r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, hits: corners.map(([x, y]) => el.contains(document.elementFromPoint(x, y))) };
  });
  expect(fit, JSON.stringify(fit)).toEqual({ inView: true, hits: [true, true, true, true] });
  expect(await shot(), 'account menu open, with and without the name').toEqual(await unnamed(shot));
  await page.keyboard.press('Escape');
  await expect(accPop).toBeHidden();

  // /app -> /settings by the sidebar link.
  const rec = await navigateBy(page, page.locator('#sidebar a[href="/settings"]:visible').first(), '/settings');
  testInfo.annotations.push({ type: 'view transition /app -> /settings', description: JSON.stringify(rec) });
  if (browserName === 'chromium') {
    expect(supported).toBe(true);
    expect(rec.vt, JSON.stringify(rec)).toBe(true);
    const pseudos = rec.anims.map((a) => a.pseudo);
    expect(pseudos).toEqual(expect.arrayContaining(['::view-transition-old(root)', '::view-transition-new(root)']));
  } else if (rec.vt) {
    expect(rec.anims.length).toBeGreaterThan(0);
  }
  for (const a of rec.anims) expect(a.endTime, JSON.stringify(a)).toBeLessThanOrEqual(165);
  expect(rec.after, 'nothing of the transition is left').toBe(0);
  expect(rec.error ?? null).toBeNull();

  // Carried check 3, an observation: navigation started from an open overlay. The named
  // shell groups (old snapshots) paint above the root snapshot, scrim and toasts
  // included, for at most the transition. Recorded with a paused first frame; only what
  // persists after the transition fails.
  // `go` starts the navigation (a click, or Enter on a focused link that a toast covers).
  // `regions` are selectors whose box (inset, at most 160 px) is sampled before, on the
  // paused first frame and after; what is topmost at each centre beforehand is recorded.
  const observe = async (name, open, go, path, regions) => {
    await page.goto('/app');
    await idle(page);
    await open();
    await frames(page);
    const rects = [];
    for (const sel of regions) {
      const b = await page.locator(sel).first().boundingBox();
      const r = { x: b.x + 8, y: b.y + 8, width: Math.max(1, Math.min(b.width - 16, 160)), height: Math.max(1, Math.min(b.height - 16, 160)) };
      r.topmost = await page.evaluate(({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return `${window.__label(el)} in ${window.__label(el?.closest('#sidebar, #tab-bar, .toast, dialog, [data-popover], #mobile-sidebar-backdrop'))}`;
      }, { x: r.x + r.width / 2, y: r.y + r.height / 2 });
      rects.push([sel, r]);
    }
    const before = await shot();
    if (browserName === 'chromium') await page.evaluate(() => sessionStorage.setItem('rf-e2e-pause-vt', '1'));
    await Promise.all([page.waitForURL((u) => u.pathname.startsWith(path)), go()]);
    let paused = null;
    let during = null;
    if (browserName === 'chromium') {
      paused = await page.waitForFunction(() => window.__vt?.[0]?.paused || window.__vt?.[0]?.done, null, { polling: 'raf', timeout: 10_000 })
        .then(() => page.evaluate(() => !!window.__vt[0].paused)).catch(() => false);
      if (paused) {
        try { during = await page.screenshot({ caret: 'hide', timeout: 5_000 }); } catch { during = null; }
        await page.evaluate(() => window.__resumeVt && window.__resumeVt());
      }
    }
    await page.waitForFunction(() => window.__vt?.[0]?.done, null, { polling: 'raf', timeout: 15_000 });
    const after = await page.evaluate(() => ({ rec: window.__vt[0], left: window.__vtAnimations().length }));
    await page.evaluate(() => sessionStorage.removeItem('rf-e2e-pause-vt'));
    const final = await shot();
    const colours = {};
    for (const [sel, r] of rects) {
      colours[sel] = {
        topmost: r.topmost,
        before: await meanColour(page, before, r),
        firstFrame: during ? await meanColour(page, during, r) : null,
        after: await meanColour(page, final, r),
      };
    }
    const note = { paused, groups: after.rec.anims.map((a) => a.pseudo).filter((p) => !/\(root\)/.test(p)), colours, left: after.left };
    testInfo.annotations.push({ type: `overlay -> navigation: ${name}`, description: JSON.stringify(note) });
    console.log(`overlay -> navigation (${name}): ${JSON.stringify(note)}`);
    expect(after.left, `${name}: no transition left after it ended`).toBe(0);
    for (const a of after.rec.anims) expect(a.endTime, `${name}: ${JSON.stringify(a)}`).toBeLessThanOrEqual(165);
  };

  // Desktop: the command palette (a dialog with a scrim over the sidebar) -> Settings.
  await observe('palette over the sidebar',
    async () => {
      await page.locator('body').press('Control+k');
      await expect(page.locator('#rf-palette')).toHaveJSProperty('open', true);
      await page.locator('#rf-palette-input').fill('settings');
      await expect(page.locator('#rf-palette').getByRole('menuitem', { name: 'Settings', exact: true })).toBeVisible();
    },
    () => page.locator('#rf-palette').getByRole('menuitem', { name: 'Settings', exact: true }).click(),
    '/settings', ['#sidebar']);

  // Phone: a lasting toast and the sidebar sheet (a named group) -> Settings; sampled on
  // the toast and on the tab bar.
  await page.setViewportSize({ width: 390, height: 844 });
  await observe('sheet and toast over the tab bar',
    async () => {
      await page.evaluate(() => window.RFToast.show({ msg: 'Motion e2e lasting toast', duration: -1 }));
      await expect(toasts(page).filter({ hasText: 'Motion e2e lasting toast' })).toBeVisible();
      await page.getByRole('navigation', { name: 'Main' }).locator('.tab-bar-item').filter({ hasText: 'Folders' }).click();
      await expect(page.locator('#sidebar a[href="/settings"]:visible').first()).toBeVisible();
      await idle(page);
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity));
    },
    async () => {
      // The lasting toast sits over the sheet's footer links: Enter, as a keyboard user.
      await page.locator('#sidebar a[href="/settings"]:visible').first().focus();
      await page.keyboard.press('Enter');
    },
    '/settings', ['#toaster .toast:not([aria-hidden="true"])', '#tab-bar']);
});

// ====================================================================================
// Stage 2 (plan s2-T18): lists, article actions and counters, with the motion user's
// feed of 200 articles. recorder() (motion-helpers) says what really animated.
// ====================================================================================

test.describe('stage 2', () => {
  // No worker: WebKit hands page.route() none of the requests of a controlled page.
  test.use({ viewport: { width: 1400, height: 1200 }, serviceWorkers: 'block' });
  test.beforeEach(async ({ page }) => { await page.addInitScript(recorder); });

  // The toolbar's own "Remove from Saved" (the ··· menu has the same item).
  const unsaveButton = (page) => page.locator('#article-detail').getByRole('button', { name: 'Remove from Saved', exact: true });
  const rows = (page) => page.locator('#article-list > .article-row');
  const feedLink = (page) => page.locator('#sidebar a[hx-get*="feed_id="]:visible').first();
  const viewLink = (page, q) => page.locator(`#sidebar a[hx-get="/htmx/articles${q}"]:visible`).first();

  // The reader with the motion user's list, at rest.
  async function reader(page) {
    await login(page, s.motion.email, s.password);
    await page.goto('/app');
    await expect(rows(page).first()).toBeVisible();
    await rest(page);
  }

  // htmx done, the layer idle, and two frames for what a microtask or observer queued.
  async function rest(page) {
    await settled(page);
    await frames(page);
    await idle(page);
  }

  // Runs act() from rest, waits for `until` in the trace, and returns what started.
  async function action(page, name, act, until) {
    await rest(page);
    await clearRecorded(page);
    await act();
    if (until) {
      await expect.poll(() => presets(page).then((p) => p.join('\n')), { message: `${name}: ${until}`, timeout: 5_000 })
        .toContain(until).catch((e) => expect.soft(null, String(e.message)).toBe(until));
    }
    await rest(page);
    const trace = await presets(page);
    const rec = await recorded(page);
    test.info().annotations.push({ type: name, description: JSON.stringify(trace) });
    return { trace, anims: rec.anims, count: (line) => trace.filter((t) => t === line).length };
  }

  // Every recorded animation was on a connected, live element one frame after it began.
  function allAlive(anims, what) {
    // One that reached its end while connected is not dead: a slow frame let it end first.
    const dead = anims.filter((a) => a.alive === false && !a.finished);
    expect.soft(dead.map((a) => `${a.tag}#${a.id} .${a.cls}`), `${what}: animations dead a frame later`).toEqual([]);
  }

  const withKey = (anims, key) => anims.filter((a) => key in a.frames);
  // The engine calls Element.animate once per property: the rows that move, and the
  // rows that only get their opacity.
  const cascadeOf = (anims) => {
    const inRows = anims.filter((x) => x.cls.includes('article-row'));
    const moving = withKey(inRows, 'translate');
    const ids = new Set(moving.map((x) => x.id));
    return { moving, held: inRows.filter((x) => 'opacity' in x.frames && !ids.has(x.id)) };
  };

  test('motion e2e: each stage-2 action answers with its preset', async ({ page }) => {
    await reader(page);
    const LIST = 'section#article-list';

    // View switch: one cascade; at most 10 rows move, the rest in view are held.
    // The list answer is held until the skeleton veil's animations have had their frame:
    // the arriving list removes the veil.
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route(/\/htmx\/articles\?.*feed_id=/, async (route) => { await gate; await route.continue(); }, { times: 1 });
    let a = await action(page, 'view switch', async () => {
      await feedLink(page).click();
      await expect.poll(() => page.evaluate(() => {
        const veil = window.__rec.anims.filter((x) => x.el.closest('.article-list-loading'));
        return veil.length > 0 && veil.every((x) => x.alive !== null);
      }), { message: 'view switch: the veil animated while the list was held' }).toBe(true);
      release();
    }, `list-enter ${LIST}`);
    expect.soft(a.count(`list-enter ${LIST}`), 'view switch: one cascade').toBe(1);
    let { moving, held } = cascadeOf(a.anims);
    expect.soft(moving.length, 'view switch: moving rows').toBe(10);
    expect.soft(held.length, 'view switch: held rows in view').toBeGreaterThan(0);
    for (const h of held) expect.soft([h.delay, h.duration], 'held row timing').toEqual([180, 1]);
    for (const m of moving) expect.soft(m.delay + m.duration, 'cascade budget').toBeLessThanOrEqual(400);
    allAlive(a.anims, 'view switch');

    // Load more: only the new rows, at most 10 moving.
    const before = await rows(page).evaluateAll((els) => els.map((e) => e.id));
    a = await action(page, 'load more', () => page.locator('#article-list').evaluate((el) => { el.scrollTop = el.scrollHeight; }), `list-enter ${LIST}`);
    expect.soft(await rows(page).count()).toBeGreaterThan(before.length);
    moving = cascadeOf(a.anims).moving;
    expect.soft(moving.length, 'load more: moving rows').toBeGreaterThan(0);
    expect.soft(moving.length, 'load more: moving rows').toBeLessThanOrEqual(10);
    expect.soft(a.anims.filter((x) => before.includes(x.id) && 'opacity' in x.frames).map((x) => x.id), 'load more: old rows stay').toEqual([]);

    // Star on a row: one pop and six particles on its centre, then gone.
    await feedLink(page).click();
    await rest(page);
    const row = rows(page).nth(3);
    const rowId = await row.getAttribute('id');
    const star = row.locator('[data-star-btn]');
    a = await action(page, 'star', () => star.click(), 'star-on');
    expect.soft(a.trace.filter((t) => t.startsWith('star-')), 'star: one owner').toEqual(['star-on button']);
    const spans = a.anims.filter((x) => x.tag === 'span' && x.style.left && 'translate' in x.frames);
    expect.soft(spans.length, 'star: six particles').toBe(6);
    const btn = a.anims.find((x) => x.tag === 'button' && 'scale' in x.frames && x.frames.scale.length === 3 && Number(x.frames.scale[1]) > 1.1);
    expect.soft(btn?.row, 'star: the row star pops').toBe(rowId);
    const box = await star.boundingBox();
    for (const p of spans) {
      expect.soft(Math.abs(parseFloat(p.style.left) - (box.x + box.width / 2)), 'particle x').toBeLessThan(2);
      expect.soft(Math.abs(parseFloat(p.style.top) - (box.y + box.height / 2)), 'particle y').toBeLessThan(2);
    }
    await expect(page.locator('#rf-motion-layer > *')).toHaveCount(0);
    // The star at its peak (1.2) is not clipped by an ancestor that cuts its overflow.
    expect.soft(await clippedAtPeak(star), 'row star at 1.2 inside every clipping ancestor').toEqual([]);

    a = await action(page, 'unstar', () => star.click(), 'star-off');
    expect.soft(a.trace.filter((t) => t.startsWith('star-')), 'unstar: one owner').toEqual(['star-off button']);
    await expect(page.locator('#rf-motion-layer > *')).toHaveCount(0);

    // A covered star gets the pop and no particles ('s' stars the open article).
    await rows(page).nth(3).click();
    await expect(page.locator('#article-detail article')).toHaveCount(1);
    await expect(rows(page).nth(3)).toHaveAttribute('data-is-read', 'true');
    await rest(page);
    await star.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const cover = document.createElement('div');
      cover.id = 'e2e-cover';
      Object.assign(cover.style, { position: 'fixed', left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px`, zIndex: '9999' });
      document.body.appendChild(cover);
    });
    const covered = await star.boundingBox();
    a = await action(page, 'covered star', () => page.keyboard.press('s'), 'star-on');
    // The open article has two stars of its own (they may burst): each of the three
    // controls on screen pops once, and the covered row star gets no particles.
    const popped = await page.evaluate(() => window.RFMotion.trace.filter((r) => r.name === 'star-on').map((r) => {
      const t = r.target;
      const box = t.getBoundingClientRect();
      const kind = ['data-header-star', 'data-bottom-star'].find((a) => t.hasAttribute(a))
        || (t.hasAttribute('data-star-btn') ? t.closest('.article-row')?.id : t.outerHTML.slice(0, 80));
      return { kind, shown: t.checkVisibility() && box.width > 0 && box.height > 0 };
    }));
    expect.soft(popped.map((p) => p.kind).sort(), 'covered star: one pop per control').toEqual(['data-bottom-star', 'data-header-star', rowId].sort());
    expect.soft(popped.filter((p) => !p.shown), 'covered star: nothing hidden pops').toEqual([]);
    expect.soft(a.anims.filter((x) => x.tag === 'span' && x.style.left
      && Math.abs(parseFloat(x.style.left) - (covered.x + covered.width / 2)) < 4
      && Math.abs(parseFloat(x.style.top) - (covered.y + covered.height / 2)) < 4), 'covered star: no particles on it').toEqual([]);
    await page.locator('#e2e-cover').evaluate((el) => el.remove());
    await action(page, 'unstar by key', () => page.keyboard.press('s'), 'star-off');

    // Read: opening an unread row marks it read: one dot, each changed counter once.
    const unread = rows(page).nth(5);
    await expect(unread).toHaveAttribute('data-is-read', 'false');
    a = await action(page, 'read by opening', () => unread.click(), 'read-dot');
    expect.soft(a.trace.filter((t) => t.startsWith('read-dot')).length, 'read: one dot').toBe(1);
    await expect.poll(() => presets(page).then((p) => p.filter((t) => t.startsWith('count-pop')).length), { timeout: 5_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(500); // the sidebar refresh that follows
    await rest(page);
    const pops = await page.evaluate(() => {
      const per = new Map();
      for (const r of window.RFMotion.trace) if (r.name === 'count-pop') per.set(r.target, (per.get(r.target) || 0) + 1);
      return [...per].map(([el, n]) => `${el.closest('[id]')?.id}: ${n}`);
    });
    expect.soft(pops.filter((p) => !p.endsWith(': 1')), `one change, one pop (${pops})`).toEqual([]);

    a = await action(page, 'unread by key', () => page.keyboard.press('m'), 'read-dot');
    expect.soft(a.trace.filter((t) => t.startsWith('read-dot')).length, 'unread: one dot').toBe(1);
    allAlive(a.anims, 'unread');

    // Archive: one pop on the indicator, one on each visible archive control, no FLIP.
    const toolbar = page.locator('#article-detail [data-article-toolbar]');
    a = await action(page, 'archive', () => toolbar.locator('[data-header-archive]').click(), 'pop ');
    const popsA = a.trace.filter((t) => t.startsWith('pop '));
    expect.soft(popsA.length, `archive pops ${popsA}`).toBeGreaterThan(0);
    expect.soft(a.anims.some((x) => x.row && 'scale' in x.frames && x.frames.scale[0] !== '1' && x.tag !== 'div'), 'archive: the indicator pops').toBe(true);
    expect.soft(a.trace.filter((t) => t.startsWith('flip')), 'archive: no flip').toEqual([]);
    allAlive(a.anims, 'archive');

    // j / k: the new article fades in, the cursor row flashes and drops the class.
    await rest(page);
    await page.evaluate(() => {
      window.__flash = [];
      const t = () => performance.now();
      document.addEventListener('animationend', (e) => { if (e.animationName === 'rf-flash') window.__flash.push({ end: t(), id: e.target.id }); }, true);
      // Bubble phase: runs after the layer's listener on the element itself.
      document.addEventListener('animationend', (e) => {
        if (e.animationName === 'rf-flash') window.__flash.push({ after: t(), id: e.target.id, gone: !e.target.classList.contains('rf-flash') });
      });
      new MutationObserver((records) => records.forEach((r) => {
        const had = /\brf-flash\b/.test(r.oldValue || '');
        const has = r.target.classList.contains('rf-flash');
        if (had !== has) window.__flash.push({ [has ? 'on' : 'off']: t(), id: r.target.id });
      })).observe(document.getElementById('article-list'), { subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true });
    });
    for (const key of ['j', 'k']) {
      await page.evaluate(() => { window.__flash.length = 0; });
      a = await action(page, key, () => page.keyboard.press(key), 'fade-up-short article');
      expect.soft(a.trace.filter((t) => t.startsWith('fade-up-short article')).length, `${key}: one article entrance`).toBe(1);
      expect.soft(a.trace.filter((t) => t.startsWith('flash div')).length, `${key}: one flash`).toBe(1);
      await expect.poll(() => page.evaluate(() => window.__flash.some((f) => f.off))).toBe(true);
      await expect.poll(() => page.evaluate(() => window.__flash.some((f) => f.after)),
        { message: `${key}: animationend rf-flash` }).toBe(true);
      const flash = await page.evaluate(() => window.__flash);
      const after = flash.find((f) => f.after);
      expect.soft(after.gone, `${key}: removed by the time animationend has passed the element`).toBe(true);
      // Restarting the class writes the attribute twice, so 'on' may be logged twice.
      const order = flash.filter((f) => f.id === after.id).map((f) => ['on', 'end', 'off'].find((k) => k in f))
        .filter((k, i, all) => k && k !== all[i - 1]);
      expect.soft(order, `${key}: removed on animationend ${JSON.stringify(flash)}`).toEqual(['on', 'end', 'off']);
      allAlive(a.anims, key);
    }

    // Mark all: the wave over at most 12 dots, 15 ms apart, and the counters pop.
    await feedLink(page).click();
    await rest(page);
    a = await action(page, 'mark all', () => page.locator('#article-list [data-list-header] [data-action="mark-all-read"]').click(), 'mark-all-wave');
    expect.soft(a.count(`mark-all-wave ${LIST}`), 'mark all: one wave').toBe(1);
    expect.soft(a.trace.filter((t) => t.startsWith('count-pop')).length, 'mark all: counters pop').toBeGreaterThan(0);
    const dots = a.anims.filter((x) => x.cls.includes('rf-unread-dot'));
    expect.soft(dots.length, 'wave: dots').toBeGreaterThan(0);
    const waveDots = dots.filter((x) => x.duration === 125 && x.delay % 15 === 0);
    expect.soft(Math.max(...waveDots.map((x) => x.delay + x.duration)), 'wave within 300 ms').toBeLessThanOrEqual(300);
    allAlive(dots, 'wave');

    // Saved: removing the open article drops its row, the next one slides up and the
    // empty panel fades in.
    await viewLink(page, '?saved_only=true').click();
    await rest(page);
    await expect(rows(page)).toHaveCount(2);
    await rows(page).first().click();
    await expect(page.locator('#article-detail article')).toHaveCount(1);
    await rest(page);
    await page.waitForTimeout(700); // the mark-read timer of the open article
    const unsave = unsaveButton(page);
    await expect(unsave).toBeVisible();
    const secondId = await rows(page).nth(1).getAttribute('id');
    a = await action(page, 'saved removal', () => unsave.click(), 'flip');
    await expect(rows(page)).toHaveCount(1);
    expect.soft(a.count(`flip div#${secondId}.article-row`), 'saved: the next row flips').toBe(1);
    expect.soft(a.trace.filter((t) => t === 'fade-up div').length, 'saved: the empty state fades up').toBe(1);
    allAlive(a.anims, 'saved removal');
    expect((await recorded(page)).errors).toEqual([]);
  });

  test('motion e2e: input is never blocked', async ({ page }) => {
    await reader(page);
    await page.evaluate(() => {
      window.__clicks = [];
      window.addEventListener('click', () => window.__clicks.push(window.RFMotion.activeCount()), true);
    });
    // Clicks where `pick` points, as soon as the new view's cascade is running.
    const during = async (link, pick) => {
      await rest(page);
      await rows(page).first().evaluate((el) => { window.__oldRow = el; });
      // The watch starts before the click: on a loaded host click() can resolve after
      // the cascade has already ended (WebKit, 2026-11-28).
      const running = page.waitForFunction((sel) => {
        const list = [...document.querySelectorAll('#article-list > .article-row')];
        if (!list.length || list[0] === window.__oldRow || window.RFMotion.activeCount() < 10) return null;
        const el = sel.star ? list[sel.n].querySelector('[data-star-btn]') : list[sel.n].querySelector('[data-article-title]');
        const r = el.getBoundingClientRect();
        return { x: r.x + Math.min(r.width / 2, 40), y: r.y + r.height / 2, id: list[sel.n].dataset.articleId };
      }, pick, { polling: 'raf' }).then((h) => h.jsonValue());
      const clicked = link.click();
      const at = await running;
      await page.mouse.click(at.x, at.y);
      await clicked;
      expect(await page.evaluate(() => window.__clicks.at(-1)), 'clicked while the cascade ran').toBeGreaterThan(0);
      return at.id;
    };
    const second = await during(feedLink(page), { n: 1 });
    // The article marks itself read 500 ms after it opens, and the sidebar is swapped
    // after that answer: a press on a sidebar link across that swap is lost with the old
    // link. The row is marked first, so wait for the sidebar's answer too; rest() in
    // during() then waits for its swap.
    const sidebar = page.waitForResponse((r) => r.url().includes('/htmx/sidebar'));
    await expect(page.locator(`#article-detail article[data-article-id="${second}"]`)).toHaveCount(1);
    await expect(page.locator(`#article-row-${second}`)).toHaveAttribute('data-is-read', 'true');
    await (await sidebar).finished();

    const starred = await during(feedLink(page), { n: 7, star: true });
    const star = page.locator(`#article-row-${starred} [data-star-btn]`);
    await expect(star).toHaveAttribute('title', 'Remove star');
    await rest(page);
    await expect(star).toHaveAttribute('title', 'Remove star');

    // Saved removal: the row is gone in the task of the answer, while its neighbour is
    // still sliding.
    await viewLink(page, '?saved_only=true').click();
    await rest(page);
    await rows(page).first().click();
    await expect(page.locator('#article-detail article')).toHaveCount(1);
    await rest(page);
    const firstId = await rows(page).first().getAttribute('id');
    await page.evaluate((id) => {
      document.addEventListener('savedArticleRemoved', () => queueMicrotask(() => {
        window.__removal = { gone: !document.getElementById(id), flying: window.RFMotion.activeCount() };
      }), true);
    }, firstId);
    await unsaveButton(page).click();
    const removal = await page.waitForFunction(() => window.__removal).then((h) => h.jsonValue());
    expect(removal.gone, JSON.stringify(removal)).toBe(true);
    expect((await recorded(page)).errors).toEqual([]);
  });

  test('motion e2e: lists and FLIP leave no trace', async ({ page }) => {
    await reader(page);
    // Row 13 (past the cascade cap, in view) becomes read.
    const far = rows(page).nth(12);
    await far.click();
    await expect(far).toHaveAttribute('data-is-read', 'true');
    const farId = await far.getAttribute('id');
    const nearId = await rows(page).nth(1).getAttribute('id'); // read by the seed
    await rest(page);
    // Another article is opened after it: the open article's row is not dimmed.
    await rows(page).nth(15).click();
    await expect(page.locator(`#article-detail article[data-article-id="${await rows(page).nth(15).getAttribute('data-article-id')}"]`)).toHaveCount(1);
    await rest(page);
    await page.mouse.move(1300, 600);

    const state = (id) => inlineState(page.locator(`#${id}`));
    await feedLink(page).click();
    await rest(page);
    await expect(page.locator(`#${farId}`)).toHaveAttribute('data-is-read', 'true');
    await page.waitForTimeout(400); // any transition a finished animation would start
    await clearRecorded(page);
    await clearTrace(page);
    await feedLink(page).click();
    await expect.poll(() => presets(page)).toContain('list-enter section#article-list');
    await rest(page);
    await page.waitForTimeout(400);
    const entered = await recorded(page);
    expect(entered.anims.some((x) => x.id === farId), 'the far row was held').toBe(true);
    expect(entered.runs.filter((r) => r.cls.includes('article-row')), 'no opacity transition on a row after list-enter').toEqual([]);
    const fresh = { near: await state(nearId), far: await state(farId) };
    for (const [k, v] of Object.entries(fresh)) {
      expect([v.opacity, v.translate, v.scale, v.computed.opacity], k).toEqual(['', '', '', '0.75']);
    }

    // FLIP: the Saved view's second row slides up.
    await viewLink(page, '?saved_only=true').click();
    await rest(page);
    await rows(page).nth(1).click(); // read it, so the survivor is a read row
    await rest(page);
    await page.waitForTimeout(700);
    const survivor = await rows(page).nth(1).getAttribute('id');
    await rows(page).first().click();
    await rest(page);
    await page.waitForTimeout(700);
    await page.mouse.move(1300, 600);
    const flipBefore = await state(survivor);
    await clearRecorded(page);
    await unsaveButton(page).click();
    await expect.poll(() => presets(page).then((p) => p.join('\n'))).toContain(`flip div#${survivor}.article-row`);
    await rest(page);
    await page.waitForTimeout(400);
    expect((await recorded(page)).runs.filter((r) => r.id === survivor), 'no opacity transition after FLIP').toEqual([]);
    expect(await state(survivor)).toEqual(flipBefore);

    // A native cancel() of everything in the middle of a cascade leaves nothing.
    await rest(page);
    await rows(page).first().evaluate((el) => { window.__oldRow = el; });
    await feedLink(page).click();
    await page.waitForFunction(() => {
      const first = document.querySelector('#article-list > .article-row');
      if (!first || first === window.__oldRow || window.RFMotion.activeCount() < 10) return false;
      document.getAnimations().forEach((x) => x.cancel());
      return true;
    }, null, { polling: 'raf' });
    await rest(page);
    expect(await page.evaluate(() => window.RFMotion.activeCount())).toBe(0);
    expect(await rows(page).evaluateAll((els) => els.filter((el) => el.style.opacity || el.style.translate || el.style.scale).map((el) => `${el.id} ${el.getAttribute('style')}`))).toEqual([]);
    await expect(page.locator('#rf-motion-layer > *')).toHaveCount(0);
    expect((await recorded(page)).errors).toEqual([]);
  });

  test('motion e2e: a long list animates at most 10 rows', async ({ page, browserName }, testInfo) => {
    await login(page, s.motion.email, s.password);
    await page.goto('/settings/reading');
    await page.locator('#reading-form [name="articles_per_page"]').fill('200');
    await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/settings/reading/save')),
      page.locator('#reading-form button[type="submit"]').click(),
    ]);
    await page.goto('/app');
    await expect.poll(() => rows(page).count()).toBeGreaterThan(150);
    await rest(page);
    await page.evaluate(() => {
      window.__long = [];
      if (!PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) return;
      new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push({
        duration: e.duration, scripts: e.scripts.map((x) => ({ url: x.sourceURL, fn: x.sourceFunctionName, ms: x.duration, forced: x.forcedStyleAndLayoutDuration })),
      }))).observe({ type: 'long-animation-frame' });
    });
    await clearRecorded(page);
    await feedLink(page).click();
    await expect.poll(() => presets(page)).toContain('list-enter section#article-list');
    const running = await page.evaluate(() => new Set(document.getAnimations()
      .filter((a) => a.effect?.target?.classList?.contains('article-row') && a.effect.getKeyframes().some((k) => 'translate' in k))
      .map((a) => a.effect.target)).size);
    expect(running).toBeLessThanOrEqual(10);
    await rest(page);
    await page.waitForTimeout(500);
    expect((await presets(page)).filter((t) => t.startsWith('list-enter'))).toHaveLength(1);
    expect(await rows(page).count()).toBeGreaterThan(150);
    const long = await page.evaluate(() => window.__long);
    testInfo.annotations.push({ type: `long frames (${browserName})`, description: JSON.stringify(long) });
    console.log(`long frames, 200 rows: ${JSON.stringify(long)}`);
    const ours = long.flatMap((e) => e.scripts).filter((x) => /motion(-presets)?\.js/.test(x.url) && x.ms > 50);
    expect(ours, 'long scripts of the motion layer').toEqual([]);
  });

  // Frame 0 of a hovered swatch's press is its resting hover scale, in both engines.
  test('motion e2e: a press on a hovered label swatch starts from its hover scale', async ({ page }) => {
    await login(page, s.alice.email, s.password);
    await page.goto('/settings/labels');
    const swatch = page.locator('.color-swatch:visible').nth(2);
    await swatch.hover();
    await expect.poll(() => swatch.evaluate((el) => getComputedStyle(el).scale)).toBe('1.1');
    await idle(page);
    await clearTrace(page);
    await page.mouse.down();
    const down = await page.evaluate(() => window.__presses.at(-1));
    await page.mouse.up();
    expect(down.animations, JSON.stringify(down)).toHaveLength(1);
    const [first, dip, last] = down.animations[0].scale;
    expect(Number(first)).toBeCloseTo(1.1, 3);
    expect(Number(dip)).toBeLessThan(1.1);
    expect(Number(dip)).toBeGreaterThan(1);
    expect(Number(last)).toBeCloseTo(1.1, 3);
    await idle(page);
    expect(await swatch.evaluate((el) => el.style.scale)).toBe('');
  });

  // What an AI block does between its swap and its entrance: busy-in holds the spinner
  // unseen from the first frame, and a finished block does not show before it fades.
  // (No worker here: WebKit hands page.route() none of a controlled page's requests.)
  test.describe('AI blocks', () => {
    test.use({ serviceWorkers: 'block' });
    test('motion e2e: the AI spinner and the finished block never flash before they fade in', async ({ page }) => {
      await reader(page);
      await rows(page).first().click();
      await expect(page.locator('#article-detail article')).toHaveCount(1);
      await rest(page);
      const id = await rows(page).first().getAttribute('data-article-id');
      const block = `ai-summary-${id}`;
      let answers = 0;
      await page.route(`**/htmx/articles/${id}/ai-summary/poll`, (route) => {
        answers += 1;
        const body = answers === 1
          ? `<div id="${block}" hx-get="/htmx/articles/${id}/ai-summary/poll" hx-trigger="every 1s" hx-swap="outerHTML" class="flex items-center gap-2 text-sm py-2">Generating</div>`
          : `<div id="${block}" class="text-sm py-2">Done summary</div>`;
        return route.fulfill({ contentType: 'text/html', body });
      });
      // The seed never finishes an AI job, so the block and its poll are put in by hand.
      await page.evaluate((b) => {
        let el = document.getElementById(b);
        if (!el) {
          el = document.createElement('div');
          el.id = b;
          document.querySelector('#article-detail article').prepend(el);
        }
        el.textContent = 'Old';
        window.__ai = [];
        const t0 = performance.now();
        const step = () => {
          const now = document.getElementById(b);
          if (now) window.__ai.push({ text: now.textContent.trim(), opacity: Number(getComputedStyle(now).opacity) });
          if (performance.now() - t0 < 3500) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
        document.dispatchEvent(new CustomEvent('summaryStarted', { detail: { id: Number(b.split('-').pop()) } }));
      }, block);
      await expect(page.locator(`#${block}`)).toHaveText('Done summary', { timeout: 6_000 });
      await page.waitForTimeout(2500);
      const samples = await page.evaluate(() => window.__ai);
      const seq = (text) => samples.filter((x) => x.text === text).map((x) => x.opacity);
      expect((await presets(page)).filter((t) => /^(busy-in|fade-up) /.test(t))).toEqual([`busy-in div#${block}`, `fade-up div#${block}`]);
      for (const text of ['Generating', 'Done summary']) {
        const o = seq(text);
        expect.soft(o.at(-1), `${text} ends visible`).toBe(1);
        expectNoFlash(o, text);
      }
    });
  });
});

// Opacity per frame of a block from its first frame on: it comes in below full and only
// gets more visible. A frame at full before the entrance hid it would break both.
function expectNoFlash(o, what) {
  expect.soft(o[0], `${what}: the first frame is not yet at full (${o.slice(0, 20)})`).toBeLessThan(1);
  expect.soft(o.filter((v, i) => i && v < o[i - 1] - 0.001), `${what}: frames less visible than the one before (${o.slice(0, 20)})`).toEqual([]);
}

// ---- stage 2, two columns: the inline article ------------------------------------------

test.describe('stage 2, two columns', () => {
  test.use({ viewport: { width: 900, height: 900 } });

  test('motion e2e: the inline article fades up without showing first', async ({ page }) => {
    await login(page, s.motion.email, s.password);
    await page.goto('/app');
    expect(await page.evaluate(() => document.documentElement.dataset.layout)).toBe('2');
    const row = page.locator('#article-list > .article-row').nth(1);
    await expect(row).toBeVisible();
    await settled(page);
    await idle(page);
    await clearTrace(page);
    await page.evaluate(() => {
      window.__inline = [];
      const t0 = performance.now();
      const step = () => {
        const a = document.querySelector('#inline-article-detail-content article');
        if (a) window.__inline.push(Number(getComputedStyle(a).opacity));
        if (performance.now() - t0 < 2500) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    await row.locator('[data-article-title]').click();
    await expect.poll(() => presets(page).then((p) => p.join('\n'))).toContain('fade-up article');
    await page.waitForTimeout(700);
    const o = await page.evaluate(() => window.__inline);
    expect(o.at(-1)).toBe(1);
    expectNoFlash(o, 'inline article');
  });
});

// ---- stage 2, touch: the swipe (CDP, Chromium only) -----------------------------------

test.describe('stage 2, touch', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test.skip(({ browserName }) => browserName !== 'chromium', 'touch swipe goes through CDP (Chromium only)');
  test.beforeEach(async ({ page }) => { await page.addInitScript(recorder); });

  async function phone(page) {
    await login(page, s.motion.email, s.password);
    await page.goto('/app');
    const row = page.locator('#article-list > .article-row').nth(2);
    await expect(row).toBeVisible();
    await settled(page);
    await idle(page);
    const b = await row.boundingBox();
    return { row, id: await row.getAttribute('id'), at: { x: Math.round(b.x + 40), y: Math.round(b.y + b.height / 2) } };
  }

  test('motion e2e: a swipe answers with swipe-commit past the threshold and swipe-snap on release', async ({ page }) => {
    const { row, id, at } = await phone(page);
    const cdp = await page.context().newCDPSession(page);
    await clearRecorded(page);
    // Short of the threshold: only the way back.
    await touchDrag(cdp, at, 60);
    await expect.poll(() => presets(page)).toEqual([`swipe-snap div#${id}.article-row`]);
    await idle(page);
    await clearRecorded(page);
    await touchDrag(cdp, at, 160);
    await expect(row.locator('[data-star-btn]')).toHaveAttribute('title', 'Remove star');
    await settled(page);
    await idle(page);
    const trace = (await presets(page)).filter((t) => /^(swipe|star)/.test(t));
    // The star's play waits for app.js's redraw in a microtask, so it may start after
    // the snap: the set and the first entry are what the design fixes.
    expect(trace[0], JSON.stringify(trace)).toBe('swipe-commit button');
    expect([...trace].sort()).toEqual(['star-on button', `swipe-snap div#${id}.article-row`, 'swipe-commit button'].sort());
    expect(await row.evaluate((el) => [el.style.transform, el.style.translate])).toEqual(['', '']);
    await expect(page.locator('#rf-motion-layer > *')).toHaveCount(0);
    expect((await recorded(page)).errors).toEqual([]);
  });

  test('motion e2e: a swipe interrupted during its snap leaves no translate', async ({ page }) => {
    const { row, at: edge } = await phone(page);
    // Mid-row: the row is still under this point while it slides back.
    const at = { x: edge.x + 160, y: edge.y };
    const cdp = await page.context().newCDPSession(page);
    await row.evaluate((el) => {
      window.__downs = [];
      el.addEventListener('pointerdown', () => queueMicrotask(() => window.__downs.push({
        before: window.__snapping, translate: getComputedStyle(el).translate, inline: el.style.translate,
      })));
      window.addEventListener('pointerdown', () => {
        window.__snapping = el.getAnimations().some((a) => a.playState === 'running' && a.effect.getKeyframes().some((k) => 'translate' in k));
      }, true);
    });
    await touchDrag(cdp, at, 70);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    await expect.poll(() => page.evaluate(() => window.__downs.length)).toBe(2);
    const down = await page.evaluate(() => window.__downs.at(-1));
    expect(down.before, `the snap was running: ${JSON.stringify(down)}`).toBe(true);
    expect(['none', '0px'], JSON.stringify(down)).toContain(down.translate);
    expect(down.inline).toBe('');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await settled(page);
    await idle(page);
    expect(await row.evaluate((el) => [el.style.transform, el.style.translate, getComputedStyle(el).translate])).toEqual(['', '', 'none']);
  });

  test('motion e2e: the bottom-bar star peaks inside the full-screen article, its particles above it', async ({ page }) => {
    const { row } = await phone(page);
    await row.tap();
    await expect(page.locator('html')).toHaveClass(/mobile-detail-open/);
    await settled(page);
    await idle(page);
    const star = page.locator('#article-detail .article-bottom-bar [data-bottom-star]');
    await expect(star).toBeVisible();
    await page.waitForTimeout(400);
    await clearRecorded(page);
    await star.tap();
    await expect.poll(() => presets(page)).toContain('star-on button');
    const layer = await page.evaluate(() => {
      const l = document.getElementById('rf-motion-layer');
      return l && { spans: l.children.length, z: getComputedStyle(l).zIndex, detail: getComputedStyle(document.getElementById('article-detail')).zIndex };
    });
    expect(layer?.spans, JSON.stringify(layer)).toBe(6);
    expect(Number(layer.z)).toBeGreaterThan(Number(layer.detail) || 0);
    expect(await clippedAtPeak(star)).toEqual([]);
    await settled(page);
    await idle(page);
    await expect(page.locator('#rf-motion-layer > *')).toHaveCount(0);
  });
});

// The ancestors that cut their overflow and would cut the element scaled by 1.2.
function clippedAtPeak(locator) {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const dx = r.width * 0.1;
    const dy = r.height * 0.1;
    const out = [];
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      const b = p.getBoundingClientRect();
      if (r.left - dx < b.left || r.right + dx > b.right || r.top - dy < b.top || r.bottom + dy > b.bottom) {
        out.push(`${window.__label(p)} cuts ${JSON.stringify({ star: [r.left, r.top, r.right, r.bottom], box: [b.left, b.top, b.right, b.bottom] })}`);
      }
    }
    return out;
  });
}
