// The View Transition half of static/js/ui/motion.js: the one wrapper around
// document.startViewTransition (html[data-rf-vt]), RFMotion.transition with its keys,
// and the flush of a pending update (motion design §6.6.1, §6.6.2).
//
// jsdom has no View Transitions, so each test installs a stub before motion.js loads.
// Like a browser, the stub calls the update later (here on a microtask, after its
// "snapshot") and also for a skipped transition; finished is settled by the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MOTION_JS = path.join(ROOT, 'backend', 'app', 'static', 'js', 'ui', 'motion.js');

function stubVT(w, calls, { fail = false } = {}) {
  const original = function startViewTransition(arg) {
    const call = {
      self: this,
      args: [...arguments],
      attrAtCall: w.document.documentElement.getAttribute('data-rf-vt'),
      skipped: 0,
    };
    calls.push(call);
    if (fail) throw new Error('InvalidStateError');
    const update = typeof arg === 'function' ? arg : arg && arg.update;
    const vt = {
      skipTransition() { call.skipped++; },
      finished: new Promise((resolve, reject) => { call.resolve = resolve; call.reject = reject; }),
      ready: Promise.reject(new Error('skipped')),
      updateCallbackDone: Promise.resolve().then(() => update && update()),
    };
    call.vt = vt;
    return vt;
  };
  w.document.startViewTransition = original;
  return original;
}

function load({ reduced = false, api = true, fail = false, times = 1 } = {}) {
  const calls = [];
  let original = null;
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="x"></div></body></html>', {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: 'https://readfine.test/',
    beforeParse(w) {
      w.matchMedia = (q) => ({
        matches: q === '(prefers-reduced-motion: reduce)' ? reduced : false,
        media: q, addEventListener() {}, removeEventListener() {},
      });
      if (api) original = stubVT(w, calls, { fail });
    },
  });
  const w = dom.window;
  for (let i = 0; i < times; i++) {
    const script = w.document.createElement('script');
    script.textContent = fs.readFileSync(MOTION_JS, 'utf8');
    w.document.head.appendChild(script);
  }
  const html = w.document.documentElement;
  const fire = (name) => w.document.getElementById('x').dispatchEvent(new w.CustomEvent(name, { bubbles: true, detail: {} }));
  return { w, calls, original, html, fire, scope: () => html.getAttribute('data-rf-vt') };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('motion vt: the wrapper is installed once, sets data-rf-vt before the original and keeps this and arguments', async () => {
  const { w, calls, original, scope } = load({ times: 2 });
  const doc = w.document;
  assert.ok(Object.prototype.hasOwnProperty.call(doc, 'startViewTransition'));
  assert.notEqual(doc.startViewTransition, original, 'wrapped');

  let ran = 0;
  const handle = w.RFMotion.transition(() => ran++, { key: 'a:on', scope: 'shell-open' });
  assert.equal(calls.length, 1, 'one wrapper: the original is called once');
  assert.equal(handle, calls[0].vt);
  assert.equal(calls[0].attrAtCall, 'shell-open', 'set before the original');
  assert.equal(calls[0].self, doc);
  assert.equal(ran, 0, 'the update waits for the snapshot');
  await tick();
  assert.equal(ran, 1);

  // A direct caller (htmx): same this, same arguments, and the scope was used up.
  calls[0].resolve();
  await tick();
  const arg = { update() {}, types: ['x'] };
  assert.equal(doc.startViewTransition(arg, 'extra'), calls[1].vt);
  assert.equal(calls[1].self, doc);
  assert.deepEqual(calls[1].args, [arg, 'extra']);
  assert.equal(calls[1].args[0], arg);
  assert.equal(calls[1].attrAtCall, null, 'pendingScope is spent once');
  assert.equal(scope(), null);

  // Without the API nothing is added to document.
  const bare = load({ api: false });
  assert.equal(bare.w.document.startViewTransition, undefined);
});

test('motion vt: the attribute clears on resolve and on reject, never by a stale transition\'s finished', async () => {
  const { w, calls, scope } = load();
  const go = (key, s) => w.RFMotion.transition(() => {}, { key, scope: s });

  go('a:on', 'shell-open');
  await tick();
  assert.equal(scope(), 'shell-open');
  calls[0].resolve();
  await tick();
  assert.equal(scope(), null, 'resolve clears');

  go('a:off', 'shell-close');
  await tick();
  calls[1].reject(new Error('swap failed'));
  await tick();
  assert.equal(scope(), null, 'reject clears');

  go('b:on', 'shell-open');
  await tick();
  go('b:off', 'shell-close');
  await tick();
  assert.equal(calls[2].skipped, 1);
  calls[2].resolve();
  await tick();
  assert.equal(scope(), 'shell-close', 'the stale finished leaves the successor\'s attribute');

  let idle = false;
  w.RFMotion.idle().then(() => { idle = true; });
  await tick();
  assert.equal(idle, false, 'idle waits for the current transition');
  calls[3].resolve();
  await tick();
  assert.equal(scope(), null);
  assert.equal(idle, true);
});

test('motion vt: an unscoped transition becomes current and clears; a throwing original clears and runs the update; pendingScope resets on afterSettle and swapError', async () => {
  const { w, calls, scope, html } = load();
  w.RFMotion.transition(() => {}, { key: 'a:on', scope: 'shell-open' });
  await tick();
  // An unscoped transition (nobody's today) skips the scoped one and takes over.
  w.document.startViewTransition(() => {});
  assert.equal(calls[1].attrAtCall, 'shell-open', 'it writes no attribute of its own');
  calls[0].resolve();
  await tick();
  assert.equal(scope(), 'shell-open', 'the scoped one is no longer current');
  calls[1].resolve();
  await tick();
  assert.equal(scope(), null, 'cleared by the current, unscoped one');
  assert.ok(!html.hasAttribute('data-rf-vt'));

  // The original throws: no attribute, the update still runs, synchronously.
  const broken = load({ fail: true });
  let ran = 0;
  const standIn = broken.w.RFMotion.transition(() => ran++, { key: 'a:on', scope: 'shell-open' });
  assert.equal(ran, 1);
  assert.equal(broken.calls[0].attrAtCall, 'shell-open');
  assert.equal(broken.scope(), null);
  assert.equal(typeof standIn.skipTransition, 'function');
  await Promise.all([standIn.finished, standIn.ready, standIn.updateCallbackDone]);
  broken.w.document.startViewTransition({ update: () => ran++ });
  assert.equal(ran, 2, 'the {update} form too');
  await broken.w.RFMotion.idle();
  assert.equal(ran, 2, 'once');

  // A scope left pending (a beforeTransition whose transition never started) is dropped.
  for (const name of ['htmx:afterSettle', 'htmx:swapError']) {
    const p = load();
    p.w.document.startViewTransition = ((wrapped) => function (arg) {
      p.fire(name);
      return wrapped.apply(this, [arg]);
    })(p.w.document.startViewTransition);
    p.w.RFMotion.transition(() => {}, { key: 'k', scope: 'shell-open' });
    assert.equal(p.calls[0].attrAtCall, null, name + ' resets pendingScope');
    assert.equal(p.scope(), null);
  }
});

test('motion transition: one key folds into one transition and one update; another key flushes first', async () => {
  const { w, calls, scope } = load();
  const log = [];
  const first = w.RFMotion.transition(() => log.push('first'), { key: 'a:off', scope: 'shell-close' });
  const folded = w.RFMotion.transition(() => log.push('folded'), { key: 'a:off', scope: 'shell-close' });
  assert.equal(folded, first, 'the current handle');
  assert.equal(calls.length, 1);
  await tick();
  assert.deepEqual(log, ['first']);

  // Once its update has run, the same key starts anew.
  w.RFMotion.transition(() => log.push('again'), { key: 'a:off', scope: 'shell-close' });
  assert.equal(calls.length, 2);
  // A different key while that update is pending: it runs now, then the old one is skipped.
  w.RFMotion.transition(() => { log.push('other'); }, { key: 'b:on', scope: 'shell-open' });
  assert.deepEqual(log, ['first', 'again'], 'flushed synchronously, before the new transition');
  assert.equal(calls.length, 3);
  assert.equal(calls[1].skipped, 1);
  assert.equal(calls[2].attrAtCall, 'shell-open');
  assert.equal(scope(), 'shell-open');
  await tick();
  assert.deepEqual(log, ['first', 'again', 'other'], 'the flushed update does not run twice');
});

test('motion transition: beforeSwap and keydown run the pending update once; reduced motion runs it synchronously', async () => {
  const { w, calls, fire } = load();
  let ran = 0;
  for (const [i, flush] of [
    () => fire('htmx:beforeSwap'),
    () => w.document.getElementById('x').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'j', bubbles: true })),
  ].entries()) {
    let seen = null;
    // A bubble listener, as app.js has: the update has already run when it is called.
    const peek = () => { seen = ran; };
    w.document.getElementById('x').addEventListener(i ? 'keydown' : 'htmx:beforeSwap', peek);
    w.RFMotion.transition(() => ran++, { key: 'k' + i, scope: 'shell-open' });
    assert.equal(ran, i);
    flush();
    assert.equal(seen, i + 1, 'run before the element\'s own listeners');
    assert.equal(calls[i].skipped, 1);
    flush();
    await tick();
    assert.equal(ran, i + 1, 'exactly once');
    assert.equal(calls[i].skipped, 1);
  }

  const reduced = load({ reduced: true });
  let now = 0;
  const handle = reduced.w.RFMotion.transition(() => now++, { key: 'a:on', scope: 'shell-open' });
  assert.equal(now, 1);
  assert.equal(reduced.calls.length, 0);
  assert.equal(reduced.scope(), null);
  await handle.finished;
});

// command.js closes the palette before the link under the click is followed, so the old
// document can be captured while the dialog still fades: no longer :modal, still painted.
test('motion vt: pageswap marks html while a closed dialog is still on screen, and a restored page drops the mark', () => {
  const { w, html } = load();
  const doc = w.document;
  const dialog = doc.createElement('dialog');
  doc.body.appendChild(dialog);
  const swap = (viewTransition) => {
    const e = new w.Event('pageswap');
    e.viewTransition = viewTransition;
    w.dispatchEvent(e);
    return html.hasAttribute('data-rf-vt-leaving');
  };
  let display = 'none';
  const computed = w.getComputedStyle;
  w.getComputedStyle = (el, p) => (el === dialog ? { display } : computed.call(w, el, p));
  assert.equal(swap({}), false, 'a closed dialog that is gone');
  display = 'block';
  assert.equal(swap(null), false, 'no transition, nothing to mark');
  dialog.setAttribute('open', '');
  assert.equal(swap({}), false, 'an open dialog is :has(:modal) in the CSS');
  dialog.removeAttribute('open');
  assert.equal(swap({}), true, 'a closing dialog');
  w.dispatchEvent(new w.Event('pageshow'));
  assert.equal(html.hasAttribute('data-rf-vt-leaving'), false);
});

test('motion vt: transition with instant runs the update at once without a transition, flushing a pending one and skipping the current one', async () => {
  const { w, calls, scope } = load();
  const ran = [];
  const go = (name, key, instant) => w.RFMotion.transition(() => ran.push(name), { key, scope: 'shell-close', instant });

  go('alone', 'a:off', true);
  assert.deepEqual(ran, ['alone'], 'synchronous');
  assert.equal(calls.length, 0, 'no view transition');
  assert.equal(scope(), null);

  // Another key is pending: its update goes in first, its transition is skipped.
  go('pending', 'a:on');
  go('now', 'a:off', true);
  assert.deepEqual(ran, ['alone', 'pending', 'now']);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].skipped >= 1);
  await tick();
  assert.deepEqual(ran, ['alone', 'pending', 'now'], 'the browser\'s late call runs nothing twice');

  // The same key is pending: that update is this one, run once and now.
  ran.length = 0;
  go('first', 'b:off');
  go('second', 'b:off', true);
  assert.deepEqual(ran, ['first']);
  assert.ok(calls[1].skipped >= 1);
  await tick();
  assert.deepEqual(ran, ['first']);

  // A transition still animating is skipped.
  go('animating', 'c:on');
  await tick();
  go('close', 'c:off', true);
  assert.equal(calls[2].skipped, 1);
  assert.equal(calls.length, 3);
});
