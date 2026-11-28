// Article open through a View Transition in three columns (motion design §6.6.2): the
// detail.swapOverride static/js/ui/motion.js sets on htmx:beforeSwap, its veto on
// htmx:beforeTransition and RFMotion._layer.vtSwap. The shipped htmx.min.js runs the
// whole request; only the wire and document.startViewTransition are fake.
//
// jsdom events are never trusted. trust(el, type) dispatches one and flips jsdom's own
// internal flag while it is being dispatched, so the layer reads isTrusted === true the
// way it does for a real click; motion.js has no test hook.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const JS = path.join(ROOT, 'backend', 'app', 'static', 'js');
const FULL = ' transition:true settle:0ms';

const row = (id, extra = '') => '<div class="article-row" id="' + id + '" hx-get="/a/' + id + '" hx-trigger="click"'
  + ' hx-target="#article-detail" ' + extra + '>' + id + '</div>';

async function load({ reduced = false, api = true, hidden = false, layout = '3', bucket = 'large', start } = {}) {
  const dom = new JSDOM('<!doctype html><html data-layout="' + layout + '" data-bucket="' + bucket + '"><head></head><body>'
    + '<div id="article-list">'
    + row('own', 'hx-swap="innerHTML ignoreTitle:true"')
    + row('bare')
    + '<div hx-swap="afterbegin settle:7ms">' + row('inherits') + '</div>'
    + row('marked', 'hx-swap="innerHTML transition:true"')
    + '<div id="other" hx-get="/a/other" hx-trigger="click" hx-target="#article-detail">o</div>'
    + '<div id="marked-other" hx-get="/a/o2" hx-trigger="click" hx-target="#article-detail" hx-swap="innerHTML transition:true">o</div>'
    + '</div>'
    + '<a href="#" id="member" data-open-story-member="5"><span id="member-text">m</span></a>'
    + '<a href="#" id="member2" data-open-story-member="6">n</a>'
    + '<main id="article-detail" data-motion-transition="detail"></main>'
    + '</body></html>', { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://readfine.test/' });
  const w = dom.window;
  const doc = w.document;
  w.matchMedia = (q) => ({
    matches: q === '(prefers-reduced-motion: reduce)' ? reduced : false,
    media: q, addEventListener() {}, removeEventListener() {},
  });
  Object.defineProperty(doc, 'hidden', { configurable: true, get: () => hidden });
  const t = { w, doc, clock: 1000, calls: [], swaps: [], vetoes: [], sent: [], $: (id) => doc.getElementById(id) };
  w.performance.now = () => t.clock;
  if (api) {
    doc.startViewTransition = (update) => {
      t.calls.push({ scope: doc.documentElement.getAttribute('data-rf-vt') });
      const done = Promise.resolve().then(update);
      return { finished: done, updateCallbackDone: done, ready: done, skipTransition() {} };
    };
  }
  if (start) doc.startViewTransition = start;
  class Wire extends w.EventTarget {
    constructor() { super(); this.upload = new w.EventTarget(); }
    open(method, p) { this.path = p; }
    setRequestHeader() {}
    overrideMimeType() {}
    getAllResponseHeaders() { return Object.entries(this.responseHeaders || {}).map(([k, v]) => `${k}: ${v}`).join('\r\n'); }
    getResponseHeader(name) { return this.responseHeaders?.[name] ?? null; }
    send() { t.sent.push(this); }
    abort() {}
  }
  w.XMLHttpRequest = Wire;
  const evaluate = w.XPathExpression.prototype.evaluate;
  w.XPathExpression.prototype.evaluate = function (node, type = 0, result = null) { return evaluate.call(this, node, type, result); };
  await new Promise((resolve) => w.setTimeout(resolve, 0));
  for (const file of ['htmx.min.js', 'ui/motion.js']) {
    const script = doc.createElement('script');
    script.textContent = fs.readFileSync(path.join(JS, file), 'utf8');
    doc.head.appendChild(script);
  }
  w.htmx.process(doc.body);
  // As app.js does for a story member.
  doc.addEventListener('click', (e) => {
    const link = e.target.closest('[data-open-story-member]');
    if (link) { e.preventDefault(); t.ajax(link); }
  });
  doc.addEventListener('htmx:beforeSwap', (e) => t.swaps.push(e.detail.swapOverride));
  doc.addEventListener('htmx:beforeTransition', (e) => t.vetoes.push(e.defaultPrevented));

  t.ajax = (source) => w.htmx.ajax('GET', '/htmx/articles/5', { source, target: '#article-detail', swap: 'innerHTML' });
  t.trust = (el, type = 'click') => {
    const Event = type === 'pointerdown' ? w.PointerEvent : w.MouseEvent;
    const event = new Event(type, { bubbles: true, cancelable: true, button: 0 });
    const flip = () => {
      const impl = Object.getOwnPropertySymbols(event).find((s) => s.description === 'impl');
      event[impl].isTrusted = true;
    };
    w.addEventListener(type, flip, { capture: true, once: true });
    el.dispatchEvent(event);
    assert.equal(event.isTrusted, true, 'the jsdom trust trick works');
  };
  // Answers the oldest request and lets the swap and settle run.
  t.reply = async ({ headers = {}, status = 200, body = '<article>A</article>' } = {}) => {
    const xhr = t.sent.shift();
    assert.ok(xhr, 'a request was sent');
    xhr.status = status;
    xhr.responseHeaders = headers;
    xhr.response = xhr.responseText = body;
    xhr.responseURL = new URL(xhr.path, w.location).href;
    xhr.onload();
    await new Promise((resolve) => setImmediate(resolve));
    t.clock += 1000;
  };
  return t;
}

test('motion detail vt: a trusted row click in three columns gets the full swap spec plus transition:true settle:0ms', async () => {
  const t = await load();
  const open = async (id, reply) => { t.trust(t.$(id)); await t.reply(reply); return t.swaps.at(-1); };

  assert.equal(await open('own'), 'innerHTML ignoreTitle:true' + FULL, 'the row\'s hx-swap');
  assert.equal(t.$('article-detail').innerHTML, '<article>A</article>');
  assert.deepEqual(t.calls, [{ scope: 'detail' }], 'htmx started a scoped transition');
  assert.deepEqual(t.vetoes, [false]);
  assert.equal(await open('bare'), 'innerHTML' + FULL, 'the default style');
  assert.equal(await open('inherits'), 'afterbegin settle:7ms transition:true', 'inherited, settle: kept');
  assert.equal(await open('own', { headers: { 'HX-Reswap': 'beforeend settle:5ms' } }), 'beforeend settle:5ms transition:true', 'HX-Reswap wins');
  assert.equal(await open('marked'), 'innerHTML transition:true settle:0ms', 'transition: not doubled');
  t.trust(t.$('member-text'));
  await t.reply();
  assert.equal(t.swaps.at(-1), 'innerHTML' + FULL, 'htmx.ajax\'s swap');
  assert.equal(t.calls.length, 6);
  assert.deepEqual(t.vetoes, [false, false, false, false, false, false]);
});

test('motion detail vt: no override and a vetoed beforeTransition for an untrusted click, reduced motion, layout 2, bucket small, no API, shouldSwap false, a non-row requester', async () => {
  const trusted = (t, el) => t.trust(el);
  const cases = [
    ['an untrusted click', {}, (t, el) => el.click()],
    ['reduced motion', { reduced: true }, trusted],
    ['layout 2', { layout: '2' }, trusted],
    ['bucket small', { bucket: 'small' }, trusted],
    ['a hidden tab', { hidden: true }, trusted],
    ['no API', { api: false }, trusted],
  ];
  for (const [name, options, click] of cases) {
    const t = await load(options);
    click(t, t.$('own'));
    await t.reply();
    assert.deepEqual(t.swaps, [undefined], name + ': no override');
    assert.deepEqual(t.vetoes, [], name);
    click(t, t.$('marked'));
    await t.reply();
    assert.deepEqual(t.vetoes, [true], name + ': vetoed');
    assert.equal(t.calls.length, 0, name + ': no transition');
    assert.equal(t.$('article-detail').textContent, 'A', name + ': the swap happens');
  }

  const t = await load();
  t.trust(t.$('own'));
  await t.reply({ status: 500, body: 'boom' });
  assert.deepEqual(t.swaps, [undefined], 'shouldSwap false');
  t.trust(t.$('other'));
  await t.reply();
  assert.equal(t.swaps.at(-1), undefined, 'not a row');
  t.trust(t.$('marked-other'));
  await t.reply();
  assert.deepEqual(t.vetoes, [true]);
  assert.equal(t.calls.length, 0);
});

test('motion detail vt: the 300 ms window is measured from the wrapper\'s start, so the first open is not vetoed by itself and a second open within 300 ms is', async () => {
  const t = await load();
  const at = async (clock, id) => {
    t.clock = clock;
    t.trust(t.$(id));
    await t.reply();
    return { swap: t.swaps.at(-1), calls: t.calls.length };
  };
  assert.deepEqual(await at(5000, 'own'), { swap: 'innerHTML ignoreTitle:true' + FULL, calls: 1 });
  assert.deepEqual(t.vetoes, [false], 'its own override does not veto it');
  assert.deepEqual(await at(5299, 'own'), { swap: undefined, calls: 1 });
  assert.deepEqual(await at(5299, 'marked'), { swap: undefined, calls: 1 });
  assert.deepEqual(t.vetoes, [false, true]);
  assert.deepEqual(await at(5300, 'own'), { swap: 'innerHTML ignoreTitle:true' + FULL, calls: 2 });
  assert.deepEqual(t.vetoes, [false, true, false]);
});

test('motion detail vt: a story member opened by htmx.ajax after a trusted pointerdown on it qualifies; after an untrusted one it does not', async () => {
  const t = await load();
  const open = async (source) => { t.ajax(source); await t.reply(); return t.swaps.at(-1); };

  t.trust(t.$('member-text'), 'pointerdown');
  assert.equal(await open(t.$('member')), 'innerHTML' + FULL);
  assert.equal(await open(t.$('member')), 'innerHTML', 'one pointerdown, one open');

  t.$('member').dispatchEvent(new t.w.PointerEvent('pointerdown', { bubbles: true }));
  assert.equal(await open(t.$('member')), 'innerHTML', 'untrusted');

  t.trust(t.$('member'), 'pointerdown');
  assert.equal(await open(t.$('member2')), 'innerHTML', 'another member');

  t.trust(t.$('member'), 'pointerdown');
  t.$('member').click(); // a script's click replaces what was remembered
  await t.reply();
  assert.equal(t.swaps.at(-1), 'innerHTML');
  assert.equal(t.calls.length, 1);
});

test('motion detail vt: _layer.vtSwap is true for the target during the transitioned swap and false after afterSettle or a veto', async () => {
  const t = await load();
  const target = t.$('article-detail');
  const vtSwap = () => t.w.RFMotion._layer.vtSwap(target);
  const seen = [];
  for (const name of ['htmx:afterSwap', 'htmx:afterSettle']) {
    t.doc.addEventListener(name, () => seen.push(vtSwap()));
  }
  assert.equal(vtSwap(), false);
  t.trust(t.$('own'));
  await t.reply({ body: '<article>A</article><div>chat</div>' });
  assert.deepEqual(seen, [true, true], 'at afterSwap and at afterSettle');
  assert.equal(vtSwap(), false, 'over once it settled');
  assert.equal(t.w.RFMotion._layer.vtSwap(t.$('article-list')), false);

  // Vetoed: a second open within 300 ms.
  t.trust(t.$('own'));
  await t.reply();
  t.clock -= 900;
  seen.length = 0;
  t.trust(t.$('marked'));
  await t.reply();
  await new Promise((resolve) => setTimeout(resolve, 60)); // htmx's own settle delay
  assert.equal(t.vetoes.at(-1), true);
  assert.deepEqual(seen, [false, false]);

  // The conditions change between beforeSwap and beforeTransition: the veto wins.
  t.doc.addEventListener('htmx:beforeSwap', () => { t.doc.documentElement.dataset.layout = '2'; }, { once: true });
  seen.length = 0;
  t.trust(t.$('own'));
  await t.reply();
  assert.equal(t.vetoes.at(-1), true);
  assert.deepEqual(seen, [false, false]);
});

// The browser calls htmx's update a frame or more after startViewTransition. A second
// answer in between is vetoed and swaps at once, so the first one must go in first.
test('motion detail vt: an answer that arrives before the transition ran its update does not get overwritten by the older one', async () => {
  const held = []; // the browser's own, later, calls of the update
  let skipped = 0;
  const t = await load({
    start(update) {
      let done;
      const finished = new Promise((resolve) => { done = resolve; });
      held.push(() => Promise.resolve(update()).then(done));
      return { finished, updateCallbackDone: finished, ready: finished, skipTransition() { skipped++; } };
    },
  });

  t.trust(t.$('own'));
  await t.reply({ body: '<article>first</article>' });
  assert.equal(held.length, 1, 'the first swap waits for the browser');
  assert.equal(t.$('article-detail').textContent, '');
  t.clock -= 900; // the second click, inside the 300 ms window
  t.trust(t.$('bare'));
  await t.reply({ body: '<article>second</article>' });
  await held[0](); // the browser's late call
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(t.$('article-detail').textContent, 'second', 'the newer answer stays');
  assert.equal(skipped, 1, 'the older transition is skipped');
});

// htmx dispatches htmx:beforeTransition on the requesting element. Once that has left the
// document the event never reaches the layer, so neither the veto nor the scope would run.
test('motion detail vt: a row removed before the response gets no transition override', async () => {
  for (const id of ['own', 'bare']) {
    const t = await load();
    t.trust(t.$(id));
    t.$(id).remove();
    await t.reply();
    assert.deepEqual(t.swaps, [undefined], id + ': no override');
    assert.equal(t.calls.length, 0, id + ': no unscoped, unvetoed transition');
    assert.equal(t.$('article-detail').textContent, 'A', id + ': the swap happens');
    assert.equal(t.w.RFMotion._layer.vtSwap(t.$('article-detail')), false, id + ': entrances stay on');
  }
});
