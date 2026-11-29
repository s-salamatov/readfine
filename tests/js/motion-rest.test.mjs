// The stage 4 part of the motion layer (motion design §6.3, §6.4.4, §6.9): saved and
// reverted settings, forms, the assistant, Catch me up, Sources, indicators, skeletons
// and what a full page load reports. The shipped htmx.min.js runs every request over a
// fake XHR next to the real motion.js and motion-presets.js; anime.waapi is a stub, and
// the layer's trace and the stub's calls say what played.
//
// jsdom has no layout: an element sits at data-top (default 0), 300 x 20 px, 1 x 1 under
// .sr-only; checkVisibility() is false under [hidden] or .hidden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const JS = path.join(ROOT, 'backend', 'app', 'static', 'js');
const wait = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
// Polls the condition: under load a fixed sleep may end before, or long after, it.
async function until(condition, what) {
  for (let i = 0; i < 1000 && !condition(); i++) await wait(10);
  assert.ok(condition(), what);
}

async function load(t, body, { reduced = false } = {}) {
  const dom = new JSDOM('<!doctype html><html data-rf-motion-trace><head></head><body>' + body + '</body></html>',
    { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://readfine.test/' });
  const w = dom.window;
  const doc = w.document;
  t.after(() => w.close());
  w.matchMedia = (q) => ({ matches: reduced, media: q, addEventListener() {}, removeEventListener() {} });
  w.scrollTo = () => {};
  w.Element.prototype.scrollIntoView = () => {};
  w.Element.prototype.getBoundingClientRect = function () {
    const top = Number(this.getAttribute('data-top') || 0);
    const side = this.classList.contains('sr-only') ? 1 : 0;
    const width = side || 300;
    const height = side || 20;
    return { top, bottom: top + height, left: 0, right: width, width, height, x: 0, y: top };
  };
  w.Element.prototype.checkVisibility = function () { return !this.closest('[hidden], .hidden'); };
  const calls = [];
  const stopped = [];
  w.anime = {
    waapi: {
      animate(target, params) {
        calls.push({ target, params });
        return { animations: [{ cancel() { stopped.push(target); } }], revert() {} };
      },
    },
  };
  const sent = [];
  w.XMLHttpRequest = class extends w.EventTarget {
    constructor() { super(); this.upload = new w.EventTarget(); this.headers = {}; }
    open(method, p) { this.path = p; }
    setRequestHeader() {}
    overrideMimeType() {}
    getAllResponseHeaders() {
      return Object.entries(this.headers).map(([k, v]) => k + ': ' + v + '\r\n').join('');
    }
    getResponseHeader(n) {
      const key = Object.keys(this.headers).find((k) => k.toLowerCase() === n.toLowerCase());
      return key ? this.headers[key] : null;
    }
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
  const name = (el) => el.id || el.getAttribute('class') || el.tagName.toLowerCase();
  const t2 = { w, doc, $, calls, stopped, sent };
  // What played since the last call, as "preset target"; presses aside unless asked.
  t2.played = ({ presses = false } = {}) => Array.from(w.RFMotion.trace.splice(0),
    (p) => p.name + ' ' + name(p.target)).filter((p) => presses || !p.startsWith('press'));
  // The anime calls since the last call.
  t2.taken = () => calls.splice(0);
  t2.fire = (type, detail, target = doc.body) => target.dispatchEvent(new w.CustomEvent(type, { bubbles: true, detail }));
  t2.next = async () => {
    for (let i = 0; i < 100 && !sent.length; i++) await wait(10);
    const xhr = sent.shift();
    assert.ok(xhr, 'a request was sent');
    return xhr;
  };
  t2.answer = async (xhr, response = '', headers = {}) => {
    xhr.status = 200;
    xhr.headers = headers;
    xhr.response = xhr.responseText = response;
    xhr.responseURL = new URL(xhr.path, w.location).href;
    xhr.onload();
    await wait();
  };
  t2.reply = async (response, headers) => t2.answer(await t2.next(), response, headers);
  t2.ajax = async (target, response, { swap = 'innerHTML', source, verb = 'GET' } = {}) => {
    w.htmx.ajax(verb, '/fragment', { target, swap, source });
    await t2.reply(response);
  };
  return t2;
}

const plain = (v) => JSON.parse(JSON.stringify(v));
const shaken = (id) => ['attention ' + id, 'attention-ring ' + id];

test('motion rest: attention shakes on translate only within --t-fast-max, confirm and attention-ring are CSS classes, fade-up takes a bounded dx', async (tc) => {
  const t = await load(tc, '<div id="box"></div>');
  const M = t.w.RFMotion;
  const box = t.$('box');
  assert.deepEqual(plain([M.presets.attention.keys, M.presets.attention.budget, M.presets.attention.frequent]),
    [['translate'], 165, true]);
  M.play('attention', box);
  const [call, extra] = t.taken();
  assert.equal(extra, undefined);
  assert.deepEqual(Object.keys(call.params).sort(), ['delay', 'duration', 'ease', 'onComplete', 'translate']);
  assert.deepEqual(plain(call.params.translate),
    ['0px 0px', '-4px 0px', '4px 0px', '-4px 0px', '4px 0px', '-2px 0px', 'none']);
  assert.ok(call.params.duration <= 165);

  for (const [preset, cls, budget] of [['confirm', 'rf-confirm', 300], ['attention-ring', 'rf-attention-ring', 165]]) {
    assert.deepEqual(plain([M.presets[preset].css, M.presets[preset].keys, M.presets[preset].budget]), [cls, [], budget]);
    assert.ok(M.play(preset, box), preset);
    assert.ok(box.classList.contains(cls));
    box.dispatchEvent(Object.assign(new t.w.Event('animationend'), { animationName: cls }));
    assert.ok(!box.classList.contains(cls), preset + ' removed on animationend');
    assert.equal(M.activeCount(), 1, 'only the attention is still live');
  }
  assert.equal(t.calls.length, 0, 'a class preset asks anime for nothing');

  for (const [preset, opts, expected] of [
    ['fade-up-short', { dx: 4, dy: 0 }, '4px 0px'], ['fade-up-short', { dx: -4, dy: 0 }, '-4px 0px'],
    ['fade-up-short', { dx: 30, dy: 0 }, '0px 0px'], ['fade-up-short', { dx: '4', dy: 0 }, '0px 0px'],
    ['fade-up', { dx: 8 }, '8px 8px'], ['fade-up', undefined, '0px 8px'],
  ]) {
    M.play(preset, box, opts);
    assert.equal(t.taken()[0].params.translate[0], expected, preset + ' ' + JSON.stringify(opts));
  }
});

const radios = (name, ...ids) => ids.map((id, i) => '<label><input type="radio" class="sr-only" name="' + name
  + '" id="' + id + '" value="' + id + '"' + (i ? ' checked' : '') + '><span id="' + id + '-face" style="display: block">x</span></label>').join('');
const SETTINGS = '<input type="checkbox" role="switch" name="sw" id="sw"><select name="sel" id="sel"><option>a</option></select>'
  + '<fieldset>' + radios('theme', 'light', 'dark') + '</fieldset><input name="away" id="away" data-top="5000">'
  + '<button id="chip" hx-post="/settings/relevance/suggestions/apply" hx-swap="none">+ x</button>'
  + '<textarea id="relevance_terms">a</textarea>';

test('motion rest: a saved setting rings its visible face once, a reverted one gets attention and no confirm; segmented radios ring their span and press on it', async (tc) => {
  const t = await load(tc, SETTINGS);
  for (const [field, face] of [['sw', 'sw'], ['sel', 'sel'], ['theme', 'dark-face']]) {
    t.fire('rf:settingsaved', { field, value: 'x' });
    assert.deepEqual(t.played(), ['confirm ' + face], field);
    assert.ok(t.$(face).classList.contains('rf-confirm'));
    t.fire('rf:settingreverted', { field });
    assert.deepEqual(t.played(), shaken(face), field + ' reverted');
  }
  t.fire('rf:settingsaved', { field: 'away' });
  t.fire('rf:settingsaved', { field: 'no-such-field' });
  assert.deepEqual(t.played(), [], 'out of view, unknown');

  t.$('light-face').dispatchEvent(new t.w.MouseEvent('pointerdown', { bubbles: true }));
  assert.deepEqual(t.played({ presses: true }), ['press light-face']);

  const rung = () => t.w.RFMotion.trace.some((p) => p.name === 'confirm');
  t.fire('relevance-terms-saved', {});
  await until(rung, 'rung with nothing to swap');
  assert.deepEqual(t.played(), ['confirm relevance_terms'], 'with nothing to swap');
  // The real order: the event, then the list swapped in out of band.
  const old = t.$('relevance_terms');
  t.$('chip').click();
  await t.reply('<textarea id="relevance_terms" hx-swap-oob="true">a, b</textarea>',
    { 'HX-Trigger': 'relevance-terms-saved' });
  await until(() => rung() && t.$('relevance_terms') !== old, 'rung after the swap');
  // Read at once: the layer's safety timer takes the class off later.
  assert.ok(t.$('relevance_terms').classList.contains('rf-confirm'), 'on the new list, kept past the settle');
  // Past the fallback timer, which was set first and so has fired by now: one ring only.
  await wait(t.w.RFMotion.tokens.fast + 50);
  assert.deepEqual(t.played(), ['confirm relevance_terms'], 'once');

  const red = await load(tc, SETTINGS, { reduced: true });
  red.fire('rf:settingsaved', { field: 'sw' });
  red.fire('rf:settingreverted', { field: 'theme' });
  red.fire('relevance-terms-saved', {});
  await wait(200);
  assert.deepEqual(red.played({ presses: true }), []);
  assert.equal(red.calls.length, 0);
  assert.equal(red.doc.querySelector('.rf-confirm, .rf-attention-ring'), null);
});

test('motion rest: busy-in starts on beforeSend on the request\'s indicators only, is stopped on afterRequest, and a held indicator is not played twice', async (tc) => {
  const t = await load(tc, '<button id="a" hx-post="/a" hx-swap="none" hx-indicator="#one">a</button>'
    + '<button id="b" hx-post="/b" hx-swap="none" hx-indicator="#two">b</button>'
    + '<button id="c" hx-post="/c" hx-swap="none" hx-indicator="#one">c</button>'
    + '<button id="d" hx-post="/d" hx-swap="none">d<span class="htmx-indicator" id="inside">…</span></button>'
    + '<span class="htmx-indicator" id="one">…</span><span class="htmx-indicator" id="two">…</span>');
  const seen = [];
  t.doc.addEventListener('htmx:beforeRequest', () => seen.push(t.played().length));
  t.$('a').click();
  const a = await t.next();
  assert.deepEqual(seen, [0], 'nothing before htmx marks the indicator');
  assert.deepEqual(t.played(), ['busy-in one']);
  const [call] = t.taken();
  assert.equal(call.params.delay, 150);
  assert.equal(call.params.opacity[0], 0);

  t.$('c').click();
  const c = await t.next();
  assert.deepEqual(t.played(), [], 'the indicator is held by the first request');
  t.$('b').click();
  const b = await t.next();
  assert.deepEqual(t.played(), ['busy-in two']);
  await t.answer(c);
  await t.answer(b);
  assert.deepEqual(t.stopped.map((el) => el.id), ['two'], 'only its own request stops a fade');
  await t.answer(a);
  assert.deepEqual(t.stopped.map((el) => el.id), ['two', 'one']);
  assert.equal(t.w.RFMotion.activeCount(), 0);
  assert.equal(t.$('one').getAttribute('style'), null);

  t.$('d').click();
  const d = await t.next();
  assert.deepEqual(t.played(), ['busy-in inside'], 'an indicator under the requester');
  d.onerror();
  await wait();
  assert.deepEqual(t.stopped.map((el) => el.id), ['two', 'one', 'inside'], 'a failed request ends it too');
  t.$('a').click();
  await t.next();
  assert.deepEqual(t.played(), ['busy-in one'], 'released: the next request fades it again');
});

const readingForm = (error) => '<form id="reading-form" hx-post="/settings/reading/save" hx-target="#reading-form" hx-swap="outerHTML">'
  + '<input id="set-ok" name="tz"><input id="set-n" name="n"' + (error ? ' aria-invalid="true" aria-describedby="help set-n-error"' : '') + '>'
  + (error ? '<p id="set-n-error">Enter a whole number</p>' : '')
  + '<button type="submit" id="save">Save</button></form>'
  + '<span id="range" hx-swap-oob="true">1</span><span id="range2" hx-swap-oob="true">2</span>';

test('motion rest: a form error shakes the first invalid field and fades its error text, a clean POST rings the form\'s submit button, a boosted body swap fades the main, a poll plays nothing, the welcome error fades and shakes its input', async (tc) => {
  const t = await load(tc, readingForm(false)
    + '<form id="other" hx-post="/other" hx-target="#other-out"><button type="submit" id="go">Go</button><div id="other-out"></div></form>'
    + '<form id="poll-form"><div id="poll" hx-get="/poll" hx-trigger="every 600s, kick"></div></form>'
    + '<form id="welcome" hx-post="/welcome" hx-target="#welcome-error" hx-swap="innerHTML">'
    + '<input type="checkbox" id="w-box"><textarea id="w-terms"></textarea><p id="welcome-error"></p></form>'
    + '<form id="boost" hx-boost="true" action="/profile" method="post"><button type="submit">Save</button></form>');
  const submit = (id) => t.$(id).requestSubmit();

  submit('reading-form');
  await t.reply(readingForm(true));
  assert.deepEqual(t.played(), [...shaken('set-n'), 'fade-up-short set-n-error'], 'once for all its settled elements, no confirm');

  submit('reading-form');
  await t.reply(readingForm(false));
  assert.deepEqual(t.played(), ['confirm save']);

  await t.ajax('#reading-form', readingForm(false), { swap: 'outerHTML', source: t.$('set-ok') });
  assert.deepEqual(t.played(), [], 'a GET rings nothing');
  submit('other');
  await t.reply('<p>done</p>');
  assert.deepEqual(t.played(), [], 'only the sticky Save bar answers success');

  t.w.htmx.trigger(t.$('poll'), 'kick');
  await t.reply('<input aria-invalid="true" id="polled">');
  assert.deepEqual(t.played(), []);

  submit('welcome');
  await t.reply('Pick three topics.');
  assert.deepEqual(t.played(), ['fade-up-short welcome-error', ...shaken('w-terms')]);
  submit('welcome');
  await t.reply('');
  assert.deepEqual(t.played(), [], 'emptied');

  submit('boost');
  await t.reply('<body><main id="page"><input id="p-name" aria-invalid="true" aria-describedby="p-name-error">'
    + '<p id="p-name-error">Required</p></main></body>');
  assert.deepEqual(t.played(), ['fade-up page', ...shaken('p-name'), 'fade-up-short p-name-error']);
});

const pageChat = (messages, error) => '<div id="rf-assistant-chat"><div id="general-chat-messages">'
  + messages.map(([role, id]) => '<div class="rf-assistant-message" data-role="' + role + '" id="' + id + '">x</div>').join('')
  + '</div>' + (error ? '<div class="alert" data-chat-error id="server-error">e</div>' : '')
  + '<div class="rf-assistant-compose"><button id="send" hx-post="/htmx/ai-chat" hx-target="#rf-assistant-chat" hx-swap="outerHTML">Send</button></div></div>';
const articleChat = (messages) => '<div id="chat-area-5"><div id="chat-messages-5">' + messages + '</div>'
  + '<div class="shrink-0 pt-2"><button id="send5" hx-post="/htmx/articles/5/ai-chat" hx-target="#chat-area-5" hx-swap="outerHTML"></button></div></div>';
const configs = (...ids) => '<div data-rf-catchup-list><ul id="catchup-configs-list">'
  + ids.map((i) => '<li id="catchup-config-' + i + '"><div id="config-menu-container-' + i + '" class="hidden">'
    + '<div id="config-menu-' + i + '" class="hidden"><button>Rename</button><button>Delete</button></div></div></li>').join('') + '</ul></div>';

test('motion rest: the user\'s chat bubble slides in from the right, the typing indicator, a cleared or restored transcript play nothing, the reply fades up once, a chat error shakes; Catch me up results fade up but its polls do not; briefing lists and Sources results cascade; a skeleton fades in; a success toast pops its tick', async (tc) => {
  const t = await load(tc, pageChat([]) + articleChat('') + '<div id="catchup-result">Configure filters.</div>'
    + '<div id="catchup-configs-list-wrapper">' + configs(1) + '</div><div id="feed-test-result"></div>'
    + '<div id="host"></div><div id="article-list"></div><div id="toaster"></div>');
  const add = (id, html) => { t.$(id).insertAdjacentHTML('beforeend', html); };
  const step = async (what, action, expected) => {
    await action();
    await wait();
    assert.deepEqual(t.played(), expected, what);
  };
  const bubble = (id, cls) => '<div id="' + id + '" ' + cls + '>hi</div>';

  for (const [box, own, cls] of [['general-chat-messages', 'u1', 'data-role="user"'], ['chat-messages-5', 'u5', 'class="justify-end"']]) {
    t.taken();
    await step(box + ': own message', () => {
      const node = t.doc.createElement('div');
      node.innerHTML = bubble(own, cls) + bubble(own + '-typing', '');
      t.$(box).append(node.firstChild);
      t.$(box).append(node.firstChild);
    }, ['fade-up-short ' + own]);
    assert.equal(t.taken()[0].params.translate[0], '4px 0px');
    await step(box + ': cleared', () => t.$(box).replaceChildren(), []);
    await step(box + ': restored', () => {
      t.$(box).innerHTML = bubble('r1' + box, cls) + bubble('r2' + box, 'class="justify-start"');
    }, []);
  }
  await step('a transcript new in the batch', () => add('host', '<div id="chat-messages-9">' + bubble('n', '')
    + bubble('n-typing', '') + '</div>'), []);

  await step('the reply', async () => {
    t.$('send').click();
    await t.reply(pageChat([['user', 'q'], ['assistant', 'answer']]));
  }, ['fade-up answer']);
  await step('a server error', async () => {
    t.$('send').click();
    await t.reply(pageChat([['user', 'q2'], ['assistant', 'old']], true));
  }, shaken('server-error'));
  await step('the article reply', async () => {
    t.$('send5').click();
    await t.reply(articleChat('<div class="justify-end" id="q5">q</div><div class="justify-start" id="a5">a</div>'));
  }, ['fade-up a5']);
  await step('an error the module inserts', () => {
    const area = t.$('chat-area-5');
    const error = t.doc.createElement('div');
    error.id = 'js-error';
    error.setAttribute('data-chat-error', '');
    area.insertBefore(error, area.querySelector('.shrink-0.pt-2'));
  }, shaken('js-error'));

  const stub = '<div id="stub" hx-get="/htmx/catch-me-up/jobs/j" hx-trigger="load delay:600s" hx-target="#catchup-result">…</div>';
  await step('a poll stub', () => t.ajax('#catchup-result', stub, { verb: 'POST' }), []);
  await step('the result, on the stub\'s own request', () => t.ajax('#catchup-result',
    '<div id="briefing" class="prose">done</div>', { source: t.$('stub') }), ['fade-up briefing']);
  await step('the same result again', () => t.ajax('#catchup-result', '<div id="briefing" class="prose">done</div>'), []);

  await step('a new configuration', () => t.ajax('#catchup-configs-list-wrapper', configs(1, 2, 3)),
    ['list-enter catchup-configs-list-wrapper']);
  assert.deepEqual(t.taken().slice(-2).map((c) => c.target.id), ['catchup-config-2', 'catchup-config-3']);
  await step('one deleted', () => t.ajax('#catchup-configs-list-wrapper', configs(1, 2)), []);
  await step('a configuration menu', () => {
    t.$('config-menu-container-1').classList.remove('hidden');
    t.$('config-menu-1').classList.remove('hidden');
  }, ['menu-in config-menu-1']);

  await step('feeds found', () => t.ajax('#feed-test-result', '<div class="alert" id="warn"><ul><li id="f1">a</li><li id="f2">b</li></ul></div>'),
    ['list-enter feed-test-result']);
  assert.deepEqual(t.taken().slice(-2).map((c) => c.target.id), ['f1', 'f2']);
  await step('one result', () => t.ajax('#feed-test-result', '<div class="alert" id="ok">Feed OK</div>'),
    ['list-enter feed-test-result']);
  assert.equal(t.taken().at(-1).target.id, 'ok');

  const skeletons = (p, n) => Array.from({ length: n }, (_, i) => '<div class="skeleton" id="' + p + i + '"></div>').join('');
  await step('skeletons, at most ten', () => add('host', '<div>' + skeletons('s', 12) + '</div>'),
    Array.from({ length: 10 }, (_, i) => 'fade-up-short s' + i));
  await step('not in the article list', () => add('article-list', skeletons('l', 2)), []);

  const toast = (id, category) => '<div class="toast" id="' + id + '" data-category="' + category
    + '"><div class="toast-content"><svg id="' + id + '-icon"></svg></div></div>';
  await step('a success toast', () => add('toaster', toast('ok-toast', 'success')),
    ['toast-in ok-toast', 'pop ok-toast-icon']);
  await step('an error toast', () => add('toaster', toast('bad-toast', 'error')), ['toast-in bad-toast']);
});

const table = (...ids) => '<div id="feeds-list"><table><tbody>' + ids.map((i) => '<tr id="source-row-' + i
  + '"><td>x</td></tr>').join('') + '</tbody></table></div>';

test('motion rest: rf:sourceschanged with an id flashes that row after the table refresh, without an id the new rows, OPML nothing; first paint shakes [data-motion=attention] once; no stage-4 preset puts opacity on an input whose inline opacity a module writes', async (tc) => {
  const t = await load(tc, '<div id="other"></div>' + table(1, 2)
    + '<div id="auth-error" data-motion="attention">Wrong password</div><div id="fresh" data-motion="flash">x</div>'
    + '<div id="below" data-motion="attention" data-top="5000">x</div>'
    + '<input type="checkbox" id="dim" name="dim" style="opacity: 0.35">');
  assert.deepEqual(t.played(), [...shaken('auth-error'), 'flash fresh'], 'first paint, in view only');
  assert.ok(t.$('auth-error').hasAttribute('data-motion-done'));
  t.w.RFMotion.enter(t.doc);
  t.$('auth-error').hidden = true;
  await wait();
  t.$('auth-error').hidden = false;
  await wait();
  assert.deepEqual(t.played(), [], 'not an entrance: once');

  const refresh = (...ids) => t.ajax('#feeds-list', table(...ids), { swap: 'outerHTML' });
  t.fire('rf:sourceschanged', { kind: 'edit', id: 2 });
  await t.ajax('#other', '<p>x</p>');
  assert.deepEqual(t.played(), [], 'another swap does not take the wait');
  await refresh(1, 2);
  assert.deepEqual(t.played(), ['flash source-row-2']);
  await refresh(1, 2);
  assert.deepEqual(t.played(), [], 'one refresh');
  t.fire('rf:sourceschanged', { kind: 'scrape' });
  await refresh(1, 2, 3, 4, 5);
  assert.deepEqual(t.played(), ['flash source-row-3', 'flash source-row-4'], 'the new rows, at most two');
  t.fire('rf:sourceschanged', { kind: 'opml' });
  await refresh(1, 2, 3, 4, 5, 6);
  assert.deepEqual(t.played(), []);

  t.taken();
  for (const preset of ['attention', 'attention-ring', 'confirm']) t.w.RFMotion.play(preset, t.$('dim'));
  t.fire('rf:settingsaved', { field: 'dim' });
  t.fire('rf:settingreverted', { field: 'dim' });
  assert.ok(t.calls.length > 0);
  for (const call of t.calls) assert.ok(!(call.target === t.$('dim') && 'opacity' in call.params));
  assert.equal(t.$('dim').style.opacity, '0.35');

  // WR-3 audit: where modules write these inline styles. A new writer must be checked
  // against the presets of its element.
  const writers = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      const rel = path.relative(JS, file).split(path.sep).join('/');
      if (entry.isDirectory()) { if (entry.name !== 'vendor') walk(file); continue; }
      if (!rel.endsWith('.js') || ['htmx.min.js', 'ui/motion.js', 'ui/motion-presets.js'].includes(rel)) continue;
      fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (/\.style\.(opacity|translate|scale)\b/.test(line)) writers.push(rel + ':' + (i + 1));
      });
    }
  })(JS);
  assert.deepEqual(writers.sort(), [
    'catchup.js:203', 'catchup.js:215', 'catchup.js:226', 'catchup.js:232', 'filter-edit.js:274',
    'filter-edit.js:291', 'label-selector.js:27', 'scope-selector.js:27',
  ]);
});
