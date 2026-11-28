// Star, read and archive of static/js/ui/motion-presets.js (motion design §6.4.4 and the
// particle layer of §6.4.2): one owner per state change. The shipped htmx.min.js runs
// every request over a fake XHR next to the real motion.js; anime.waapi is a stub, and a
// small stand-in redraws the controls as app.js does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const JS = path.join(ROOT, 'backend', 'app', 'static', 'js');
const wait = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

async function load(t, body) {
  const dom = new JSDOM('<!doctype html><html data-rf-motion-trace><head></head><body>' + body + '</body></html>',
    { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://readfine.test/' });
  const w = dom.window;
  const doc = w.document;
  t.after(() => w.close());
  w.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
  w.Element.prototype.getBoundingClientRect = function () {
    return { top: 10, bottom: 30, left: 40, right: 60, width: 20, height: 20, x: 40, y: 10 };
  };
  w.Element.prototype.checkVisibility = function () { return !this.closest('[hidden], .hidden'); };
  const calls = [];
  w.anime = {
    waapi: {
      animate(target, params) {
        const inst = { animations: [{ cancel() {} }], revert() {} };
        calls.push({ target, params, finish: () => params.onComplete(inst) });
        return inst;
      },
    },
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

  const t2 = { w, doc, sent, calls, $: (id) => doc.getElementById(id) };
  const name = (el) => el.id || el.className;
  t2.played = () => Array.from(w.RFMotion.trace.splice(0), (p) => p.name + ' ' + name(p.target))
    .filter((p) => !p.startsWith('press'));
  t2.emit = async (type, detail) => {
    doc.dispatchEvent(new w.CustomEvent(type, { bubbles: true, detail }));
    await wait();
  };
  t2.reply = async (status = 200, response = '') => {
    for (let i = 0; i < 100 && !sent.length; i++) await wait(10);
    const xhr = sent.shift();
    assert.ok(xhr, 'a request was sent');
    xhr.status = status;
    xhr.response = xhr.responseText = response;
    xhr.responseURL = new URL(xhr.path, w.location).href;
    xhr.onload();
    await wait();
  };
  return t2;
}

// The controls of article 1 as the templates draw them.
const rowStar = '<button id="row-star" data-star-btn hx-post="/star" hx-swap="none"><span>☆</span></button>';
const row = '<div id="article-list"><div class="article-row" id="article-row-1" data-article-id="1" data-is-read="false">'
  + rowStar + '<span id="mark" data-archived-indicator class="hidden">archived</span>'
  + '<span id="dot" class="rf-unread-dot"></span></div></div>';
const panel = '<div id="panel"><article data-article-id="1">'
  + '<button id="head-star" data-header-star><svg fill="none"></svg></button>'
  + '<button id="head-archive" data-header-archive></button></article>'
  + '<div class="article-bottom-bar" data-article-id="1">'
  + '<button id="bar-archive" data-bottom-archive></button></div></div>';

// What app.js does on document, after the layer's capture listeners.
function app(t) {
  const { doc } = t;
  doc.addEventListener('articleStarChanged', (e) => {
    const star = doc.querySelector('#row-star span');
    if (star) star.textContent = e.detail.isStarred ? '★' : '☆';
    const svg = doc.querySelector('#head-star svg');
    if (svg) svg.setAttribute('fill', e.detail.isStarred ? 'currentColor' : 'none');
  });
  doc.addEventListener('articleReadChanged', (e) => {
    const r = t.$('article-row-1');
    r.dataset.isRead = String(e.detail.isRead);
    r.classList.toggle('opacity-75', e.detail.isRead);
  });
  doc.addEventListener('articleArchiveChanged', (e) => {
    t.$('mark').classList.toggle('hidden', !e.detail.isArchived);
  });
}

test('motion state: click, server confirmation and a repeat of the same star give one star-on; an OOB redraw of the header star adds none', async (tc) => {
  const t = await load(tc, row + panel);
  app(t);
  await t.emit('articleStarChanged', { id: 1, isStarred: true });
  assert.deepEqual(t.played().sort(), ['star-on head-star', 'star-on row-star']);
  await t.emit('articleStarChanged', { id: 1, isStarred: true });
  await t.emit('articleStarChanged', { id: 1, isStarred: true });
  assert.deepEqual(t.played(), [], 'confirmation and repeat');

  t.w.htmx.ajax('GET', '/fragment', { target: 'body', swap: 'none' });
  await t.reply(200, '<button id="head-star" data-header-star hx-swap-oob="outerHTML"><svg fill="currentColor"></svg></button>');
  assert.deepEqual(t.played(), [], 'an OOB redraw');

  await t.emit('articleStarChanged', { id: 1, isStarred: false });
  assert.deepEqual(t.played().sort(), ['star-off head-star', 'star-off row-star']);

  // No row on screen: the memory, not a stale control, drops the repeat.
  t.$('article-list').remove();
  await t.emit('articleStarChanged', { id: 1, isStarred: true });
  assert.deepEqual(t.played(), ['star-on head-star']);
  t.$('head-star').querySelector('svg').setAttribute('fill', 'none');
  await t.emit('articleStarChanged', { id: 1, isStarred: true });
  assert.deepEqual(t.played(), []);
});

test('motion state: a failed star request plays revert and the next real change animates again', async (tc) => {
  const t = await load(tc, row);
  app(t);
  // app.js: it flips at the click and puts the old value back on an error.
  t.$('row-star').addEventListener('click', () => {
    t.doc.dispatchEvent(new t.w.CustomEvent('articleStarChanged', { detail: { id: 1, isStarred: true } }));
  });
  const back = () => t.doc.dispatchEvent(new t.w.CustomEvent('articleStarChanged', { detail: { id: 1, isStarred: false } }));
  t.doc.body.addEventListener('htmx:responseError', back);
  t.doc.body.addEventListener('htmx:sendError', back);

  t.$('row-star').click();
  await wait();
  assert.deepEqual(t.played(), ['star-on row-star']);
  await t.reply(429);
  assert.deepEqual(t.played(), ['revert row-star'], 'no star-off beside it');

  t.$('row-star').click();
  await wait();
  assert.deepEqual(t.played(), ['star-on row-star']);
  for (let i = 0; i < 100 && !t.sent.length; i++) await wait(10);
  t.sent.shift().onerror();
  await wait();
  assert.deepEqual(t.played(), ['revert row-star']);
});

test('motion state: particles live in an inert hidden layer without ids or data attributes and are gone after finishing; a covered star gets the pop only', async (tc) => {
  const t = await load(tc, row + panel + '<div id="cover"></div>');
  app(t);
  let hit = null;
  t.doc.elementFromPoint = () => hit;
  await t.emit('articleStarChanged', { id: 1, isStarred: false });
  assert.equal(t.$('rf-motion-layer'), null, 'no need, no layer');

  hit = t.$('cover');
  await t.emit('articleStarChanged', { id: 1, isStarred: true });
  assert.deepEqual(t.played().sort(), ['star-on head-star', 'star-on row-star']);
  assert.equal(t.$('rf-motion-layer'), null, 'covered');

  await t.emit('articleStarChanged', { id: 1, isStarred: false });
  t.calls.splice(0);
  hit = t.$('row-star').firstElementChild;
  await t.emit('articleStarChanged', { id: 1, isStarred: true });
  const layer = t.$('rf-motion-layer');
  assert.equal(layer.parentElement, t.doc.body);
  assert.equal(layer.getAttribute('aria-hidden'), 'true');
  assert.ok(layer.hasAttribute('inert'));
  assert.equal(layer.children.length, 6);
  for (const span of layer.children) {
    assert.equal(span.tagName, 'SPAN');
    assert.deepEqual(Array.from(span.attributes, (a) => a.name), ['style']);
    assert.deepEqual([span.style.left, span.style.top], ['50px', '20px']);
  }
  const moved = t.calls.filter((c) => c.target.parentElement === layer);
  assert.equal(moved.length, 6);
  assert.deepEqual([moved[0].params.opacity[0], moved[0].params.translate[0]], [1, '0px 0px']);
  assert.equal(new Set(Array.from(layer.children, (s) => s.getAttribute('style'))).size, 6);
  t.calls.splice(0).forEach((c) => c.finish());
  await wait();
  assert.equal(layer.children.length, 0, 'gone on finish');

  // Two bursts at most; the timer takes them away when nothing reports an end.
  hit = null;
  t.doc.elementFromPoint = () => t.doc.querySelector('#row-star');
  for (let i = 0; i < 3; i++) {
    await t.emit('articleStarChanged', { id: 1, isStarred: false });
    await t.emit('articleStarChanged', { id: 1, isStarred: true });
  }
  assert.equal(layer.children.length, 12);
  await wait(600);
  assert.equal(layer.children.length, 0);
});

test('motion state: read changes play read-dot once per real change and never touch the row', async (tc) => {
  const t = await load(tc, row);
  app(t);
  await t.emit('articleReadChanged', { id: 1, isRead: true });
  await t.emit('articleReadChanged', { id: 1, isRead: true });
  assert.deepEqual(t.played(), ['read-dot dot']);
  assert.deepEqual(t.calls.splice(0).map((c) => [c.target.id, c.params.scale[0], 'opacity' in c.params]), [['dot', 1.6, false]]);

  // Mark-on-scroll changes the row without an event: the row is the truth.
  t.$('article-row-1').dataset.isRead = 'false';
  await t.emit('articleReadChanged', { id: 1, isRead: true });
  assert.deepEqual(t.played(), ['read-dot dot']);
  t.calls.splice(0);
  await t.emit('articleReadChanged', { id: 1, isRead: false });
  assert.deepEqual(t.calls.splice(0).map((c) => [c.target.id, c.params.scale[0], c.params.opacity[0]]), [['dot', 0.4, 0]]);
  assert.equal(t.$('article-row-1').getAttribute('style'), null);
});

test('motion state: archive pops the indicator and the buttons and takes no FLIP snapshot', async (tc) => {
  const t = await load(tc, row + panel);
  app(t);
  await t.emit('articleArchiveChanged', { id: 1, isArchived: true });
  await t.emit('articleArchiveChanged', { id: 1, isArchived: true });
  assert.deepEqual(t.played().sort(), ['pop bar-archive', 'pop head-archive', 'pop mark']);
  await t.emit('articleArchiveChanged', { id: 1, isArchived: false });
  assert.deepEqual(t.played().sort(), ['pop bar-archive', 'pop head-archive'], 'the hidden indicator stays still');

  t.$('article-list').insertAdjacentHTML('beforeend', '<div id="next">next</div>');
  await wait(150);
  t.w.Element.prototype.getBoundingClientRect = function () {
    const top = this.id === 'next' && t.$('article-row-1') ? 40 : 10;
    return { top, bottom: top + 20, left: 0, right: 100, width: 100, height: 20 };
  };
  await t.emit('articleArchiveChanged', { id: 1, isArchived: true });
  t.played();
  t.$('article-row-1').remove();
  await wait();
  assert.deepEqual(t.played(), []);
});
