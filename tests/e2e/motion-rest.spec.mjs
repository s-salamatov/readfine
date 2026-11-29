// Motion stage 4 end to end (plan s4-T4): what jsdom cannot see, namely the real CSS
// cascade, real WAAPI, real class animations and revert() in a browser. Every wait is on
// RFMotion.idle(), a held route or a DOM state.
import { test, expect } from '@playwright/test';
import { seed, login } from './helpers.mjs';
import { requireE2eDatabaseUrl } from './db-guard.mjs';
import { instrument, recorder, recorded, clearRecorded, presets, settled, idle } from './motion-helpers.mjs';
requireE2eDatabaseUrl(); // Reject an unsafe DSN at collection, before seeding.

// Tall, so that whatever answers is on screen: the layer plays nothing out of view.
// No worker: WebKit hands page.route() none of the requests of a controlled page.
test.use({ viewport: { width: 1280, height: 2000 }, serviceWorkers: 'block' });

let s;
test.beforeEach(async ({ page }) => {
  s = seed();
  await page.addInitScript(instrument);
  await page.addInitScript(recorder);
});

// The presets started on the element the selector finds now, presses left out.
const playedOn = (page, selector) => page.evaluate((sel) => {
  const el = document.querySelector(sel);
  return window.RFMotion.trace.filter((r) => r.target === el && !r.name.startsWith('press')).map((r) => r.name);
}, selector);

const rest = async (page) => { await settled(page); await idle(page); };

test('motion rest e2e: stage-4 actions answer with their preset and leave no trace', async ({ page }) => {
  await login(page, s.motion.email, s.password);
  await page.goto('/settings/reading');
  const TOGGLE = '#set-mark_read_on_scroll';
  const FIELD = '#set-articles_per_page';
  const SAVE = '#reading-form [type="submit"]';
  const form = page.locator('#reading-form');
  const save = async (value) => {
    await page.locator(FIELD).fill(value);
    await page.locator(SAVE).click();
  };
  let wasChecked;
  const rows = [
    {
      name: 'saved switch',
      act: () => page.locator(TOGGLE).click(),
      expected: { [TOGGLE]: ['confirm'] },
    },
    {
      name: 'refused switch',
      act: async () => {
        wasChecked = await page.locator(TOGGLE).isChecked();
        await page.route('**/settings/field', (route) => route.fulfill({ status: 500, body: 'no' }), { times: 1 });
        await page.locator(TOGGLE).click();
      },
      expected: { [TOGGLE]: ['attention', 'attention-ring'] },
      check: () => expect(page.locator(TOGGLE)).toBeChecked({ checked: wasChecked }),
    },
    {
      name: 'rejected number',
      // htmx skips constraint validation for such a form, so the server answers.
      act: async () => {
        await form.evaluate((el) => { el.noValidate = true; });
        await save('1.5');
      },
      expected: { [FIELD]: ['attention', 'attention-ring'], [`${FIELD}-error`]: ['fade-up-short'] },
      check: () => expect(page.locator(`${FIELD}-error`)).toContainText('Enter a whole number'),
    },
    {
      name: 'accepted save',
      act: () => save('60'),
      expected: { [SAVE]: ['confirm'] },
      check: () => expect(page.locator(`${FIELD}-error`)).toHaveCount(0),
    },
  ];
  for (const row of rows) {
    await rest(page);
    await clearRecorded(page);
    // An element the answer creates (the error text) has no earlier style: none.
    const before = {};
    for (const selector of Object.keys(row.expected)) {
      const el = page.locator(selector);
      before[selector] = (await el.count()) ? await el.getAttribute('style') : null;
    }
    await row.act();
    for (const [selector, names] of Object.entries(row.expected)) {
      await expect.poll(() => playedOn(page, selector), { message: `${row.name}: ${selector}` }).toEqual(names);
    }
    await rest(page);
    if (row.check) await row.check();
    for (const selector of Object.keys(row.expected)) {
      const el = page.locator(selector);
      await expect(el, `${row.name}: class presets gone`).not.toHaveClass(/\brf-(confirm|attention-ring)\b/);
      expect(await el.getAttribute('style'), `${row.name}: style of ${selector}`).toBe(before[selector]);
      expect(await el.evaluate((node) => node.getAnimations()
        .filter((a) => a.constructor.name === 'CSSTransition' && a.transitionProperty === 'opacity').length),
      `${row.name}: opacity transitions on ${selector}`).toBe(0);
    }
    test.info().annotations.push({ type: row.name, description: JSON.stringify(await presets(page)) });
  }
  expect((await recorded(page)).errors).toEqual([]);
});

test('motion rest e2e: a held request fades its indicator in once and leaves nothing behind', async ({ page }) => {
  await login(page, s.motion.email, s.password);
  let release;
  let hits;
  await page.route('**/settings/profile/email', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    hits++;
    await new Promise((resolve) => { release = resolve; });
    return route.continue();
  });
  const SPINNER = 'form[action="/settings/profile/email"] svg.htmx-indicator';
  const spinner = page.locator(SPINNER);
  const opacity = () => spinner.evaluate((el) => getComputedStyle(el).opacity);
  const submitHeld = async () => {
    hits = 0;
    await page.goto('/settings/profile');
    await rest(page);
    await expect.poll(opacity).toBe('0');
    await clearRecorded(page);
    // A wrong password: nothing changes.
    await page.locator('form[action="/settings/profile/email"] input[type="password"]').fill('not-the-password');
    await page.getByRole('button', { name: 'Update email' }).click();
    await expect.poll(() => hits).toBe(1);
  };
  // The targets of busy-in: true for the form's own spinner.
  const busy = () => page.evaluate((sel) => window.RFMotion.trace.filter((r) => r.name === 'busy-in')
    .map((r) => r.target === document.querySelector(sel)), SPINNER);
  const seen = async () => {
    const rec = await recorded(page);
    const id = await spinner.getAttribute('id');
    return {
      script: rec.anims.filter((a) => a.cls.includes('htmx-indicator')).map((a) => Object.keys(a.frames).filter((k) => k === 'opacity').join()),
      // An SVG's className is not a string, so its transitions are told by the id.
      transitions: rec.runs.filter((r) => r.id === id).length,
    };
  };
  const released = async () => {
    const answered = page.waitForResponse((r) => r.url().endsWith('/settings/profile/email') && r.request().method() === 'POST');
    release();
    await answered;
    await rest(page);
    await expect.poll(opacity).toBe('0');
    expect(await spinner.getAttribute('style')).toBeNull();
  };

  await submitHeld();
  await expect.poll(busy).toEqual([true]);
  await idle(page);
  await expect.poll(opacity).toBe('1');
  const held = await seen();
  test.info().annotations.push({ type: 'held indicator', description: JSON.stringify(held) });
  expect(held).toEqual({ script: ['opacity'], transitions: 0 });
  await released();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await submitHeld();
  await expect.poll(opacity).toBe('1');
  expect(await busy()).toEqual([]);
  expect(await page.evaluate(() => window.RFMotion.activeCount())).toBe(0);
  expect((await seen()).script).toEqual([]);
  await released();
  expect((await recorded(page)).errors).toEqual([]);
});

test('motion rest e2e: a changed number of the Catch me up estimate pops', async ({ page }) => {
  await login(page, s.alice.email, s.password);
  await page.goto('/assistant/catch-up');
  const COUNT = '#catchup-estimate [data-motion-count]'; // the first: the article count
  const count = page.locator(COUNT).first();
  await expect(count).toHaveText(/^\d+$/);
  await rest(page);
  const first = await count.textContent();
  await clearRecorded(page);
  // alice has articles older than a day, so "today" counts fewer at any hour.
  await page.locator('#catchup-form label:has(input[name="period"][value="today"])').click();
  await expect(count).not.toHaveText(first);
  await expect.poll(() => playedOn(page, COUNT)).toEqual(['count-pop']);
  await expect.poll(() => page.evaluate(() => window.__rec.anims
    .some((a) => a.id.endsWith('-count') && 'scale' in a.frames && (a.alive || a.finished)))).toBe(true);
  await rest(page);
  expect(await count.getAttribute('style')).toBeNull();
  expect((await recorded(page)).errors).toEqual([]);
});
