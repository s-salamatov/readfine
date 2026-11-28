// The overlays of the motion layer (motion design §6.3, §6.4.2, §6.5): the stage 3
// presets, what the registry of static/js/ui/motion-presets.js answers when a dialog,
// sheet, menu, toast, palette result list or the phone sidebar shows up, and the two
// options motion.js takes for them. The real motion.js and motion-presets.js run over a
// stub anime.waapi; the layer's trace and the stub's calls say what played.
//
// jsdom has no layout: an element sits at data-top (default 0), 20 px high, and
// checkVisibility() is false under [hidden], .hidden or a closed <dialog>. showModal()
// and close() are polyfilled with the open attribute.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const JS = path.join(ROOT, 'backend', 'app', 'static', 'js');
const wait = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

async function load(t, body, { reduced = false, htmlAttrs = '' } = {}) {
  const dom = new JSDOM('<!doctype html><html data-rf-motion-trace ' + htmlAttrs + '><head></head><body>' + body
    + '</body></html>', { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://readfine.test/' });
  const w = dom.window;
  const doc = w.document;
  t.after(() => w.close());
  w.matchMedia = (q) => ({ matches: reduced, media: q, addEventListener() {}, removeEventListener() {} });
  w.Element.prototype.getBoundingClientRect = function () {
    const top = Number(this.getAttribute('data-top') || 0);
    return { top, bottom: top + 20, left: 0, right: 300, width: 300, height: 20, x: 0, y: top };
  };
  w.Element.prototype.checkVisibility = function () { return !this.closest('[hidden], .hidden, dialog:not([open])'); };
  const proto = w.HTMLDialogElement.prototype;
  proto.showModal = function () { this.setAttribute('open', ''); };
  proto.close = function () { this.removeAttribute('open'); };
  const calls = [];
  w.anime = {
    waapi: {
      animate(target, params) {
        calls.push({ target, params });
        return { animations: [{ cancel() {} }], revert() {} };
      },
    },
  };
  await new Promise((resolve) => w.addEventListener('load', resolve));
  for (const file of ['ui/motion.js', 'ui/motion-presets.js']) {
    const script = doc.createElement('script');
    script.textContent = fs.readFileSync(path.join(JS, file), 'utf8');
    doc.head.appendChild(script);
  }
  await wait();

  const $ = (id) => doc.getElementById(id);
  const name = (el) => el.id || el.className;
  return {
    w, doc, $, calls,
    // What played since the last call, as "preset target".
    played: () => Array.from(w.RFMotion.trace.splice(0), (p) => p.name + ' ' + name(p.target)),
    // The anime calls since the last call.
    taken: () => calls.splice(0),
    html: (el, markup) => { el.insertAdjacentHTML('beforeend', markup); return el.lastElementChild; },
  };
}

const plain = (v) => JSON.parse(JSON.stringify(v));

test('motion overlays: list-enter takes a smaller cap and step, fade-up a signed offset, both only within the tokens', async (tc) => {
  const t = await load(tc, '<ul id="list">' + Array.from({ length: 9 }, (_, i) => '<li id="i' + i + '">x</li>').join('')
    + '</ul><div id="box"></div>');
  const M = t.w.RFMotion;
  const delays = (opts) => {
    M.play('list-enter', t.$('list'), opts);
    return t.taken().map((c) => [c.params.delay, c.params.duration > 1 ? 'move' : 'hold']);
  };
  const full = Array.from({ length: 9 }, (_, i) => [i * 20, 'move']);
  assert.deepEqual(delays({ max: 6, step: 15 }), [0, 15, 30, 45, 60, 75].map((d) => [d, 'move'])
    .concat([[75, 'hold'], [75, 'hold'], [75, 'hold']]));
  for (const opts of [undefined, { max: 20, step: 40 }, { max: 10, step: 20 }, { max: 0, step: 0 },
    { max: 2.5, step: -5 }, { max: '3', step: '5' }]) {
    assert.deepEqual(delays(opts), full, JSON.stringify(opts));
  }

  const from = (preset, opts) => {
    M.play(preset, t.$('box'), opts);
    const [call] = t.taken();
    return call.params.translate[0];
  };
  for (const [preset, opts, expected] of [
    ['fade-up', undefined, '0px 8px'], ['fade-up', { dy: -8 }, '0px -8px'], ['fade-up', { dy: 3 }, '0px 3px'],
    ['fade-up', { dy: 30 }, '0px 8px'], ['fade-up', { dy: -9 }, '0px 8px'], ['fade-up', { dy: NaN }, '0px 8px'],
    ['fade-up', { dy: '-8' }, '0px 8px'], ['fade-up-short', { dy: -4 }, '0px -4px'],
    ['fade-up-short', { dy: -8 }, '0px 4px'],
  ]) assert.equal(from(preset, opts), expected, preset + ' ' + JSON.stringify(opts));
});

const SURFACES = '<dialog class="dialog" id="d"><div id="d-panel">x</div></dialog>'
  + '<dialog class="alert-dialog" id="a"><div id="a-panel">x</div></dialog>'
  + '<dialog class="command-dialog" id="c"><div class="command" id="c-panel">x</div></dialog>'
  + ['right', 'left', 'top', 'bottom', ''].map((side) => '<dialog class="drawer" id="s' + side + '"'
    + (side ? ' data-side="' + side + '"' : '') + '><div id="s' + side + '-panel">x</div></dialog>').join('')
  + '<dialog id="bare"><div id="bare-panel">x</div></dialog>'
  + '<div data-motion-skip><dialog class="dialog" id="k"><div id="k-panel">x</div></dialog></div>'
  + '<div id="search-modal-overlay" class="hidden fixed"><div data-action="close-search"></div>'
  + '<div id="search-modal-content" data-top="5000"></div></div>'
  + '<div id="feedback-modal-overlay" class="hidden fixed"><div data-action="close-feedback-modal"></div>'
  + '<div id="feedback-panel"><div id="feedback-modal-content"></div></div></div>';

test('motion overlays: an opening dialog, alert dialog, palette or sheet plays panel-in once on its panel, scale or the sheet\'s edge; the search and feedback overlays do so on reveal and not when their content is swapped', async (tc) => {
  const t = await load(tc, SURFACES);
  assert.deepEqual(t.played(), [], 'nothing on first paint');
  const scale = { scale: [0.95, 'none'] };
  const surfaces = [
    ['d', 'd-panel', scale], ['a', 'a-panel', scale], ['c', 'c-panel', scale],
    ['sright', 'sright-panel', { translate: ['100% 0px', 'none'] }],
    ['sleft', 'sleft-panel', { translate: ['-100% 0px', 'none'] }],
    ['stop', 'stop-panel', { translate: ['0px -100%', 'none'] }],
    ['sbottom', 'sbottom-panel', { translate: ['0px 100%', 'none'] }],
    ['s', 's-panel', { translate: ['0px 100%', 'none'] }],
  ];
  const frames = (call) => plain(Object.fromEntries(Object.entries(call.params)
    .filter(([k]) => k === 'scale' || k === 'translate')));
  for (const round of [1, 2]) {
    for (const [id, panel, expected] of surfaces) {
      t.$(id).showModal();
      await wait();
      assert.deepEqual(t.played(), ['panel-in ' + panel], id + ' round ' + round);
      const [call, extra] = t.taken();
      assert.equal(extra, undefined);
      assert.deepEqual(frames(call), expected, id);
      assert.ok(call.params.duration <= 400, id);
      t.$(id).querySelector('div').appendChild(t.doc.createElement('p'));
      t.$(id).classList.add('htmx-request');
      await wait();
      assert.deepEqual(t.played(), [], id + ': nothing while open');
      t.$(id).close();
      await wait();
      assert.deepEqual(t.played(), [], id + ': closing');
    }
  }
  t.$('bare').showModal();
  t.$('k').showModal();
  await wait();
  assert.deepEqual(t.played(), [], 'an unknown dialog, and data-motion-skip');
  // Swapped in and opened in the same task: it still opened.
  const late = t.html(t.doc.body, '<dialog class="dialog" id="late"><div id="late-panel">x</div></dialog>');
  late.showModal();
  await wait();
  assert.deepEqual(t.played(), ['panel-in late-panel']);
  t.taken();

  for (const [overlay, content, panel] of [
    ['search-modal-overlay', 'search-modal-content', 'search-modal-content'],
    ['feedback-modal-overlay', 'feedback-modal-content', 'feedback-panel'],
  ]) {
    for (const round of [1, 2]) {
      t.$(overlay).classList.remove('hidden');
      await wait();
      assert.deepEqual(t.played(), ['panel-in ' + panel], overlay + ' round ' + round + ', in view or not');
      assert.deepEqual(frames(t.taken()[0]), scale);
      t.$(content).innerHTML = '<p>loaded</p>';
      t.$(overlay).classList.add('htmx-settling');
      await wait();
      t.$(content).innerHTML = '';
      t.$(overlay).classList.add('hidden');
      await wait();
      assert.deepEqual(t.played(), [], overlay + ': filling and closing');
    }
  }

  const red = await load(tc, SURFACES, { reduced: true });
  for (const [id] of surfaces) red.$(id).showModal();
  red.$('search-modal-overlay').classList.remove('hidden');
  red.$('feedback-modal-overlay').classList.remove('hidden');
  await wait();
  assert.equal(red.calls.length, 0);
  assert.deepEqual(red.played(), []);
});

const menuitems = (id, n, extra = () => '') => Array.from({ length: n }, (_, i) => '<div role="menuitem" id="'
  + id + i + '" ' + extra(i) + '>x</div>').join('');
const paletteGroups = (id, n) => '<div role="group"><span role="heading">A</span>' + menuitems(id + 'a', 4)
  + '</div><div role="group">' + menuitems(id + 'b', n - 4) + '</div>';
const toast = (id) => '<div class="toast" id="' + id + '"><div class="toast-content"><section><h2 id="' + id
  + '-title">Saved</h2></section></div></div>';

test('motion overlays: a menu\'s items cascade in, at most 8, 12 ms apart, a plain popover\'s do not; a new toast plays toast-in, a changed title fades up, a new toast\'s own title does not; palette results cascade at most 6, 15 ms apart', async (tc) => {
  const t = await load(tc, '<div data-popover aria-hidden="true" id="pop"><div role="menu" id="menu">'
    + '<div role="menuitem" aria-hidden="true" id="gone">x</div>' + menuitems('m', 8)
    + '<div role="menuitemradio" id="radio">x</div><div role="menuitemcheckbox" id="check">x</div></div></div>'
    + '<div data-popover aria-hidden="true" id="plain"><button role="menuitem">x</button></div>'
    + '<div id="detail-share-picker" class="hidden"><button id="p1">a</button><button id="p2">b</button></div>'
    + '<div id="rf-palette-results"></div>');
  const cascade = () => t.taken().map((c) => c.target.id + ' ' + c.params.delay);

  for (const round of [1, 2]) {
    t.$('pop').setAttribute('aria-hidden', 'false');
    await wait();
    assert.deepEqual(t.played(), ['menu-in menu'], 'round ' + round);
    const made = t.taken();
    assert.deepEqual(made.map((c) => c.target.id + ' ' + c.params.delay),
      Array.from({ length: 8 }, (_, i) => 'm' + i + ' ' + i * 12));
    assert.deepEqual(plain(made[0].params.translate), ['0px -4px', 'none']);
    assert.equal(made[0].params.opacity[0], 0);
    assert.equal(made[0].params.duration, 125);
    t.$('pop').setAttribute('aria-hidden', 'true');
    await wait();
    assert.deepEqual(t.played(), []);
  }
  t.$('plain').setAttribute('aria-hidden', 'false');
  await wait();
  assert.deepEqual(t.played(), [], 'a popover without a menu');

  t.$('detail-share-picker').classList.remove('hidden');
  await wait();
  assert.deepEqual(t.played(), ['menu-in detail-share-picker']);
  assert.deepEqual(cascade(), ['p1 0', 'p2 12']);

  // The first toast brings its toaster with it, as ui/toast.js does on a page without one.
  const toaster = t.html(t.doc.body, '<div id="toaster"></div>');
  t.html(toaster, toast('t1'));
  t.$('t1-title').textContent = 'Saved.';
  await wait();
  assert.deepEqual(t.played(), ['toast-in t1'], 'a new toast; its own title says nothing');
  const [call] = t.taken();
  assert.deepEqual(plain([call.params.translate, call.params.scale]), [['0px 100%', 'none'], [0.96, 'none']]);
  t.$('t1-title').textContent = 'Deleted';
  await wait();
  assert.deepEqual(t.played(), ['fade-up-short t1-title']);
  toaster.appendChild(t.$('t1'));
  await wait();
  assert.deepEqual(t.played(), [], 'moving it is not an entrance');
  t.html(toaster, toast('t2'));
  await wait();
  assert.deepEqual(t.played(), ['toast-in t2']);
  t.taken();

  const box = t.$('rf-palette-results');
  for (const id of ['x', 'y']) {
    box.innerHTML = paletteGroups(id, 8);
    await wait();
    assert.deepEqual(t.played(), ['list-enter rf-palette-results'], 'results ' + id);
    const moved = t.taken();
    assert.deepEqual(moved.filter((c) => c.params.duration > 1).map((c) => c.target.id + ' ' + c.params.delay),
      [0, 1, 2, 3].map((i) => id + 'a' + i + ' ' + i * 15).concat([id + 'b0 60', id + 'b1 75']));
    assert.deepEqual(moved.filter((c) => c.params.duration === 1).map((c) => c.params.delay), [75, 75]);
  }
  box.innerHTML = '<p data-rf-palette-state="empty">Nothing</p>';
  await wait();
  box.innerHTML = '';
  await wait();
  assert.deepEqual(t.played(), [], 'a state paragraph, and clearing');
});

const SHELL = '<aside id="sidebar">x</aside><div id="mobile-sidebar-backdrop"></div>';
const PHONE = 'data-bucket="small" data-sidebar-mode="hideable-up"';

test('motion overlays: the phone sidebar slides in with its backdrop and out with the visibility exception, only in the hideable phone mode; sidebar-sheet is the only preset with an exception', async (tc) => {
  const painted = await load(tc, SHELL, { htmlAttrs: PHONE + ' class="mobile-sidebar-open"' });
  await wait();
  assert.deepEqual(painted.played(), [], 'first paint');

  const t = await load(tc, SHELL, { htmlAttrs: PHONE });
  const M = t.w.RFMotion;
  const root = t.doc.documentElement;
  assert.deepEqual(Object.keys(M.presets).filter((n) => 'exception' in M.presets[n]), ['sidebar-sheet']);
  assert.equal(M.presets['sidebar-sheet'].exception, 'visibility');
  for (const [name, spec] of Object.entries(M.presets)) {
    if (name === 'sidebar-sheet') continue;
    assert.ok(!spec.keys.includes('transform') && !spec.keys.includes('visibility'), name);
  }
  for (const [name, keys, budget] of [['panel-in', ['translate', 'scale'], 400],
    ['menu-in', ['opacity', 'translate'], 220], ['toast-in', ['translate', 'scale'], 400],
    ['sidebar-sheet', ['transform', 'visibility', 'opacity'], 400]]) {
    assert.deepEqual([...M.presets[name].keys], keys, name);
    assert.equal(M.presets[name].budget, budget, name);
    assert.equal(M.presets[name].frequent, false, name);
  }

  root.classList.add('mobile-sidebar-open');
  await wait();
  assert.deepEqual(t.played(), ['sidebar-sheet sidebar']);
  const [slide, fade] = t.taken();
  assert.equal(slide.target.id, 'sidebar');
  assert.deepEqual(plain(slide.params.transform), ['translateX(-100%)', 'none']);
  assert.equal('visibility' in slide.params, false);
  assert.equal(fade.target.id, 'mobile-sidebar-backdrop');
  assert.equal(fade.params.opacity[0], 0);
  assert.equal(fade.params.duration, 165);

  root.classList.add('htmx-request');
  root.classList.add('mobile-detail-open', 'story-detail-open', 'deeplink-detail-open', 'search-modal-open');
  await wait();
  root.classList.remove('mobile-detail-open', 'story-detail-open', 'search-modal-open');
  await wait();
  assert.deepEqual(t.played(), [], 'the other shell classes');

  root.classList.remove('mobile-sidebar-open');
  await wait();
  assert.deepEqual(t.played(), ['sidebar-sheet sidebar']);
  const out = t.taken();
  assert.equal(out.length, 1, 'the backdrop is gone at once');
  assert.deepEqual(plain(out[0].params.transform), ['translateX(0px)', 'none']);
  assert.deepEqual(plain(out[0].params.visibility), ['visible', 'visible']);
  assert.equal(out[0].params.duration, 165);
  assert.match(out[0].params.ease, /^cubic-bezier\(0\.4, ?0, ?1, ?1\)$/);
  assert.equal(t.$('sidebar').getAttribute('style'), null);

  // Opened and closed before the observer looked: nothing changed.
  root.classList.add('mobile-sidebar-open');
  root.classList.remove('mobile-sidebar-open');
  await wait();
  assert.deepEqual(t.played(), []);

  for (const attrs of ['data-bucket="large" data-sidebar-mode="hideable-up"',
    'data-bucket="small" data-sidebar-mode="pinned"', '']) {
    const other = await load(tc, SHELL, { htmlAttrs: attrs });
    other.doc.documentElement.classList.add('mobile-sidebar-open');
    await wait();
    other.doc.documentElement.classList.remove('mobile-sidebar-open');
    await wait();
    assert.deepEqual(other.played(), [], attrs);
  }
});
