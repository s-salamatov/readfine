// Entrances of static/js/ui/motion-presets.js (motion design §6.4.1): which swaps,
// appended children and visibility changes play, and which replacements and background
// refreshes do not. The shipped htmx.min.js runs every request over a fake XHR next to
// the real motion.js; anime.waapi is a stub and the layer's trace says what played.
//
// jsdom has no layout: an element sits at data-top (default 0), 20 px high, and
// checkVisibility() is false under [hidden], .hidden, [aria-hidden=true] or a closed
// <details data-motion>.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const JS = path.join(ROOT, 'backend', 'app', 'static', 'js');
const wait = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

async function load(t, body, { layout = '2' } = {}) {
  const dom = new JSDOM('<!doctype html><html data-layout="' + layout + '" data-bucket="large" data-rf-motion-trace>'
    + '<head></head><body>' + body + '</body></html>',
  { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://readfine.test/' });
  const w = dom.window;
  const doc = w.document;
  t.after(() => w.close()); // `every` timers would keep node alive
  w.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
  w.Element.prototype.getBoundingClientRect = function () {
    const top = Number(this.getAttribute('data-top') || 0);
    return { top, bottom: top + 20, left: 0, right: 300, width: 300, height: 20, x: 0, y: top };
  };
  w.Element.prototype.checkVisibility = function () {
    return !this.closest('[hidden], .hidden, [aria-hidden="true"], details[data-motion]:not([open])');
  };
  const calls = [];
  w.anime = {
    waapi: {
      animate(target, params) {
        calls.push({ target, params });
        return { animations: [{ cancel() {} }], revert() {} };
      },
    },
  };
  const watched = [];
  w.IntersectionObserver = class {
    constructor(cb) { this.cb = cb; }
    observe(el) { watched.push({ el, fire: () => this.cb([{ isIntersecting: true, target: el }]) }); }
    unobserve() {}
    disconnect() {}
  };
  doc.startViewTransition = (update) => {
    const done = Promise.resolve().then(update);
    return { finished: done, updateCallbackDone: done, ready: done, skipTransition() {} };
  };
  const sent = [];
  w.XMLHttpRequest = class extends w.EventTarget {
    constructor() { super(); this.upload = new w.EventTarget(); }
    open(method, p) { this.path = p; }
    setRequestHeader() {}
    overrideMimeType() {}
    getAllResponseHeaders() { return ''; }
    getResponseHeader() { return null; }
    send() { sent.push(this); }
    abort() {}
  };
  const evaluate = w.XPathExpression.prototype.evaluate;
  w.XPathExpression.prototype.evaluate = function (node, type = 0, result = null) { return evaluate.call(this, node, type, result); };
  await new Promise((resolve) => w.addEventListener('load', resolve));
  for (const file of ['htmx.min.js', 'ui/motion.js', 'ui/motion-presets.js']) {
    const script = doc.createElement('script');
    script.textContent = fs.readFileSync(path.join(JS, file), 'utf8');
    doc.head.appendChild(script);
  }
  w.htmx.process(doc.body);
  await wait();

  const $ = (id) => doc.getElementById(id);
  const name = (el) => el.id || el.className;
  const t2 = { w, doc, $, sent, watched, calls };
  // What played since the last call, as "preset target".
  t2.played = () => Array.from(w.RFMotion.trace.splice(0), (p) => p.name + ' ' + name(p.target));
  // The elements anime animated since the last call.
  t2.animated = () => calls.splice(0).map((c) => name(c.target));
  // Answers the oldest request, then lets the swap, the settle (20 ms) and the next
  // frame run.
  t2.reply = async (response = '') => {
    for (let i = 0; i < 100 && !sent.length; i++) await wait(10);
    const xhr = sent.shift();
    assert.ok(xhr, 'a request was sent');
    xhr.status = 200;
    xhr.response = xhr.responseText = response;
    xhr.responseURL = new URL(xhr.path, w.location).href;
    xhr.onload();
    await wait();
  };
  t2.ajax = async (target, response, swap = 'innerHTML') => {
    w.htmx.ajax('GET', '/fragment', { target, swap });
    await t2.reply(response);
  };
  t2.trust = (el, type = 'click') => {
    const event = new w.MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
    w.addEventListener(type, () => {
      const impl = Object.getOwnPropertySymbols(event).find((s) => s.description === 'impl');
      event[impl].isTrusted = true;
    }, { capture: true, once: true });
    el.dispatchEvent(event);
  };
  return t2;
}

const item = (id, extra = '') => '<div id="' + id + '" ' + extra + '>' + id + '</div>';
const row = (id, extra = '') => '<div class="article-row" id="' + id + '" ' + extra + '>' + id + '</div>';

test('motion enter: a container plays on every new child of every swap, the container itself stays unmarked', async (tc) => {
  const t = await load(tc, '<div id="feed" data-motion="fade-up-short">' + item('first') + '</div>'
    + '<ul id="ul" data-motion="list-enter"></ul><div id="plain"></div>');
  assert.deepEqual(t.played(), [], 'nothing on first paint');

  for (const round of [1, 2]) {
    await t.ajax('#feed', item('a') + item('b') + item('far', 'data-top="5000"'));
    assert.deepEqual(t.played(), ['fade-up-short a', 'fade-up-short b'], 'swap ' + round);
    assert.ok(t.$('far').hasAttribute('data-motion-done'), 'out of view: marked, still');
    assert.equal(t.$('feed').hasAttribute('data-motion-done'), false);
  }
  await t.ajax('#feed', item('c'), 'beforeend');
  assert.deepEqual(t.played(), ['fade-up-short c'], 'only the appended child');

  t.calls.length = 0;
  for (const round of [1, 2]) {
    await t.ajax('#ul', '<li id="x">x</li><li id="y">y</li>');
    assert.deepEqual(t.played(), ['list-enter ul'], 'one cascade, swap ' + round);
    assert.deepEqual(t.animated(), ['x', 'y'], 'over the new children');
    assert.equal(t.$('ul').hasAttribute('data-motion-done'), false);
  }

  await t.ajax('#plain', item('block', 'data-motion="pop"'));
  assert.deepEqual(t.played(), ['pop block'], 'an element with its own preset');

  const bubble = t.doc.createElement('div');
  bubble.id = 'bubble';
  t.$('feed').appendChild(bubble);
  await wait();
  assert.deepEqual(t.played(), ['fade-up-short bubble'], 'appended by JS');
  t.$('feed').appendChild(bubble);
  await wait(150);
  assert.deepEqual(t.played(), [], 'moving it is not an entrance');
});

test('motion enter: poll swaps (every, sidebarRefresh, load inside shown content) and data-motion-skip play nothing, while an htmx.ajax swap of #article-list cascades', async (tc) => {
  const t = await load(tc, '<div id="feed" data-motion="fade-up-short"></div><div id="plain"></div>'
    + '<div id="side" hx-get="/side" hx-trigger="sidebarRefresh from:body" hx-target="#feed"></div>'
    + '<div data-motion-skip><div id="skipped" data-motion="fade-up-short"></div></div>'
    + '<div id="article-list"></div>'
    + '<button id="go" hx-get="/go" hx-target="#feed">go</button>');
  const add = (html) => { t.$('plain').insertAdjacentHTML('afterend', html); t.w.htmx.process(t.doc.body); };

  t.$('go').click();
  await t.reply(item('control'));
  assert.deepEqual(t.played(), ['fade-up-short control'], 'the control: a click plays');

  t.w.htmx.trigger(t.doc.body, 'sidebarRefresh');
  await t.reply(item('refreshed'));
  assert.deepEqual(t.played(), [], 'sidebarRefresh');
  assert.ok(t.$('refreshed').hasAttribute('data-motion-done'));

  add('<span id="every" hx-get="/every" hx-trigger="every 50ms" hx-target="#feed"></span>');
  await t.reply(item('polled'));
  assert.deepEqual(t.played(), [], 'every');
  assert.ok(t.$('polled'));
  t.$('every').remove();
  await wait(80);
  t.sent.length = 0;

  add('<span hx-get="/lazy" hx-trigger="load" hx-target="this" hx-swap="innerHTML"></span>');
  await t.reply(item('lazy', 'data-motion="fade-up"'));
  assert.deepEqual(t.played(), [], 'load inside shown content');
  assert.ok(t.$('lazy'));

  add('<span hx-get="/open" hx-trigger="load" hx-target="#feed"></span>');
  await t.reply(item('deeplink'));
  assert.deepEqual(t.played(), ['fade-up-short deeplink'], 'load into a navigation target');

  await t.ajax('#skipped', item('quiet'));
  assert.deepEqual(t.played(), [], 'data-motion-skip');
  const late = t.doc.createElement('div');
  t.$('skipped').appendChild(late);
  await wait();
  assert.deepEqual(t.played(), [], 'data-motion-skip, appended by JS');

  t.calls.length = 0;
  await t.ajax('#article-list', row('r1') + row('r2'));
  assert.deepEqual(t.played(), ['list-enter article-list']);
  assert.deepEqual(t.animated(), ['r1', 'r2']);
});

test('motion enter: a same-id replacement plays nothing on any path', async (tc) => {
  const t = await load(tc, '<div id="article-list" data-motion="fade-up-short">' + row('r1') + row('r2') + '</div>'
    + '<div id="feed" data-motion="fade-up-short">' + item('c1') + item('c2') + '</div>'
    + '<div id="status"></div>');
  const same = (id) => assert.ok(t.$(id).hasAttribute('data-motion-done'), id + ' is marked done');

  const old = t.$('r1');
  await t.ajax('#status', row('r1', 'hx-swap-oob="outerHTML"'), 'none');
  assert.notEqual(t.$('r1'), old, 'the OOB row arrived');
  assert.deepEqual(t.played(), [], 'OOB outerHTML');
  same('r1');

  await t.ajax('#status', '<div hx-swap-oob="beforeend:#feed">' + item('extra') + '</div>', 'none settle:0ms');
  assert.ok(t.$('extra'), 'the OOB addition arrived');
  assert.deepEqual(t.played(), [], 'OOB never plays, even for a new element');

  const next = t.doc.createElement('div');
  next.id = 'c1';
  t.$('c1').replaceWith(next);
  await wait(150);
  assert.deepEqual(t.played(), [], 'JS replaceWith');
  same('c1');

  for (const swap of ['outerHTML', 'outerHTML settle:0ms']) {
    const before = t.$('c2');
    await t.ajax('#c2', item('c2'), swap);
    assert.notEqual(t.$('c2'), before, swap);
    assert.deepEqual(t.played(), [], swap);
    same('c2');
  }

  await t.ajax('#c2', item('c3'), 'outerHTML');
  assert.deepEqual(t.played(), ['fade-up-short c3'], 'another id is a new element');
});

test('motion enter: only the four visibility signals count', async (tc) => {
  const t = await load(tc, '<div id="h" data-motion="fade-up-short" hidden></div>'
    + '<div id="a" data-motion="fade-up-short" aria-hidden="true"></div>'
    + '<details id="o" data-motion="fade-up-short"></details>'
    + '<div id="c" data-motion="fade-up-short" class="hidden x"></div>'
    + '<div id="shown" data-motion="fade-up-short"></div>'
    + '<div id="unmarked" hidden></div>');
  for (const id of ['h', 'a', 'o', 'c', 'shown']) {
    for (const cls of ['htmx-request', 'htmx-settling', 'htmx-swapping', 'active']) t.$(id).classList.add(cls);
    await wait(5);
    t.$(id).classList.remove('htmx-request', 'htmx-settling', 'active');
  }
  t.$('shown').removeAttribute('aria-hidden');
  t.$('h').removeAttribute('hidden');
  t.$('h').setAttribute('hidden', '');
  t.$('unmarked').removeAttribute('hidden');
  t.$('shown').setAttribute('hidden', '');
  t.$('shown').removeAttribute('hidden');
  await wait();
  assert.deepEqual(t.played(), [], 'other changes, and states undone within one batch');

  const reveal = {
    h: (el) => el.removeAttribute('hidden'),
    a: (el) => el.setAttribute('aria-hidden', 'false'),
    o: (el) => el.setAttribute('open', ''),
    c: (el) => el.classList.remove('hidden'),
  };
  for (const [id, change] of Object.entries(reveal)) {
    change(t.$(id));
    await wait();
    assert.deepEqual(t.played(), ['fade-up-short ' + id], id);
  }
  t.$('h').setAttribute('hidden', '');
  await wait();
  t.$('h').removeAttribute('hidden');
  await wait();
  assert.deepEqual(t.played(), ['fade-up-short h'], 'every time it is shown');
});

test('motion enter: #article-list cascades on navigation, the append cascades only its new rows, the skeleton fades in, a VT swap plays nothing', async (tc) => {
  const sentinel = '<div id="load-more-sentinel" hx-get="/more" hx-trigger="intersect once" hx-swap="outerHTML"></div>';
  const t = await load(tc, '<div id="article-list"></div>'
    + '<main id="article-detail" data-motion-transition="detail"></main>', { layout: '3' });

  await t.ajax('#article-list', '<div id="header">h</div>' + row('r1') + row('r2') + row('far', 'data-top="5000"')
    + sentinel + '<div id="spacer"></div>');
  assert.deepEqual(t.played(), ['list-enter article-list']);
  assert.deepEqual(t.animated(), ['r1', 'r2'], 'rows in view only, no header, sentinel or spacer');
  assert.ok(t.$('far').hasAttribute('data-motion-done'));
  assert.equal(t.$('article-list').hasAttribute('data-motion-done'), false);

  t.watched.find((o) => o.el.id === 'load-more-sentinel').fire();
  await t.reply(row('r3') + row('r4') + sentinel);
  assert.deepEqual(t.played(), ['list-enter article-list'], 'one cascade for the page');
  assert.deepEqual(t.animated(), ['r3', 'r4']);

  const veil = t.doc.createElement('div');
  veil.className = 'article-list-loading';
  t.$('article-list').appendChild(veil);
  await wait();
  assert.deepEqual(t.played(), ['fade-up-short article-list-loading']);

  t.$('r1').setAttribute('hx-get', '/a/1');
  t.$('r1').setAttribute('hx-trigger', 'click');
  t.$('r1').setAttribute('hx-target', '#article-detail');
  t.w.htmx.process(t.$('r1'));
  t.trust(t.$('r1'));
  await t.reply(item('opened', 'data-motion="fade-up"'));
  assert.ok(t.$('opened'), 'the article swapped in');
  assert.deepEqual(t.played().filter((p) => !p.startsWith('press')), [], 'the transition is the animation');
  assert.ok(t.$('opened').hasAttribute('data-motion-done'));
  await wait(350);
  t.$('r1').click();
  await t.reply(item('plainly', 'data-motion="fade-up"'));
  assert.deepEqual(t.played(), ['flash r1', 'fade-up plainly'], 'without a transition it plays; a script click flashes the row');
});
