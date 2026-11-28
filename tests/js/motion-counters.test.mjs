// Counters, the mark-all wave, finished AI blocks and busy-in of
// static/js/ui/motion-presets.js (motion design §6.4.1 point 8, §6.4.4, §6.4.6). The
// shipped htmx.min.js runs every request over a fake XHR next to the real motion.js;
// anime.waapi is a stub.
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
  t2.sent = sent;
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

// The pops since the last call, as "id peak".
function pops(t) {
  return t.calls.splice(0).filter((c) => c.params.scale && !c.params.opacity)
    .map((c) => (c.target.parentElement.id || c.target.id) + ' ' + c.params.scale[1]);
}
async function ajax(t, target, response, swap = 'innerHTML') {
  t.w.htmx.ajax('GET', '/fragment', { target, swap });
  await t.reply(200, response);
}
const badge = (n) => '<span class="mark-read-badge">' + n + '</span>';
const sidebar = (counts) => counts.map((n, i) => '<a hx-get="/v' + i + '"><span id="feed-badge-' + i + '">' + badge(n) + '</span></a>').join('');

test('motion counters: the text is final at once and one change seen by the observer and by afterSettle pops once', async (tc) => {
  const t = await load(tc, '<div id="sidebar"><a hx-get="/all"><span id="all">' + badge('1,200') + '</span></a>'
    + '<span id="label-badge-3">' + badge(4) + '</span></div>'
    + '<div id="article-list"><span id="head"><span data-view-unread-count>9</span></span></div>'
    + '<span id="mobile-title-count" class="hidden"></span>');
  assert.deepEqual(pops(t), [], 'first sight');

  // In place, as app.js writes: a new text node, then the same node rewritten.
  const first = t.doc.querySelector('#all .mark-read-badge');
  first.textContent = '1,199';
  await wait();
  assert.deepEqual(pops(t), ['all 1.15']);
  first.firstChild.data = '1,198';
  await wait();
  assert.deepEqual(pops(t), ['all 1.15']);
  t.doc.querySelector('[data-view-unread-count]').textContent = '8';
  await wait();
  assert.deepEqual(pops(t), ['head 1.15']);

  // An OOB swap: the observer and afterSettle both see it.
  const nodes = t.doc.querySelectorAll('*').length;
  await ajax(t, 'body', '<span id="label-badge-3" hx-swap-oob="innerHTML">' + badge(5) + '</span>', 'none');
  assert.equal(t.doc.querySelector('#label-badge-3').textContent, '5');
  assert.deepEqual(pops(t), ['label-badge-3 1.15']);
  await ajax(t, 'body', '<span id="label-badge-3" hx-swap-oob="innerHTML">' + badge(5) + '</span>', 'none');
  assert.deepEqual(pops(t), [], 'the same number');
  assert.equal(t.doc.querySelectorAll('*').length, nodes, 'no new nodes');
  assert.equal(t.doc.querySelector('#label-badge-3').innerHTML, badge(5));

  // Hidden, then shown again: nothing to compare with.
  const title = t.$('mobile-title-count');
  title.textContent = '3';
  title.className = '';
  await wait();
  title.className = 'hidden';
  await wait();
  title.textContent = '7';
  title.className = '';
  await wait();
  assert.deepEqual(pops(t), []);
  title.textContent = '6';
  await wait();
  assert.equal(pops(t).length, 1);
});

test('motion counters: a jump of more than one peaks higher, at most 8 pop at once, a poll sidebar swap pops only changed numbers', async (tc) => {
  const ten = Array.from({ length: 10 }, () => 5);
  const t = await load(tc, '<div id="sidebar" hx-get="/sidebar" hx-trigger="sidebarRefresh from:body">' + sidebar(ten) + '</div>'
    + '<span id="plain" data-motion-count>1</span>');
  t.$('plain').textContent = '4';
  await wait();
  assert.deepEqual(t.calls.splice(0).map((c) => { c.finish(); return c.params.scale[1]; }), [1.25]);

  t.w.htmx.trigger(t.doc.body, 'sidebarRefresh');
  await t.reply(200, sidebar([5, 6, 5, 9, 5, 5, 5, 5, 5, 5]));
  const polled = t.calls.splice(0);
  assert.deepEqual(polled.map((c) => c.target.parentElement.id + ' ' + c.params.scale[1]),
    ['feed-badge-1 1.15', 'feed-badge-3 1.25']);
  polled.forEach((c) => c.finish());
  await wait();

  t.w.htmx.trigger(t.doc.body, 'sidebarRefresh');
  await t.reply(200, sidebar(Array.from({ length: 10 }, () => 20)));
  const burst = t.calls.splice(0);
  assert.equal(burst.length, 8);
  burst.forEach((c) => c.finish());
  await wait();
  t.doc.querySelector('#feed-badge-9 span').textContent = '21';
  await wait();
  assert.equal(pops(t).length, 1, 'room again');
});

test('motion counters: a re-estimate pops only the changed numbers of Catch me up, once each', async (tc) => {
  const span = (name, text) => '<span id="catchup-estimate-' + name + '" data-motion-count>' + text + '</span>';
  const estimate = (count, cost, model) => '<div><span>' + span('count', count) + ' articles</span></div>'
    + '<div><span>Estimated cost: ' + span('cost', '~$' + cost) + ' (' + span('articles', count) + ' articles x ' + model + ')</span></div>';
  const t = await load(tc, '<div id="catchup-estimate"><div>Select filters to see article count</div><div></div></div>');
  const ask = async (html) => {
    t.w.htmx.ajax('GET', '/htmx/catch-me-up/estimate', { target: '#catchup-estimate', swap: 'innerHTML' });
    await t.reply(200, html);
    const popped = t.calls.splice(0);
    popped.forEach((c) => c.finish());
    await wait();
    return popped.map((c) => c.target.id.replace('catchup-estimate-', '') + ' ' + c.params.scale[1]).sort();
  };

  assert.deepEqual(await ask(estimate('10', '0.0100', 'gpt-4o')), [], 'a first sight never pops');
  assert.deepEqual(await ask(estimate('11', '0.0125', 'gpt-4o')), ['articles 1.15', 'cost 1.25', 'count 1.15']);
  assert.deepEqual(await ask(estimate('11', '0.0125', 'gpt-4.1')), [], 'the model name is no counter');
  assert.deepEqual(await ask(estimate('11', '0.0126', 'gpt-4.1')), ['cost 1.15']);
});

test('motion wave: mark-all ripples over at most 12 visible unread dots, 15 ms apart, within 300 ms, without popping counters itself', async (tc) => {
  const row = (i, read, extra = '') => '<div class="article-row" data-is-read="' + read + '" ' + extra + '><span id="d' + i + '" class="rf-unread-dot"></span></div>';
  const t = await load(tc, '<div id="article-list">' + row(0, true) + row(1, false, 'hidden')
    + Array.from({ length: 14 }, (_, i) => row(i + 2, false)).join('') + '</div>'
    + '<div id="sidebar"><span id="feed-badge-1">' + badge(14) + '</span></div>');
  await t.emit('rf:markedall', { count: 0 });
  assert.deepEqual(t.played(), []);
  await t.emit('rf:markedall', { count: 14, stamp: null });
  assert.deepEqual(t.played(), ['mark-all-wave article-list']);
  const calls = t.calls.splice(0);
  assert.deepEqual(calls.map((c) => c.target.id), Array.from({ length: 12 }, (_, i) => 'd' + (i + 2)));
  assert.deepEqual(calls.map((c) => c.params.delay), Array.from({ length: 12 }, (_, i) => i * 15));
  assert.ok(calls.every((c) => c.params.scale[0] === 1.6 && c.params.delay + c.params.duration <= 300));
});

const stub = (id, extra = '') => '<div id="' + id + '" hx-get="/poll" hx-trigger="every 5s" hx-swap="outerHTML" ' + extra + '>busy</div>';

test('motion ai: a poll stub replaced by the finished block fades it up; a stub replaced by a stub does not', async (tc) => {
  const t = await load(tc, stub('ai-summary-1') + '<div id="ai-context-1" class="ai-loading-indicator">wait</div>'
    + '<div id="ai-summary-2">old</div>');
  const poll = async (response) => {
    t.w.htmx.trigger(t.$('ai-summary-1'), 'hx:poll:trigger');
    t.w.htmx.ajax('GET', '/poll', { target: '#ai-summary-1', swap: 'outerHTML' });
    await t.reply(200, response);
    await wait();
  };
  await poll(stub('ai-summary-1'));
  assert.deepEqual(t.played(), [], 'still busy');
  await poll('<div id="ai-summary-1" class="done">summary</div>');
  assert.deepEqual(t.played(), ['fade-up ai-summary-1']);
  await poll('<div id="ai-summary-1">again</div>');
  assert.deepEqual(t.played(), [], 'finished to finished');

  await ajax(t, '#ai-context-1', '<div id="ai-context-1">context</div>', 'outerHTML');
  await wait();
  assert.deepEqual(t.played(), ['fade-up ai-context-1']);
  await ajax(t, '#ai-summary-2', '<div id="ai-summary-2">new</div>', 'outerHTML');
  await wait();
  assert.deepEqual(t.played(), [], 'it was no stub');
});

// htmx settles 20 ms after a swap: the new block would be painted, then hidden by its
// entrance.
test('motion ai: the swaps its entrances wait for settle in the same task', async (tc) => {
  const t = await load(tc, stub('ai-summary-1') + '<div id="ai-summary-2">none</div><div id="other">x</div>');
  const now = async (response) => {
    for (let i = 0; i < 100 && !t.sent.length; i++) await wait(10);
    const xhr = t.sent.shift();
    xhr.status = 200;
    xhr.response = xhr.responseText = response;
    xhr.responseURL = new URL(xhr.path, t.w.location).href;
    xhr.onload();
    return t.played();
  };
  t.w.htmx.ajax('GET', '/poll', { target: '#ai-summary-1', swap: 'outerHTML' });
  assert.deepEqual(await now('<div id="ai-summary-1">summary</div>'), ['fade-up ai-summary-1']);
  await t.emit('summaryStarted', { id: 2 });
  t.w.htmx.ajax('GET', '/poll', { target: '#ai-summary-2', swap: 'outerHTML' });
  assert.deepEqual(await now(stub('ai-summary-2')), ['busy-in ai-summary-2']);
  // Any other swap keeps htmx's settle delay.
  t.w.htmx.ajax('GET', '/poll', { target: '#other', swap: 'innerHTML' });
  await now('<span>y</span>');
  assert.ok(t.$('other').classList.contains('htmx-settling') || t.$('other').querySelector('.htmx-added'));
});

test('motion busy: summaryStarted makes the swapped-in spinner fade in after 150 ms', async (tc) => {
  const t = await load(tc, '<div id="ai-summary-1">none</div>');
  // As app.js does on document, after the layer's capture listener.
  t.doc.addEventListener('summaryStarted', (e) => {
    const block = t.$('ai-summary-' + e.detail.id);
    if (block) t.w.htmx.ajax('GET', '/poll', { target: block, swap: 'outerHTML' });
  });
  await t.emit('summaryStarted', { id: 9 });
  await t.emit('summaryStarted', { id: 1 });
  await t.reply(200, stub('ai-summary-1'));
  await wait();
  assert.deepEqual(t.played(), ['busy-in ai-summary-1']);
  const [call] = t.calls.splice(0);
  assert.deepEqual([call.params.opacity[0], call.params.delay, call.params.duration], [0, 150, 125]);

  // The next poll answers with a spinner again: no second fade.
  await ajax(t, '#ai-summary-1', stub('ai-summary-1'), 'outerHTML');
  await wait();
  assert.deepEqual(t.played(), []);
});
