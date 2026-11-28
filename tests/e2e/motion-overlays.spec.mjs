// Motion s3 end to end (motion design 2026-11-28, plan s3-T6): every stage-3 action
// answers with its preset on a live element, a closed overlay lets the click through at
// once, panels and restored rows leave nothing behind, and the phone sidebar slides
// without holding input. The recorder (motion-helpers) sees every Element.animate call, so
// a preset in the trace is also checked to have animated something.
import { test, expect } from '@playwright/test';
import { seed, login } from './helpers.mjs';
import { requireE2eDatabaseUrl } from './db-guard.mjs';
import {
  instrument, recorder, clearRecorded, idle, settled, center, inlineState,
  holdExit, clickThrough,
} from './motion-helpers.mjs';
requireE2eDatabaseUrl(); // Reject an unsafe DSN at collection, before seeding.

let s;
test.beforeEach(async ({ page }) => {
  s = seed();
  await page.addInitScript(instrument);
  await page.addInitScript(recorder);
});

// htmx done, the layer idle and every CSS transition or animation that ends has ended.
async function rest(page) {
  await settled(page);
  await idle(page);
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'
    || a.effect.getComputedTiming().endTime === Infinity || a.animationName === 'dialog-scroll-lock'));
}

// The preset is in the trace on an element matching `on`, and an animation of it ran on
// that element or inside it: still alive a frame later, or played to its end there.
async function expectPlayed(page, name, on, { animated = on } = {}) {
  await expect.poll(() => page.evaluate(({ name, on }) => window.RFMotion.trace
    .some((r) => r.name === name && r.target.matches(on)), { name, on }), { message: `${name} on ${on}` }).toBe(true);
  if (!animated) return;
  await expect.poll(() => page.evaluate((sel) => window.__rec.anims.filter((a) => a.el.closest(sel)).map((a) => a.alive || a.finished), animated),
    { message: `${name}: a live animation on ${animated}` }).toContain(true);
}

const openPalette = async (page) => {
  await page.keyboard.press('Control+k');
  await expect(page.locator('#rf-palette')).toHaveJSProperty('open', true);
};
const openSidebar = (page) => page.locator('#tab-bar [data-action="toggle-sidebar-pin"]').click();
const sourceSheet = '#rf-source-sheet';
const addSource = (page) => page.locator('main').getByRole('link', { name: 'Add source' }).first();

// ---- 1. every stage-3 action answers ---------------------------------------------------

test('motion overlays e2e: each stage-3 action answers with its preset', async ({ page }) => {
  await login(page, s.alice.email, s.password);
  await page.goto('/app');
  const step = async (act) => {
    await rest(page);
    await clearRecorded(page);
    await act();
  };

  await step(async () => { await page.locator('body').focus(); await page.keyboard.press('?'); });
  await expectPlayed(page, 'panel-in', '#shortcuts-dialog > *');
  await page.keyboard.press('Escape');

  await step(() => openPalette(page));
  await expectPlayed(page, 'panel-in', '#rf-palette > .command');
  await step(() => page.keyboard.type('ke'));
  await expectPlayed(page, 'list-enter', '#rf-palette-results');
  await page.keyboard.press('Escape');
  await expect(page.locator('#rf-palette')).toHaveJSProperty('open', false);

  for (const menu of ['account-menu', 'list-view-menu']) {
    await step(() => page.locator(`#${menu}-trigger`).click());
    await expectPlayed(page, 'menu-in', `#${menu}-menu`);
    await page.keyboard.press('Escape');
    await expect(page.locator(`#${menu}-popover`)).toBeHidden();
  }

  await step(() => page.locator('[data-action="mark-all-read"]:visible').first().click());
  await expectPlayed(page, 'toast-in', '#toaster > .toast');

  await rest(page);
  await openPalette(page);
  await step(() => page.locator('#rf-palette [data-rf-palette-advanced]').click());
  await expectPlayed(page, 'panel-in', '#search-modal-content');
  await page.locator('#search-modal-overlay [data-action="close-search"]').first().click({ position: { x: 5, y: 5 } });
  await expect(page.locator('#search-modal-overlay')).toBeHidden();

  await page.locator(`#article-row-${s.articles.w1.id}`).click();
  await expect(page.locator(`#article-detail article[data-article-id="${s.articles.w1.id}"]`)).toHaveCount(1);
  await expect(page.locator(`#article-row-${s.articles.w1.id}`)).toHaveAttribute('data-is-read', 'true');
  await step(() => page.keyboard.press('t'));
  await expectPlayed(page, 'pop', '#label-picker');
  await page.keyboard.press('Escape');

  await page.goto('/sources/add');
  await step(() => page.locator('details > summary', { hasText: 'Advanced' }).click());
  await expectPlayed(page, 'fade-up-short', 'details > summary ~ *');

  // The motion user's three labels.
  await page.context().clearCookies();
  await login(page, s.motion.email, s.password);
  await page.goto('/sources');
  await step(() => addSource(page).click());
  await expectPlayed(page, 'panel-in', `${sourceSheet} > *`);
  await page.keyboard.press('Escape');

  await page.goto('/settings/labels');
  const [first, second, third] = s.motion.labels.map((id) => `[data-rf-delete-key="label:${id}"]`);
  await step(() => page.locator(`[data-rf-delete="label:${s.motion.labels[0]}"]`).click());
  await expect(page.locator(first)).toBeHidden();
  await expectPlayed(page, 'flip', second);
  await expectPlayed(page, 'flip', third);
  await expectPlayed(page, 'toast-in', '#toaster > .toast');
  await rest(page);
  await page.evaluate(() => {
    window.__flashed = [];
    document.addEventListener('animationstart', (e) => {
      if (e.animationName === 'rf-flash') window.__flashed.push(e.target.getAttribute('data-rf-delete-key'));
    }, true);
  });
  await step(() => page.locator('#toaster .toast button', { hasText: 'Undo' }).click());
  await expect(page.locator(first)).toBeVisible();
  await expectPlayed(page, 'fade-up', first);
  await expectPlayed(page, 'flash', first, { animated: null });
  await expect.poll(() => page.evaluate(() => window.__flashed)).toEqual([`label:${s.motion.labels[0]}`]);

  // The phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app');
  await expect(page.locator('html')).toHaveAttribute('data-bucket', 'small');
  await step(() => openSidebar(page));
  await expectPlayed(page, 'sidebar-sheet', '#sidebar');

  expect(await page.evaluate(() => window.__rec.errors)).toEqual([]);
});

// ---- 2. closing overlays ---------------------------------------------------------------

test('motion overlays e2e: closed overlays let the click through at once', async ({ page, browserName }) => {
  await login(page, s.motion.email, s.password);
  await page.goto('/sources');
  const sheet = page.locator(sourceSheet);
  const trigger = addSource(page);
  const rate = Number(process.env.RF_E2E_CPU_THROTTLE || 0);
  const cdp = rate && browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  const throttle = async (r) => { if (cdp) await cdp.send('Emulation.setCPUThrottlingRate', { rate: r }); };

  const openSheet = async () => {
    await rest(page);
    await trigger.click();
    await expect(sheet).toHaveJSProperty('open', true);
    await expect(sheet.locator('#feed-url-input')).toBeVisible();
    await rest(page);
    // What the sheet is at the very change that closes it (the same task's microtask).
    await sheet.evaluate((el) => {
      window.__atClose = null;
      new MutationObserver((_, o) => {
        if (el.open) return;
        o.disconnect();
        window.__atClose = { modal: el.matches(':modal'), closing: el.hasAttribute('data-closing') };
      }).observe(el, { attributes: true, attributeFilter: ['open'] });
    });
    return center(sheet.locator('> *').first());
  };
  const ways = {
    'data-rf-close': () => sheet.locator('[data-rf-close]').click(),
    Escape: () => page.keyboard.press('Escape'),
    backdrop: () => page.mouse.click(30, 300),
  };
  const behind = (point) => page.evaluate(({ x, y, sel }) => {
    const hit = document.elementFromPoint(x, y);
    return !!hit && !hit.closest(sel);
  }, { ...point, sel: sourceSheet });
  const held = {};
  for (const [way, close] of Object.entries(ways)) {
    // As it comes: focus returns to the opener on the real close event, and a click 30 ms
    // later lands behind.
    let point = await openSheet();
    await close();
    await expect(sheet).toHaveJSProperty('open', false);
    expect(await page.evaluate(() => window.__atClose), way).toEqual({ modal: false, closing: false });
    await expect(trigger, `${way}: focus back on the opener`).toBeFocused();
    await page.waitForTimeout(30);
    expect(await behind(point), way).toBe(true);
    const plain = await clickThrough(page, point, sourceSheet);
    expect(plain.inside, `${way}: ${JSON.stringify(plain)}`).toBe(false);

    // With the exit held, so that no load can race it.
    point = await openSheet();
    await throttle(rate);
    const release = await holdExit(page, sourceSheet, 'open');
    await close();
    expect(await behind(point), `${way}, held`).toBe(true);
    const click = await clickThrough(page, point, sourceSheet);
    held[way] = { click, exit: await release() };
    await throttle(1);
    const what = `${way}: ${JSON.stringify(held[way])}`;
    expect(click.inside, what).toBe(false);
    // WebKit runs no exit on a closing <dialog>: there is nothing to hold there.
    if (browserName === 'chromium') {
      expect(held[way].exit.filter((h) => h.own).length, what).toBeGreaterThan(0);
      expect(click.exiting, what).toBe(true);
    }
    for (const h of held[way].exit) expect(h.duration, what).toBeLessThanOrEqual(165);
  }

  // The control, so that the check can fail: a close() that waits, as Basecoat's drawer
  // wrapper did, keeps the sheet modal and the click lands in it. A pointer-events
  // override cannot serve: no engine hit-tests a closed dialog on its way out (Chrome,
  // checked with `pointer-events: auto !important` on this sheet).
  const point = await openSheet();
  await sheet.evaluate((el) => { el.close = () => { window.__closeLate = () => HTMLDialogElement.prototype.close.call(el); }; });
  await sheet.locator('[data-rf-close]').click();
  const control = await clickThrough(page, point, sourceSheet);
  expect(control.inside, `control: ${JSON.stringify(control)}`).toBe(true);
  expect(await sheet.evaluate((el) => el.matches(':modal'))).toBe(true);
  await sheet.evaluate(() => window.__closeLate());

  // The shortcuts dialog and the account menu, held the same way.
  await page.goto('/app');
  const others = {
    '#shortcuts-dialog': {
      attr: 'open',
      open: async () => { await page.locator('body').focus(); await page.keyboard.press('?'); await expect(page.locator('#shortcuts-dialog')).toHaveJSProperty('open', true); },
      panel: '#shortcuts-dialog > *',
    },
    '#account-menu-popover': {
      attr: 'aria-hidden',
      open: () => page.locator('#account-menu-trigger').click(),
      panel: '#account-menu-popover [role=menuitem]',
    },
  };
  for (const [selector, { attr, open, panel }] of Object.entries(others)) {
    await rest(page);
    await open();
    await expect(page.locator(panel).first()).toBeVisible();
    await rest(page);
    const spot = await center(page.locator(panel).first());
    await throttle(rate);
    const release = await holdExit(page, selector, attr);
    await page.keyboard.press('Escape');
    const click = await clickThrough(page, spot, selector);
    held[selector] = { click, exit: await release() };
    await throttle(1);
    const what = `${selector}: ${JSON.stringify(held[selector])}`;
    expect(click.inside, what).toBe(false);
    if (browserName === 'chromium' || attr === 'aria-hidden') {
      expect(held[selector].exit.filter((h) => h.own).length, what).toBeGreaterThan(0);
      expect(click.exiting, what).toBe(true);
    }
    for (const h of held[selector].exit) expect(h.duration, what).toBeLessThanOrEqual(165);
  }
  const summary = Object.fromEntries(Object.entries(held).map(([k, v]) => [k, v.exit.map((h) => `${h.on} ${h.prop} ${h.duration}`)]));
  test.info().annotations.push({ type: `held exits (${browserName})`, description: JSON.stringify(summary) });
  console.log(`held exits (${browserName}): ${JSON.stringify(summary)}`);
  expect(await page.evaluate(() => window.__rec.errors)).toEqual([]);
});

// A touch tap on the backdrop: Basecoat closes the sheet on pointerup, so without a guard
// the tap's compatibility mouse events and click land on what is under the backdrop.
test('motion overlays e2e: a touch tap on a sheet backdrop clicks nothing behind it', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, hasTouch: true, viewport: { width: 900, height: 800 } });
  try {
    const page = await context.newPage();
    await login(page, s.motion.email, s.password);
    await page.goto('/sources');
    const sheet = page.locator(sourceSheet);
    await page.evaluate(() => {
      const probe = document.createElement('button');
      probe.id = 'rf-probe';
      probe.textContent = 'Behind';
      probe.style.cssText = 'position:fixed;left:10px;top:280px;width:80px;height:48px';
      document.querySelector('main').append(probe);
      window.__behind = [];
      for (const type of ['mousedown', 'click']) {
        document.addEventListener(type, (e) => { if (e.target === probe) window.__behind.push(type); }, true);
      }
    });
    const point = await center(page.locator('#rf-probe'));
    const open = async () => {
      await rest(page);
      await addSource(page).tap();
      await expect(sheet).toHaveJSProperty('open', true);
      await expect(sheet.locator('#feed-url-input')).toBeVisible();
      await rest(page);
    };

    await open();
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, point)).toBe('rf-source-sheet');
    await page.touchscreen.tap(point.x, point.y);
    await expect(sheet).toHaveJSProperty('open', false);
    await page.waitForTimeout(500); // compatibility events follow the tap asynchronously
    expect(await page.evaluate(() => window.__behind)).toEqual([]);

    // The control: with the sheet closed the same tap reaches the button.
    await page.touchscreen.tap(point.x, point.y);
    await expect.poll(() => page.evaluate(() => window.__behind)).toEqual(['mousedown', 'click']);

    // Taps inside the sheet still act.
    await open();
    await sheet.locator('#feed-url-input').tap();
    await expect(sheet.locator('#feed-url-input')).toBeFocused();
    await sheet.locator('[data-rf-close]').tap();
    await expect(sheet).toHaveJSProperty('open', false);
  } finally {
    await context.close();
  }
});

// ---- 3. no traces ----------------------------------------------------------------------

test('motion overlays e2e: panels and restored rows leave no trace', async ({ page }) => {
  await login(page, s.motion.email, s.password);
  await page.goto('/app');
  // Every CSS transition that starts on an element, for the whole page life.
  const watchTransitions = () => page.evaluate(() => {
    window.__runs = [];
    document.addEventListener('transitionrun', (e) => window.__runs.push({ el: e.target, prop: e.propertyName }), true);
  });
  const panelCheck = async (panel, open, close) => {
    await rest(page);
    const before = await page.locator(panel).getAttribute('style');
    await clearRecorded(page);
    await page.evaluate(() => { window.__runs.length = 0; });
    await open();
    await expectPlayed(page, 'panel-in', panel);
    await rest(page);
    const seen = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      return {
        scripted: window.__rec.anims.filter((a) => a.el === el).flatMap((a) => Object.keys(a.frames)),
        css: window.__runs.filter((r) => r.el === el).map((r) => r.prop),
      };
    }, panel);
    expect(seen.scripted, `${panel}: ${JSON.stringify(seen)}`).toHaveLength(1);
    expect(['scale', 'translate']).toContain(seen.scripted[0]);
    expect(seen.css.filter((p) => p === 'scale' || p === 'translate'), `${panel}: ${JSON.stringify(seen)}`).toEqual([]);
    expect(await page.locator(panel).getAttribute('style'), panel).toBe(before);
    await close();
  };
  await watchTransitions();
  await panelCheck('#shortcuts-dialog > *',
    async () => { await page.locator('body').focus(); await page.keyboard.press('?'); },
    () => page.keyboard.press('Escape'));
  await panelCheck('#rf-palette > .command', () => openPalette(page), () => page.keyboard.press('Escape'));
  await openPalette(page);
  await panelCheck('#search-modal-content',
    () => page.locator('#rf-palette [data-rf-palette-advanced]').click(),
    () => page.locator('#search-modal-overlay [data-action="close-search"]').first().click({ position: { x: 5, y: 5 } }));

  // A sheet's panel gives panel-in its translate, not its scale.
  await page.goto('/sources');
  await watchTransitions();
  await panelCheck(`${sourceSheet} > *`, async () => {
    await addSource(page).click();
    await expect(page.locator(sourceSheet)).toHaveJSProperty('open', true);
  }, () => page.keyboard.press('Escape'));
  await page.goto('/app');
  await rest(page);

  // A new toast: toast-in only, Basecoat's toast-up keyframes are off.
  await rest(page);
  const toast = await page.evaluate(() => new Promise((resolve) => {
    window.RFToast.show({ msg: 'Motion e2e trace toast', duration: -1 });
    requestAnimationFrame(() => {
      const el = [...document.querySelectorAll('#toaster > .toast')].at(-1);
      resolve(el.getAnimations().map((a) => `${a.constructor.name} ${a.animationName || a.transitionProperty || Object.keys(a.effect.getKeyframes()[0]).join()}`));
    });
  }));
  expect(toast.filter((a) => a.startsWith('Animation')), JSON.stringify(toast)).toHaveLength(2);
  expect(toast.join('|')).not.toContain('toast-up');

  // The label picker: app.js writes its top again once the content is there, during the
  // pop; the engine's revert() must leave that write alone. A low row, so that the first
  // guess (300 px) and the fitted place differ.
  await page.goto('/app');
  await rest(page);
  const rows = page.locator('#article-list > .article-row');
  const low = rows.nth(14);
  await low.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  const id = await low.getAttribute('data-article-id');
  await rest(page);
  await clearRecorded(page);
  await page.evaluate(() => {
    const p = document.getElementById('label-picker');
    window.__tops = [];
    new MutationObserver(() => {
      if (p.style.top && p.style.top !== window.__tops.at(-1)?.top) window.__tops.push({ top: p.style.top, t: performance.now() });
    }).observe(p, { attributes: true, attributeFilter: ['style'] });
  });
  await low.hover();
  await page.locator(`#article-labels-${id} [data-label-trigger]`).first().click();
  await expect(page.locator('#label-picker button').first()).toBeVisible();
  await expectPlayed(page, 'pop', '#label-picker');
  await rest(page);
  await expect.poll(() => page.evaluate(() => window.__tops.length)).toBeGreaterThan(1);
  const picker = await page.evaluate(() => {
    const p = document.getElementById('label-picker');
    const started = window.__rec.anims.find((a) => a.el === p);
    return { tops: window.__tops, started: started.t, duration: started.duration, inline: [p.style.top, p.style.opacity, p.style.scale] };
  });
  const last = picker.tops.at(-1);
  expect(last.t - picker.started, `written during the pop: ${JSON.stringify(picker)}`).toBeLessThan(picker.duration);
  expect(last.top).not.toBe(picker.tops[0].top);
  expect(picker.inline, JSON.stringify(picker)).toEqual([last.top, '', '']);
  await page.keyboard.press('Escape');

  // A restored row, in a list and in a table.
  for (const [path, key] of [['/settings/labels', `label:${s.motion.labels[0]}`], ['/sources', `feed:${s.motion.feeds[0]}`]]) {
    await page.goto(path);
    await rest(page);
    const row = page.locator(`[data-rf-delete-key="${key}"]`);
    const before = await inlineState(row);
    const remove = page.locator(`[data-rf-delete="${key}"]`);
    if (!(await remove.isVisible())) await row.locator('[data-rf-source-menu] > button').click();
    await remove.click();
    await expect(row).toBeHidden();
    await rest(page);
    await clearRecorded(page);
    await page.locator('#toaster .toast button', { hasText: 'Undo' }).click();
    await expect(row).toBeVisible();
    await expectPlayed(page, 'fade-up', `[data-rf-delete-key="${key}"]`);
    await rest(page);
    expect(await row.getAttribute('style') || '', key).toBe('');
    expect(await inlineState(row), key).toEqual(before);
  }
  expect(await page.evaluate(() => window.__rec.errors)).toEqual([]);
});

// ---- 4. the phone sidebar --------------------------------------------------------------

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('motion overlays e2e: the phone sidebar slides in and out without holding input', async ({ page, browserName }) => {
    await login(page, s.motion.email, s.password);
    await page.goto('/app');
    await expect(page.locator('html')).toHaveAttribute('data-sidebar-mode', 'hideable-up');
    await rest(page);
    // Arms for the next change of <html>'s class: after the layer's observer, pauses the
    // sheet's animations and reads where it stands along them.
    const arm = () => page.evaluate(() => {
      window.__slide = null;
      new MutationObserver((_, o) => {
        o.disconnect();
        const el = document.getElementById('sidebar');
        const anims = el.getAnimations();
        anims.forEach((a) => a.pause());
        const xs = [0, 0.25, 0.5, 0.75].map((f) => {
          anims.forEach((a) => { a.currentTime = a.effect.getComputedTiming().duration * f; });
          return Math.round(el.getBoundingClientRect().x);
        });
        window.__slide = {
          kinds: anims.map((a) => `${a.constructor.name} ${a.transitionProperty || ''}`.trim()),
          durations: anims.map((a) => a.effect.getComputedTiming().duration),
          xs, width: Math.round(el.getBoundingClientRect().width), visibility: getComputedStyle(el).visibility,
        };
        window.__play = () => anims.forEach((a) => a.play());
      }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    });
    // Scripted animations only (a CSS transition would outrank them), moving one way.
    const expectSlide = (slide, from, longest) => {
      const what = JSON.stringify(slide);
      expect(slide.kinds.length, what).toBeGreaterThan(0);
      expect(slide.kinds.filter((k) => k !== 'Animation'), what).toEqual([]);
      for (const d of slide.durations) expect(d, what).toBeLessThanOrEqual(longest);
      expect(slide.xs[0], what).toBe(from === 'out' ? -slide.width : 0);
      const way = from === 'out' ? 1 : -1;
      for (let i = 1; i < slide.xs.length; i++) expect((slide.xs[i] - slide.xs[i - 1]) * way, what).toBeGreaterThan(0);
      expect(slide.visibility, what).toBe('visible');
    };

    await clearRecorded(page);
    await arm();
    await openSidebar(page);
    const open = await page.waitForFunction(() => window.__slide).then((h) => h.jsonValue());
    expectSlide(open, 'out', 400);
    await page.evaluate(() => window.__play());
    await expectPlayed(page, 'sidebar-sheet', '#sidebar');
    await rest(page);
    expect(await page.locator('#sidebar').evaluate((el) => el.getBoundingClientRect().x)).toBe(0);

    // Closed by the backdrop, the way out held halfway: a tap where the sheet still is
    // lands on the list.
    await arm();
    await page.mouse.click(370, 400);
    const close = await page.waitForFunction(() => window.__slide).then((h) => h.jsonValue());
    expectSlide(close, 'in', 165);
    const spot = { x: 60, y: 300 };
    await page.evaluate(() => document.getElementById('sidebar').getAnimations().forEach((a) => { a.currentTime = 40; }));
    expect(await page.evaluate(({ x, y }) => {
      const r = document.getElementById('sidebar').getBoundingClientRect();
      return r.right > x && document.elementFromPoint(x, y).closest('#article-list') !== null;
    }, spot), 'the sheet is still over the spot, the list takes the pointer').toBe(true);
    const held = await clickThrough(page, spot, '#sidebar');
    expect(held.inside, JSON.stringify(held)).toBe(false);
    await page.evaluate(() => window.__play());
    await rest(page);

    // As it comes: a tap 30 ms after the close.
    await openSidebar(page);
    await rest(page);
    await page.mouse.click(370, 400);
    await page.waitForTimeout(30);
    const tap = await clickThrough(page, spot, '#sidebar');
    expect(tap.inside, JSON.stringify(tap)).toBe(false);
    expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y).closest('#article-list'), spot)).toBe(true);
    await rest(page);

    for (const sel of ['#sidebar', '#mobile-sidebar-backdrop']) {
      const state = await inlineState(page.locator(sel));
      expect([state.transform, state.opacity, state.longhands.visibility ?? ''], sel).toEqual(['', '', '']);
    }
    await expect(page.locator('#sidebar')).toBeHidden();
    test.info().annotations.push({ type: `sidebar slide (${browserName})`, description: JSON.stringify({ open, close }) });
    expect(await page.evaluate(() => window.__rec.errors)).toEqual([]);
  });
});
