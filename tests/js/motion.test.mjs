// static/js/ui/motion.js is the motion layer: a classic script that wraps the vendored
// anime.js UMD (window.anime) as window.RFMotion. Motion must be instant under
// prefers-reduced-motion, every animation is capped at --t-slow, enter animations run
// once per element after an htmx swap, and View Transitions never overlap.
//
// Each test loads the real motion.js into jsdom next to a stub anime that records its
// calls, so the tests see exactly what motion.js asks anime.js to do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MOTION_JS = path.join(ROOT, 'backend', 'app', 'static', 'js', 'ui', 'motion.js');

function stubAnime() {
  const calls = { animate: [], set: [], stagger: [], spring: [], waapi: [] };
  const anime = {
    calls,
    animate(targets, params) {
      calls.animate.push({ targets, params });
      return { then: (fn) => Promise.resolve(fn && fn()) };
    },
    utils: {
      set(targets, props) { calls.set.push({ targets, props }); },
    },
    stagger(value, opts) { calls.stagger.push({ value, opts }); return () => value; },
    spring(opts) { calls.spring.push(opts); return 'spring-ease'; },
    // The engine presets use: waapi.animate records { target, params } and returns a
    // fake instance; params.onComplete(instance) finishes it.
    waapi: {
      animate(target, params) {
        const inst = { target, params, animations: [{ cancel() {} }], complete() {}, revert() {}, cancel() {} };
        calls.waapi.push(inst);
        return inst;
      },
      convertEase: () => 'linear(0, 1)',
    },
  };
  return anime;
}

// Read inside each test, so a missing motion.js fails every test, not the file.
function load({ reduced = false, anime = stubAnime(), body = '', head = '', setup } = {}) {
  const source = fs.readFileSync(MOTION_JS, 'utf8');
  const dom = new JSDOM('<!doctype html><html><head>' + head + '</head><body>' + body + '</body></html>', {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: 'https://readfine.test/',
    beforeParse(w) {
      if (anime) w.anime = anime;
      w.matchMedia = (q) => ({
        matches: q === '(prefers-reduced-motion: reduce)' ? reduced : false,
        media: q, addEventListener() {}, removeEventListener() {},
      });
      if (setup) setup(w);
    },
  });
  const w = dom.window;
  const script = w.document.createElement('script');
  script.textContent = source;
  w.document.head.appendChild(script);
  return { w, anime, source };
}

function afterSwap(w, target) {
  w.document.dispatchEvent(new w.CustomEvent('htmx:afterSwap', { detail: { target } }));
}

test('motion: the legacy JS-engine path is gone; spring is a no-op under reduced motion and without anime', () => {
  const { w, anime, source } = load({ reduced: true });
  // CSP: no eval, no Function constructor, no inline handler strings.
  assert.doesNotMatch(source, /\beval\s*\(|new\s+Function\b|\bon[a-z]+\s*=\s*["']/);
  assert.equal(w.RFMotion.reduced(), true);
  assert.equal(w.RFMotion.animate, undefined);
  assert.equal(w.RFMotion.stagger, undefined);
  assert.equal(w.RFMotion.spring({ bounce: 0.3 }), undefined);
  assert.equal(anime.calls.spring.length, 0, 'anime is not consulted');
  assert.deepEqual(Object.keys(w.RFMotion.tokens), ['fast', 'fastMax', 'med', 'medMax', 'slow']);
  assert.equal(load({ anime: null }).w.RFMotion.spring({ bounce: 0.3 }), undefined);
  assert.deepEqual({ ...w.RFMotion.tokens }, { fast: 125, fastMax: 165, med: 300, medMax: 400, slow: 700 });

  // Values come from the CSS variables; the minifier may write them in seconds.
  const vars = { '--t-fast': ' 100ms', '--t-fast-max': '.15s', '--t-med': '250ms', '--t-med-max': 'junk', '--t-slow': '.5s' };
  const parsed = load({
    setup(win) {
      const real = win.getComputedStyle.bind(win);
      win.getComputedStyle = (el, pseudo) => {
        const cs = real(el, pseudo);
        return { getPropertyValue: (name) => (name in vars ? vars[name] : cs.getPropertyValue(name)) };
      };
    },
  });
  assert.deepEqual({ ...parsed.w.RFMotion.tokens }, { fast: 100, fastMax: 150, med: 250, medMax: 400, slow: 500 });
});

test('motion: enter(root) plays each element once; motion.js alone plays nothing on afterSwap', () => {
  const { w, anime } = load({ body: '<div id="old" data-motion="fade-up"></div><main id="t"></main>' });
  const played = anime.calls.waapi;
  const target = w.document.getElementById('t');
  target.innerHTML = '<p data-motion="fade-up"></p><ul data-motion="list-enter"><li></li><li></li></ul>'
    + '<span data-motion="pop"></span><b data-motion="unknown"></b>';
  afterSwap(w, target);
  assert.equal(played.length, 0, 'a swap event alone plays nothing: entrances are wired elsewhere');
  assert.equal(target.querySelectorAll('[data-motion-done]').length, 0);

  w.RFMotion.enter(target);
  assert.equal(anime.calls.animate.length, 0, 'enter never uses the JS engine');
  assert.deepEqual(played.map((c) => c.target), [
    target.querySelector('p'), ...target.querySelectorAll('li'), target.querySelector('span'),
  ], 'one waapi.animate per element, list-enter per child');
  assert.deepEqual(played.map((c) => c.params.delay), [0, 0, 20, 0], 'list-enter staggers its children');
  for (const el of target.querySelectorAll('[data-motion]')) {
    assert.ok(el.hasAttribute('data-motion-done'), el.tagName + ' is marked done');
  }
  assert.ok(!w.document.getElementById('old').hasAttribute('data-motion-done'), 'only the root is scanned');

  w.RFMotion.enter(target);
  assert.equal(played.length, 4, 'a second call replays nothing');

  target.insertAdjacentHTML('beforeend', '<i data-motion="pop"></i>');
  w.RFMotion.enter(target);
  assert.equal(played.length, 5, 'only the new element runs');
  assert.equal(played[4].target, target.querySelector('i'));

  // The root itself can carry data-motion.
  const self = w.document.createElement('section');
  self.setAttribute('data-motion', 'fade-up');
  w.document.body.appendChild(self);
  w.RFMotion.enter(self);
  assert.equal(played[5].target, self);
});

test('motion: transition without opts keeps the old contract through the wrapper', async () => {
  const started = [];
  let stub;
  const withApi = load({
    setup(w) {
      stub = w.document.startViewTransition = (update) => {
        const vt = {
          skipped: 0,
          skipTransition() { this.skipped++; },
          finished: new Promise(() => {}),
          ready: Promise.reject(new Error('skipped')),
          updateCallbackDone: Promise.resolve(),
        };
        update();
        started.push(vt);
        return vt;
      };
    },
  });
  let updates = 0;
  assert.notEqual(withApi.w.document.startViewTransition, stub, 'the layer wraps it');
  withApi.w.RFMotion.transition(() => updates++);
  withApi.w.RFMotion.transition(() => updates++);
  assert.equal(started.length, 2);
  assert.equal(started[0].skipped, 1, 'the running transition is skipped first');
  assert.equal(started[1].skipped, 0);
  assert.equal(updates, 2);
  assert.ok(!withApi.w.document.documentElement.hasAttribute('data-rf-vt'), 'no scope, no attribute');

  // No API: update runs directly and synchronously.
  const bare = load();
  let ran = 0;
  const res = bare.w.RFMotion.transition(() => ran++);
  assert.equal(ran, 1);
  await res.finished;

  // Reduced motion with the API present: the API is not used.
  let calledApi = 0;
  const reduced = load({
    reduced: true,
    setup(w) { w.document.startViewTransition = () => { calledApi++; return {}; }; },
  });
  let ranReduced = 0;
  await reduced.w.RFMotion.transition(() => ranReduced++).finished;
  assert.equal(calledApi, 0);
  assert.equal(ranReduced, 1);
});
