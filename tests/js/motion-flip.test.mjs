// FLIP of static/js/ui/motion-presets.js (motion design §6.4.2): when a child of a FLIP
// container is removed or hidden, the siblings that moved slide from their old place.
// The shipped htmx.min.js runs every request over a fake XHR next to the real motion.js;
// anime.waapi is a stub.
//
// jsdom has no layout: an element sits under its siblings that are not hidden, each
// data-h px high (20 by default); the top-level elements start at 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const JS = path.join(ROOT, 'backend', 'app', 'static', 'js');
const wait = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
// Longer than a frame and than the layer's fallback timer for one.
const FRAME = 150;

async function load(t, body) {
  const dom = new JSDOM('<!doctype html><html data-rf-motion-trace><head></head><body>' + body + '</body></html>',
    { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://readfine.test/' });
  const w = dom.window;
  const doc = w.document;
  t.after(() => w.close());
  w.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
  const hidden = (el) => el.hasAttribute('hidden') || el.classList.contains('hidden');
  w.Element.prototype.getBoundingClientRect = function () {
    let top = 0;
    for (let s = this.previousElementSibling; s && this.parentElement !== doc.body; s = s.previousElementSibling) {
      if (!hidden(s)) top += Number(s.getAttribute('data-h') || 20);
    }
    const height = this.matches('#article-list, [data-motion-flip]') ? 600 : 20;
    return { top, bottom: top + height, left: 0, right: 300, width: 300, height, x: 0, y: top };
  };
  w.Element.prototype.checkVisibility = function () { return !this.closest('[hidden], .hidden'); };
  const calls = [];
  w.anime = {
    waapi: {
      animate(target, params) {
        calls.push({ target, params });
        return { animations: [{ cancel() {} }], revert() {} };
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

  const t2 = { w, doc, sent, $: (id) => doc.getElementById(id) };
  // The flips since the last call, as "id from".
  t2.flips = () => calls.splice(0).filter((c) => c.params.translate && !c.params.opacity)
    .map((c) => (c.target.id || c.target.className) + ' ' + c.params.translate[0]);
  t2.played = () => Array.from(w.RFMotion.trace.splice(0), (p) => p.name + ' ' + (p.target.id || p.target.className))
    .filter((p) => !p.startsWith('press'));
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
  // jsdom events are never trusted; flip its internal flag during the dispatch.
  t2.trust = (el, type = 'click', init = {}) => {
    const Event = type === 'keydown' ? w.KeyboardEvent : w.MouseEvent;
    const event = new Event(type, { bubbles: true, cancelable: true, button: 0, ...init });
    w.addEventListener(type, () => {
      const impl = Object.getOwnPropertySymbols(event).find((s) => s.description === 'impl');
      event[impl].isTrusted = true;
    }, { capture: true, once: true });
    el.dispatchEvent(event);
    assert.equal(event.isTrusted, true, 'the jsdom trust trick works');
  };
  // What a module does synchronously when the event reaches it.
  t2.on = (type, fn) => doc.body.addEventListener(type, fn);
  t2.emit = (type, detail) => doc.body.dispatchEvent(new w.CustomEvent(type, { bubbles: true, detail }));
  return t2;
}

const row = (id, extra = '') => '<div class="article-row" id="' + id + '" data-article-id="' + id.slice(1) + '" ' + extra + '>' + id + '</div>';
const rows = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => row('r' + (from + i))).join('');
const chips = '<ul id="chips" data-motion-flip>' + ['c1', 'c2', 'c3'].map((id) => '<li id="' + id + '">' + id + '</li>').join('') + '</ul>';

test('motion flip: a synchronous removal after a click moves only shifted siblings, at most 10', async (tc) => {
  const t = await load(tc, '<div id="article-list">' + row('r1')
    + '<div id="inline-article-detail"><button id="close">x</button></div>' + rows(2, 14) + '</div>');
  t.on('click', (e) => { if (e.target.id === 'close') t.$('inline-article-detail').remove(); });
  t.trust(t.$('close'));
  await wait();
  assert.deepEqual(t.flips(), Array.from({ length: 10 }, (_, i) => 'r' + (i + 2) + ' 0px 20px'));

  // The story collapse: the members under a row go, from a click on that row's toggle.
  await wait(FRAME);
  t.on('click', (e) => { if (e.target.id === 'r12') { t.$('r2').remove(); t.$('r3').remove(); } });
  t.trust(t.$('r12'));
  await wait();
  assert.deepEqual(t.flips(), ['r4', 'r5', 'r6', 'r7', 'r8', 'r9', 'r10', 'r11', 'r12', 'r13'].map((id) => id + ' 0px 40px'));

  // Escape with nothing focused acts on the list.
  await wait(FRAME);
  t.on('keydown', () => t.$('r13').remove());
  t.trust(t.doc.body, 'keydown', { key: 'Escape' });
  await wait();
  assert.deepEqual(t.flips(), ['r14 0px 20px']);
});

test('motion flip: a snapshot without a removal in the same task is dropped, and a later removal plays nothing', async (tc) => {
  const t = await load(tc, '<div id="article-list">' + rows(1, 4) + '</div>');
  t.trust(t.$('r4'));
  await wait(FRAME);
  t.$('r1').remove();
  await wait();
  assert.deepEqual(t.flips(), [], 'later than a frame');

  t.on('click', () => { if (t.$('r2')) t.$('r2').remove(); });
  t.$('r4').click();
  await wait();
  assert.equal(t.$('r2'), null);
  assert.deepEqual(t.flips(), [], 'a script click takes no snapshot');

  // A trusted pointerup is a cause too, and hiding counts like removing.
  t.on('pointerup', () => t.$('r3').classList.add('hidden'));
  t.trust(t.$('r4'), 'pointerup');
  await wait();
  assert.deepEqual(t.flips(), ['r4 0px 20px']);
});

test('motion flip: an OOB delete answering a user request flips, one answering a poll does not, a same-id OOB replacement does not', async (tc) => {
  const t = await load(tc, chips + '<button id="apply" hx-post="/apply" hx-swap="none">apply</button>'
    + '<div id="poll" hx-get="/poll" hx-trigger="sidebarRefresh from:body" hx-swap="none"></div>');
  t.$('apply').click();
  await wait(FRAME);
  await t.reply('<li id="c1" hx-swap-oob="delete"></li>');
  assert.equal(t.$('c1'), null);
  assert.deepEqual(t.flips(), ['c2 0px 20px', 'c3 0px 20px']);

  // The snapshot ends with its request.
  t.$('chips').insertAdjacentHTML('afterbegin', '<li id="c0">c0</li>');
  await wait(FRAME);
  t.$('c0').remove();
  await wait();
  assert.deepEqual(t.flips(), [], 'after the request');

  // A request that removes nothing leaves no snapshot behind either.
  t.$('chips').insertAdjacentHTML('afterbegin', '<li id="c9">c9</li>');
  t.$('apply').click();
  await t.reply('<li id="c9" hx-swap-oob="outerHTML">c9</li>');
  await wait(FRAME);
  t.$('c9').remove();
  await wait();
  assert.deepEqual(t.flips(), [], 'after a request that only replaced');

  t.w.htmx.trigger(t.doc.body, 'sidebarRefresh');
  await t.reply('<li id="c2" hx-swap-oob="delete"></li>');
  assert.equal(t.$('c2'), null);
  assert.deepEqual(t.flips(), [], 'a poll');

  t.$('chips').insertAdjacentHTML('beforeend', '<li id="c4">c4</li>');
  await wait(FRAME);
  t.$('apply').click();
  await t.reply('<li id="c3" data-h="60" hx-swap-oob="outerHTML">taller</li>');
  assert.equal(t.$('c3').textContent, 'taller');
  assert.deepEqual(t.flips(), [], 'a replacement is not a removal');
});

test('motion flip: swapping the whole container and articleArchiveChanged take no snapshot', async (tc) => {
  const t = await load(tc, '<div id="article-list"><button id="view" hx-get="/view" hx-target="#article-list">view</button>'
    + rows(1, 3) + '</div>'
    + '<button id="del" data-rf-delete="label:7">delete</button>'
    + '<ul data-motion-flip><li id="l7" data-rf-delete-key="label:7">7</li><li id="l8">8</li></ul>');
  t.trust(t.$('view'));
  await t.reply(row('r9') + row('r3'));
  assert.deepEqual(t.flips(), []);

  await wait(FRAME);
  t.emit('articleArchiveChanged', { id: 9, isArchived: true });
  t.$('r9').remove();
  await wait();
  assert.deepEqual(t.flips(), [], 'archive');

  t.emit('rf:markedall', { count: 1 });
  t.$('r3').insertAdjacentHTML('beforebegin', row('r2'));
  await wait(FRAME);
  t.emit('rf:markedall', { count: 1 });
  t.$('r2').setAttribute('hidden', '');
  await wait();
  assert.deepEqual(t.flips(), ['r3 0px 20px'], 'the control: a domain event that is a cause');

  // The delayed delete: the trigger sits outside, its row is found by the key.
  await wait(FRAME);
  t.on('click', (e) => { if (e.target.id === 'del') t.$('l7').hidden = true; });
  t.trust(t.$('del'));
  await wait();
  assert.deepEqual(t.flips(), ['l8 0px 20px']);
});

test('motion flip: savedArticleRemoved removes the row, the siblings flip and the empty state fades up', async (tc) => {
  const t = await load(tc, '<div id="article-list">' + rows(1, 3) + '</div>'
    + '<main id="article-detail"><article id="article-content-2">two</article></main>');
  // As app.js does on <body>.
  t.on('savedArticleRemoved', (e) => {
    t.doc.querySelector('#article-list .article-row[data-article-id="' + e.detail.id + '"]').remove();
    if (t.$('article-content-' + e.detail.id)) t.$('article-detail').innerHTML = '<div id="empty">Select an article</div>';
  });
  t.emit('savedArticleRemoved', { id: 2 });
  await wait();
  assert.deepEqual(t.played().sort(), ['fade-up empty', 'flip r3']);

  await wait(FRAME);
  t.emit('savedArticleRemoved', { id: 1 });
  await wait();
  assert.deepEqual(t.played(), ['flip r3'], 'no panel to empty');
});
