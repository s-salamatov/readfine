// Article entrances and the j/k cursor flash of static/js/ui/motion-presets.js (motion
// design §6.4.1, the article target; §6.4.4, j/k). The shipped htmx.min.js runs every
// request over a fake XHR next to the real motion.js; anime.waapi is a stub.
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

const row = (id, extra = '') => '<div class="article-row" id="' + id + '" ' + extra + '>' + id + '</div>';
// As article_detail.html: the chat modal sits beside the article.
const article = (id, extra = '') => '<div id="wrap-' + id + '"><article id="' + id + '" data-article-id="1" ' + extra + '>text</article>'
  + '<div class="fixed inset-0 hidden">chat</div></div>';
const noPress = (t) => t.played().filter((p) => !p.startsWith('press'));

test('motion article: a swap without a transition fades the new article in, never its wrapper', async (tc) => {
  const t = await load(tc, '<main id="article-detail" data-motion-transition="detail"></main>');
  await t.ajax('#article-detail', article('a1'));
  assert.deepEqual(noPress(t), ['fade-up-short a1']);
  assert.deepEqual(t.animated(), ['a1']);
  assert.ok(t.$('a1').hasAttribute('data-motion-done'));

  // A swap inside the open article is not a new article.
  t.$('a1').innerHTML = '<div id="block">b</div>';
  await t.ajax('#block', '<span>done</span>');
  assert.deepEqual(noPress(t), []);

  await t.ajax('#article-detail', article('a2'));
  assert.deepEqual(noPress(t), ['fade-up-short a2'], 'the next one');
});

test('motion article: a transitioned swap or a hidden panel plays nothing', async (tc) => {
  const t = await load(tc, '<div id="article-list">' + row('r1', 'hx-get="/a/1" hx-target="#article-detail"') + '</div>'
    + '<main id="article-detail" data-motion-transition="detail"></main>', { layout: '3' });
  t.trust(t.$('r1'));
  await t.reply(article('a1'));
  assert.ok(t.$('a1'), 'the article swapped in');
  assert.deepEqual(noPress(t), [], 'the transition is the animation');

  t.$('article-detail').setAttribute('hidden', '');
  await t.ajax('#article-detail', article('a2'));
  assert.deepEqual(noPress(t), [], 'hidden panel');

  t.$('article-detail').removeAttribute('hidden');
  await t.ajax('#article-detail', article('a3', 'data-top="5000"'));
  assert.deepEqual(noPress(t), [], 'out of view');
  assert.deepEqual(t.animated().filter((n) => n.startsWith('a')), []);
});

test('motion article: the inline article fades up after settle', async (tc) => {
  const t = await load(tc, '<div id="article-list"><div id="inline-article-detail">'
    + '<div id="inline-article-detail-content"></div></div></div>');
  await t.ajax('#inline-article-detail-content', article('a1'));
  assert.deepEqual(noPress(t), ['fade-up a1']);
  assert.deepEqual(t.animated(), ['a1']);
  await t.ajax('#inline-article-detail-content', article('a2'));
  assert.deepEqual(noPress(t), ['fade-up a2']);

  // In the task of the swap itself: htmx's 20 ms settle delay would paint the article
  // once before its fade hid it.
  t.w.htmx.ajax('GET', '/fragment', { target: '#inline-article-detail-content', swap: 'innerHTML' });
  for (let i = 0; i < 100 && !t.sent.length; i++) await wait(10);
  const xhr = t.sent.shift();
  xhr.status = 200;
  xhr.response = xhr.responseText = article('a4');
  xhr.responseURL = new URL(xhr.path, t.w.location).href;
  xhr.onload();
  assert.deepEqual(noPress(t), ['fade-up a4']);
});

test('motion article: a keyboard-opened row flashes; a trusted click on it and an untrusted click on its star do not', async (tc) => {
  const t = await load(tc, '<div id="article-list"><div class="article-row" id="r1"><button id="star" data-star-btn>s</button></div></div>');
  t.trust(t.$('r1'));
  assert.deepEqual(noPress(t), []);
  t.$('star').click();
  assert.deepEqual(noPress(t), []);
  t.$('r1').click();
  assert.deepEqual(noPress(t), ['flash r1']);
  assert.ok(t.$('r1').classList.contains('rf-flash'));
});
