// app.js and the motion layer (motion design §6.6.1): the three full-screen shell classes
// change on a reader's navigation only through _shellTransition(key, fn), which hands the
// change to RFMotion.transition. The layer runs fn after the browser has taken its
// snapshot, so the stub here runs it on a microtask: what must stay synchronous (history,
// the sidebar class, the answer of the close functions) is read before it runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browser, captureAjax, detail, list, memberLink, row } from './harness.mjs';
import { SHELL_KEYS, blankJsComments } from '../../scripts/check-motion-calls.mjs';
import { functionSpan } from '../../scripts/check-colours.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const tick = () => new Promise((r) => setImmediate(r));

// A reader whose layer records every transition and runs its update on a microtask.
// `log` takes the transitions, the history calls and the dwell flushes in order.
async function load(body, { bucket, layout, detailMode = null }) {
  const log = [];
  const w = browser(body, {
    before(win) {
      win.RFMotion = {
        transition(fn, opts) {
          if (opts.instant) {
            log.push(`instant ${opts.key}`);
            fn();
            return;
          }
          log.push(`transition ${opts.key} ${opts.scope}`);
          Promise.resolve().then(fn);
        },
      };
    },
  });
  // DOMContentLoaded buckets the jsdom window's own width: the test's layout goes on after.
  if (w.document.readyState === 'loading') {
    await new Promise((r) => w.document.addEventListener('DOMContentLoaded', r));
  }
  w.document.documentElement.dataset.bucket = bucket;
  w.document.documentElement.dataset.layout = layout;
  if (detailMode) w.localStorage.setItem('detail_mode_small', detailMode);
  for (const name of ['pushState', 'replaceState']) {
    const original = w.history[name].bind(w.history);
    w.history[name] = (...args) => { log.push(name); return original(...args); };
  }
  w.history.back = () => { log.push('back'); };
  const has = (name) => w.document.documentElement.classList.contains(name);
  return { w, log, has };
}

test('app motion: _shellTransition derives the scope from the key and runs fn at once without the layer', () => {
  for (const layer of [undefined, {}]) {
    const w = browser();
    w.RFMotion = layer;
    let runs = 0;
    w._shellTransition('mobile-detail-open:on', () => { runs += 1; });
    assert.equal(runs, 1, 'synchronous');
  }
  const calls = [];
  const w = browser();
  w.RFMotion = { transition(fn, opts) { calls.push({ fn, opts: { ...opts } }); } };
  const fn = () => assert.fail('the layer runs the update, not the helper');
  w._shellTransition('story-detail-open:on', fn);
  w._shellTransition('deeplink-detail-open:off', fn);
  assert.deepEqual(calls.map((c) => c.opts), [
    { key: 'story-detail-open:on', scope: 'shell-open' },
    { key: 'deeplink-detail-open:off', scope: 'shell-close' },
  ]);
  assert.ok(calls.every((c) => c.fn === fn));
});

test('app motion: exactly six helper calls, each keyed by a listed literal or the one two-literal ternary, and one RFMotion.transition inside the helper', () => {
  const text = blankJsComments(readFileSync(resolve(REPO, 'backend/app/static/js/app.js'), 'utf8'));
  const calls = [...text.matchAll(/(?<![\w$])(function\s+)?_shellTransition\s*\(\s*([^,]*?)\s*,/g)]
    .filter((m) => !m[1]).map((m) => m[2]);
  assert.equal(calls.length, 6, calls.join(' | '));
  const literal = /^'([^']+)'$/;
  const keys = calls.filter((k) => literal.test(k)).map((k) => literal.exec(k)[1]);
  assert.deepEqual(keys.slice().sort(), SHELL_KEYS.slice().sort(), 'each listed key once among the literals');
  assert.deepEqual(calls.filter((k) => !literal.test(k)),
    ["state.mobileDetailOpen ? 'mobile-detail-open:on' : 'mobile-detail-open:off'"]);
  const transitions = [...text.matchAll(/\bRFMotion\s*\??\.\s*transition\s*\(/g)];
  assert.equal(transitions.length, 1);
  const [from, to] = functionSpan(text, '_shellTransition');
  assert.ok(transitions[0].index > from && transitions[0].index < to, 'inside the helper');
});

test('app motion: Back on the phone sends dwell first, wraps the class change, then calls history.back', async () => {
  const { w, log, has } = await load(detail(7) + '<button id="mobile-detail-back-btn"></button>',
    { bucket: 'small', layout: '1', detailMode: 'fullscreen' });
  w._dwellSend = () => { log.push('dwell'); };
  const panel = w.document.getElementById('article-detail');
  let scroll = 50;
  Object.defineProperty(panel, 'scrollTop', { configurable: true, get: () => scroll, set: (v) => { scroll = v; } });
  const settle = () => panel.dispatchEvent(
    new w.CustomEvent('htmx:afterSettle', { detail: { target: panel, elt: panel }, bubbles: true }));
  log.length = 0;
  settle();
  assert.deepEqual(log.slice().sort(), ['pushState', 'transition mobile-detail-open:on shell-open']);
  assert.equal(has('mobile-detail-open'), false, 'the class waits for the transition');
  assert.equal(scroll, 50, 'and so does the scroll');
  assert.equal(w.history.state.articleId, '7', 'the entry is pushed already');
  await tick();
  assert.equal(has('mobile-detail-open'), true);
  assert.equal(scroll, 0);

  // Another article into the open reader: no transition, all at once.
  log.length = 0;
  scroll = 50;
  settle();
  assert.deepEqual(log, ['replaceState']);
  assert.equal(scroll, 0);

  log.length = 0;
  w.document.getElementById('mobile-detail-back-btn').click();
  assert.deepEqual(log, ['dwell', 'transition mobile-detail-open:off shell-close', 'back']);
  assert.equal(has('mobile-detail-open'), true);
  await tick();
  assert.equal(has('mobile-detail-open'), false);
});

test('app motion: popstate wraps mobile-detail-open only when it changes and keeps the sidebar class synchronous', async () => {
  const { w, log, has } = await load(detail(7), { bucket: 'small', layout: '1' });
  const pop = (state) => w.dispatchEvent(new w.PopStateEvent('popstate', { state }));
  log.length = 0;
  pop({ mobileDetailOpen: true, mobileSidebarOpen: true });
  assert.equal(has('mobile-sidebar-open'), true, 'the sheet has its own animation');
  assert.equal(has('mobile-detail-open'), false);
  assert.deepEqual(log, ['transition mobile-detail-open:on shell-open']);
  await tick();
  assert.equal(has('mobile-detail-open'), true);

  log.length = 0;
  pop({ mobileDetailOpen: true });
  assert.equal(has('mobile-sidebar-open'), false);
  assert.deepEqual(log, [], 'unchanged: no transition');

  pop(null);
  assert.deepEqual(log, ['transition mobile-detail-open:off shell-close']);
  assert.equal(has('mobile-detail-open'), true);
  await tick();
  assert.equal(has('mobile-detail-open'), false);
  log.length = 0;
  pop(null);
  assert.deepEqual(log, []);

  w.document.documentElement.dataset.bucket = 'large';
  pop({ mobileDetailOpen: true });
  await tick();
  assert.deepEqual(log, []);
  assert.equal(has('mobile-detail-open'), false);
});

test('app motion: closing the story and deep-link overlays returns synchronously and runs dwell, class and panel clear inside the transition', async () => {
  const { w, log, has } = await load(list(row(1)) + detail() + memberLink(7), { bucket: 'medium', layout: '2' });
  captureAjax(w);
  const panel = w.document.getElementById('article-detail');
  const filled = () => panel.innerHTML !== '';
  const state = (name) => `class=${has(name)} panel=${filled()}`;
  w._dwellSend = () => { log.push(`dwell ${state('story-detail-open')}`); };
  w._dwellResume = () => { log.push(`resume ${state('story-detail-open')}`); };

  log.length = 0;
  w.document.querySelector('[data-open-story-member="7"]').click();
  assert.deepEqual(log.slice().sort(), ['pushState', 'transition story-detail-open:on shell-open']);
  assert.equal(has('story-detail-open'), false);
  await tick();
  assert.equal(has('story-detail-open'), true);

  panel.innerHTML = '<article></article>';
  log.length = 0;
  assert.equal(w._closeStoryOverlay(), true);
  assert.deepEqual(log, ['transition story-detail-open:off shell-close']);
  assert.equal(state('story-detail-open'), 'class=true panel=true', 'nothing changed yet');
  await tick();
  assert.deepEqual(log.slice(1), ['dwell class=true panel=true', 'resume class=false panel=false']);
  log.length = 0;
  assert.equal(w._closeStoryOverlay(), false);
  assert.deepEqual(log, []);

  w.document.documentElement.classList.add('deeplink-detail-open');
  panel.innerHTML = '<article></article>';
  w._dwellSend = () => { log.push(`dwell ${state('deeplink-detail-open')}`); };
  assert.equal(w._closeDeeplinkDetail(), true);
  assert.deepEqual(log, ['transition deeplink-detail-open:off shell-close']);
  assert.equal(state('deeplink-detail-open'), 'class=true panel=true');
  await tick();
  assert.deepEqual(log.slice(1), ['dwell class=true panel=true'], 'no resume for a deep link');
  assert.equal(state('deeplink-detail-open'), 'class=false panel=false');
  assert.equal(w._closeDeeplinkDetail(), false);
});

// iOS edge swipe back: the browser has already animated the page away, so a transition of
// ours would bring the article back and slide it out a second time.
const popUA = (w, state = null) => {
  const event = new w.PopStateEvent('popstate', { state });
  // jsdom has no hasUAVisualTransition.
  Object.defineProperty(event, 'hasUAVisualTransition', { value: true });
  w.dispatchEvent(event);
};

test('app motion: a popstate the browser already animated changes the phone shell class at once, with no view transition', async () => {
  const { w, log, has } = await load(detail(7), { bucket: 'small', layout: '1' });
  w.document.documentElement.classList.add('mobile-detail-open');
  log.length = 0;
  popUA(w);
  assert.equal(has('mobile-detail-open'), false, 'synchronous');
  assert.deepEqual(log, ['instant mobile-detail-open:off']);
  log.length = 0;
  popUA(w, { mobileDetailOpen: true });
  assert.equal(has('mobile-detail-open'), true, 'forward too');
  assert.deepEqual(log, ['instant mobile-detail-open:on']);
});

test('app motion: a popstate the browser already animated closes the story and deep-link overlays at once', async () => {
  const { w, log, has } = await load(detail(7), { bucket: 'medium', layout: '2' });
  const panel = w.document.getElementById('article-detail');
  const state = (name) => `class=${has(name)} panel=${panel.innerHTML !== ''}`;
  for (const [name, expected] of [
    ['story-detail-open', ['instant story-detail-open:off', 'dwell class=true panel=true', 'resume class=false panel=false']],
    ['deeplink-detail-open', ['instant deeplink-detail-open:off', 'dwell class=true panel=true']],
  ]) {
    w._dwellSend = () => { log.push(`dwell ${state(name)}`); };
    w._dwellResume = () => { log.push(`resume ${state(name)}`); };
    w.document.documentElement.classList.add(name);
    panel.innerHTML = '<article></article>';
    log.length = 0;
    popUA(w);
    assert.equal(state(name), 'class=false panel=false', `${name}: synchronous`);
    assert.deepEqual(log, expected);
  }
});
