// The reveals of the motion layer (motion design §6.4.2, §6.5, §6.7): what becomes
// visible, or is built by a module, and what the registry of
// static/js/ui/motion-presets.js plays for it: <details>, tab panels, the label picker,
// a pending delete and its Undo, the offline banner, the logout dialog and the long
// press on a sidebar row. htmx, motion.js, motion-presets.js and, for the pending
// delete, the real ui/toast.js and ui/pending.js; anime.waapi is a stub and the layer's
// trace says what played.
//
// jsdom has no layout: an element sits under its siblings that are not hidden, each
// 20 px high, plus its data-top; checkVisibility() is false under [hidden], .hidden or
// a closed <details> (its <summary> aside).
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

async function load(t, body, modules = []) {
  const dom = new JSDOM('<!doctype html><html data-rf-motion-trace><head></head><body>' + body + '</body></html>',
    { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://readfine.test/' });
  const w = dom.window;
  const doc = w.document;
  t.after(() => w.close());
  w.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
  const hidden = (el) => el.hasAttribute('hidden') || el.classList.contains('hidden');
  w.Element.prototype.getBoundingClientRect = function () {
    let top = Number(this.getAttribute('data-top') || 0);
    for (let s = this.previousElementSibling; s && this.parentElement !== doc.body; s = s.previousElementSibling) {
      if (!hidden(s)) top += 20;
    }
    const height = this.matches('[data-motion-flip]') ? 600 : 20;
    return { top, bottom: top + height, left: 0, right: 300, width: 300, height, x: 0, y: top };
  };
  w.Element.prototype.checkVisibility = function () {
    return !this.closest('[hidden], .hidden') && !this.closest('details:not([open]) > :not(summary)');
  };
  w.anime = { waapi: { animate: () => ({ animations: [{ cancel() {} }], revert() {} }) } };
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
  for (const file of ['htmx.min.js', 'ui/motion.js', 'ui/motion-presets.js', ...modules]) {
    const script = doc.createElement('script');
    script.textContent = fs.readFileSync(path.join(JS, file), 'utf8');
    doc.head.appendChild(script);
  }
  w.htmx.process(doc.body);
  await wait();

  const t2 = { w, doc, sent, $: (id) => doc.getElementById(id) };
  const name = (el) => el.id || el.className;
  // What played since the last call, as "preset target"; presses aside.
  t2.played = () => Array.from(w.RFMotion.trace.splice(0), (p) => p.name + ' ' + name(p.target))
    .filter((p) => !p.startsWith('press'));
  t2.ajax = async (target, response, swap = 'innerHTML') => {
    w.htmx.ajax('GET', '/fragment', { target, swap });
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
  t2.trust = (el) => {
    const event = new w.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    w.addEventListener('click', () => {
      const impl = Object.getOwnPropertySymbols(event).find((s) => s.description === 'impl');
      event[impl].isTrusted = true;
    }, { capture: true, once: true });
    el.dispatchEvent(event);
  };
  return t2;
}

test('motion reveals: details open, a revealed tab panel and the label picker answer once per reveal; closing, an htmx-request class change and re-filling the open picker play nothing', async (tc) => {
  const t = await load(tc, '<details id="det"><summary id="sum">More</summary><p id="p1">a</p><p id="p2">b</p>'
    + '<p id="hid" hidden>c</p><p id="far" data-top="5000">d</p></details>'
    + '<details id="long"><summary>All</summary>' + Array.from({ length: 12 }, (_, i) => '<p id="l' + i + '">x</p>').join('')
    + '</details><details open id="shown"><summary>Open</summary><p>x</p></details>'
    + '<div data-motion-skip><details id="skip"><summary>S</summary><p>x</p></details></div>'
    + '<dialog id="dlg"><p>x</p></dialog>'
    + '<div role="tabpanel" id="tab1">1</div><div role="tabpanel" id="tab2" hidden>2</div>'
    + '<div role="tabpanel" id="tabfar" data-top="5000" hidden>3</div>'
    + '<div id="label-picker" class="hidden"></div>');
  assert.deepEqual(t.played(), [], 'nothing on first paint');

  for (const round of [1, 2]) {
    t.$('det').open = true;
    await wait();
    assert.deepEqual(t.played(), ['fade-up-short p1', 'fade-up-short p2'], 'details, round ' + round);
    t.$('det').open = false;
    await wait();
    assert.deepEqual(t.played(), [], 'closing');
  }
  t.$('long').open = true;
  await wait();
  assert.deepEqual(t.played(), Array.from({ length: 10 }, (_, i) => 'fade-up-short l' + i), 'at most 10');
  t.$('skip').open = true;
  await wait();
  // A dialog (and a popover) fires toggle too; so may a closed <details>.
  t.$('dlg').setAttribute('open', '');
  t.$('dlg').dispatchEvent(new t.w.Event('toggle'));
  t.$('det').dispatchEvent(new t.w.Event('toggle'));
  await wait();
  assert.deepEqual(t.played(), []);

  for (const round of [1, 2]) {
    t.$('tab1').setAttribute('hidden', '');
    t.$('tab2').removeAttribute('hidden');
    t.$('tabfar').removeAttribute('hidden');
    await wait();
    assert.deepEqual(t.played(), ['fade-up-short tab2'], 'a panel in view, round ' + round);
    t.$('tab2').classList.add('htmx-request');
    await wait();
    t.$('tab2').classList.remove('htmx-request');
    t.$('tab2').removeAttribute('hidden');
    await wait();
    assert.deepEqual(t.played(), []);
    t.$('tab2').setAttribute('hidden', '');
    t.$('tabfar').setAttribute('hidden', '');
    t.$('tab1').removeAttribute('hidden');
    await wait();
    assert.deepEqual(t.played(), ['fade-up-short tab1']);
  }
  // Hidden and shown within one batch: it never went away.
  t.$('tab1').setAttribute('hidden', '');
  t.$('tab1').removeAttribute('hidden');
  await wait();
  assert.deepEqual(t.played(), []);

  const picker = t.$('label-picker');
  for (const round of [1, 2]) {
    picker.classList.remove('hidden');
    await wait();
    assert.deepEqual(t.played(), ['pop label-picker'], 'picker, round ' + round);
    picker.classList.add('htmx-request');
    await wait();
    await t.ajax('#label-picker', '<button id="lab">News</button>');
    picker.classList.remove('htmx-request');
    await wait();
    assert.ok(t.$('lab'));
    assert.deepEqual(t.played(), [], 're-filled while open');
    picker.classList.add('hidden');
    await wait();
    assert.deepEqual(t.played(), [], 'closing');
  }
});

test('motion reveals: a <details> inserted open is painted as it is; only a later opening by the user or a script plays', async (tc) => {
  const t = await load(tc, '<div id="swapped"></div><div id="host"></div>');
  const inner = (id, open) => '<form><details id="' + id + '"' + (open ? ' open' : '') + '><summary>S</summary><p id="'
    + id + '-p">x</p></details></form>';
  const det = (id) => t.$(id);

  await t.ajax('#swapped', inner('in', true));
  assert.equal(det('in').open, true);
  assert.deepEqual(t.played(), [], 'nested in a swap');
  // Inserted by a module, the <details> itself being the added node.
  t.$('host').innerHTML = '<details id="own" open><summary>S</summary><p id="own-p">x</p></details>';
  await wait();
  assert.deepEqual(t.played(), [], 'inserted by a script');

  for (const id of ['in', 'own']) {
    det(id).open = false;
    await wait();
    det(id).open = true;
    await wait();
    assert.deepEqual(t.played(), ['fade-up-short ' + id + '-p'], 'opened again: ' + id);
  }

  await t.ajax('#swapped', inner('shut', false));
  assert.deepEqual(t.played(), []);
  det('shut').open = true;
  await wait();
  assert.deepEqual(t.played(), ['fade-up-short shut-p'], 'inserted closed, then opened');
});

const pendingRow = (id) => '<li id="' + id + '" data-rf-delete-key="label:' + id.slice(1) + '">' + id
  + '<button id="del-' + id + '" data-rf-delete="label:' + id.slice(1) + '" data-rf-delete-label="' + id + '">x</button></li>';
const sidebarRow = (id, classes, buttons) => '<div class="' + classes + '" id="' + id + '">'
  + buttons.map((b) => '<button id="' + id + '-' + b + '" data-action="' + b + '">' + b + '</button>').join('') + '</div>';

test('motion reveals: a pending delete flips its neighbours, Undo brings the row back with fade-up and flash, the empty text and the separator fade in, a hide pass plays nothing; the banner enters from above only from empty; the logout panel pops; a long press pops the row\'s button', async (tc) => {
  const t = await load(tc, '<div id="toaster"></div>'
    + '<div data-rf-pending-list><ul id="ul" data-motion-flip>' + pendingRow('r1') + pendingRow('r2') + pendingRow('r3')
    + '</ul><p id="empty" data-rf-pending-empty hidden>None</p></div>'
    + '<div data-rf-pending-list id="split">'
    + '<div data-rf-delete-key="feed:1" id="f1">1</div><hr id="sep" data-rf-pending-sep>'
    + '<div data-rf-delete-key="feed:2" id="f2">2</div></div>'
    + '<div id="swapped"></div>'
    + '<div data-rf-slot="offline-banner" id="slot"></div>'
    + sidebarRow('lab', 'mark-read-row', ['mark-read'])
    + sidebarRow('feed', 'mark-read-row feed-nav-row', ['feed-refresh', 'mark-read']),
  ['ui/toast.js', 'ui/pending.js']);
  // The delete batch fails: the third way a row comes back.
  t.w.fetch = () => Promise.reject(new Error('offline'));
  t.w.console.warn = () => {};
  // The toasts' own answers aside: toast-in, and the fade of a title (an h2 with no name).
  const rows = () => t.played().filter((p) => !p.startsWith('toast-in') && p !== 'fade-up-short ');

  // Delete (click -> schedule -> hideRows): the rows below slide up.
  t.trust(t.$('del-r1'));
  await wait();
  assert.equal(t.$('r1').hidden, true);
  assert.deepEqual(rows(), ['flip r2', 'flip r3']);

  // Undo (restoreRows): the row is back.
  await wait(FRAME);
  t.doc.querySelector('#toaster [data-toast-action]').click();
  await wait();
  assert.equal(t.$('r1').hidden, false);
  assert.deepEqual(rows(), ['fade-up r1', 'flash r1']);

  // The last rows go: the empty text and, with a row on each side again, the separator.
  for (const id of [1, 2, 3]) t.w.RFPending.schedule({ kind: 'label', id, label: 'l' + id });
  await wait();
  assert.equal(t.$('empty').hidden, false);
  assert.deepEqual(rows(), ['fade-up-short empty']);
  t.w.RFPending.schedule({ kind: 'feed', id: 2, label: 'two' });
  await wait();
  assert.equal(t.$('sep').hidden, true);
  assert.deepEqual(rows(), []);
  t.w.RFPending.undo('feed:2');
  await wait();
  assert.deepEqual(rows().sort(), ['fade-up f2', 'fade-up-short sep', 'flash f2']);

  // A failed send puts the rows back the same way.
  t.w.RFPending.flush('nav');
  await wait();
  assert.equal(t.$('r2').hidden, false);
  assert.deepEqual(rows().sort(), ['fade-up r1', 'fade-up r2', 'fade-up r3', 'flash r1', 'flash r2', 'flash r3']);

  // The hide pass on htmx:afterSwap: swapped-in pending rows stay hidden, and what it
  // reveals inside the new content is not a reveal.
  await wait(FRAME);
  t.w.RFPending.schedule({ kind: 'filter', id: 9, label: 'nine' });
  await wait();
  rows();
  await t.ajax('#swapped', '<div data-rf-pending-list><ul data-motion-flip><li id="g9" data-rf-delete-key="filter:9">9</li></ul>'
    + '<p id="empty2" data-rf-pending-empty hidden>None</p></div>');
  assert.equal(t.$('g9').hidden, true);
  assert.equal(t.$('empty2').hidden, false);
  assert.deepEqual(rows(), [], 'a hide pass');

  // The banner, as offline/page.js renders it.
  const slot = t.$('slot');
  const banner = (n) => '<div id="banner' + n + '" class="alert">Offline ' + n + '</div>';
  slot.innerHTML = banner(0);
  await wait();
  assert.deepEqual(t.played(), ['fade-up banner0']);
  slot.innerHTML = banner(1);
  await wait();
  assert.deepEqual(t.played(), [], 'a new count');
  slot.innerHTML = '';
  await wait();
  slot.innerHTML = banner(2);
  await wait();
  assert.deepEqual(t.played(), ['fade-up banner2'], 'from empty again');
  // A page without the slot: page.js appends one and fills it in the same task.
  slot.remove();
  await wait();
  const host = t.doc.createElement('div');
  host.setAttribute('data-rf-slot', 'offline-banner');
  t.doc.body.appendChild(host);
  host.innerHTML = banner(3);
  await wait();
  assert.deepEqual(t.played(), ['fade-up banner3']);

  // The logout dialog and the "Logging out…" overlay: the panel, not the scrim.
  for (const attr of ['data-rf-logout-dialog', 'data-rf-logout-busy']) {
    const modal = t.doc.createElement('div');
    modal.setAttribute(attr, '');
    modal.id = 'scrim';
    modal.innerHTML = '<div id="' + attr + '-panel">x</div>';
    t.doc.body.appendChild(modal);
    await wait();
    assert.deepEqual(t.played(), ['pop ' + attr + '-panel']);
    modal.remove();
    await wait();
  }

  // A long press (ui/shell.js adds touch-active): the buttons it shows.
  for (const round of [1, 2]) {
    t.$('lab').classList.add('touch-active');
    await wait();
    assert.deepEqual(t.played(), ['pop lab-mark-read'], 'round ' + round);
    t.$('lab').classList.add('htmx-request');
    await wait();
    assert.deepEqual(t.played(), [], 'another class on an active row');
    t.$('lab').classList.remove('touch-active', 'htmx-request');
    t.$('feed').classList.add('touch-active');
    await wait();
    assert.deepEqual(t.played().sort(), ['pop feed-feed-refresh', 'pop feed-mark-read']);
    t.$('feed').classList.remove('touch-active');
    await wait();
    assert.deepEqual(t.played(), []);
  }
});
