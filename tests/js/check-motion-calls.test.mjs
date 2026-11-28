import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { motionCallHits, sourceFiles } from '../../scripts/check-motion-calls.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const T = 'backend/app/templates';
const JS = 'backend/app/static/js';
const MOTION = `${JS}/ui/motion.js`;
const PRESETS = `${JS}/ui/motion-presets.js`;

const hits = (path, text) => motionCallHits([{ path, text }]);
const rules = (path, text) => hits(path, text).map((h) => `${h.line} ${h.rule}`);

test('motion calls: the repository passes', () => {
  const files = sourceFiles(REPO);
  const paths = new Set(files.map((f) => f.path));
  for (const p of [MOTION, `${JS}/app.js`, `${JS}/ui/read.js`, `${JS}/feeds-settings.js`, `${T}/dev/ui.html`, `${T}/base.html`]) {
    assert.ok(paths.has(p), `${p} is scanned`);
  }
  for (const p of paths) {
    assert.ok(!p.includes('/vendor/') && !p.endsWith('/htmx.min.js'), `${p} is not scanned`);
    assert.match(p, /^backend\/app\/(static\/js\/.*\.js|templates\/.*\.html)$/);
  }
  assert.ok(files.length > 150, `${files.length} files`);
  assert.deepEqual(motionCallHits(files), []);
});

test('motion calls: anime, animate and view transitions outside motion.js are reported, comments and script tags are not', () => {
  const js = [
    "anime.animate(el, { opacity: [0, 1] });",
    "var a = window.anime;",
    "el.animate([{ opacity: 0 }], 100);",
    "document.startViewTransition(fn);",
    "window.RFMotion.animate(el, {});",
    "// anime.animate(el); el.animate(); document.startViewTransition()",
    "/* RFMotion.animate(el) */ var s = 'a // b'; var u = '*/'; el.animate(x);",
  ].join('\n');
  assert.deepEqual(rules(`${JS}/x.js`, js), [
    '1 anime-call',
    '2 window-anime',
    '3 animate-call',
    '4 view-transition',
    '5 rfmotion-animate',
    '7 animate-call',
  ]);
  // Optional chaining and line breaks do not hide a call.
  const chained = [
    'el?.animate([], 1);', // 1
    'el.animate?.([], 1);', // 2
    'el', // 3
    '  .animate', // 4
    '  ([], 1);', // 5
    'el?.', // 6
    '  animate ?. ([], 1);', // 7
    'anime?.animate(el);', // 8
    'anime . animate?.(el);', // 9
    'var a = window?.anime;', // 10
    'var b = window', // 11
    '  .anime;', // 12
    'document?.startViewTransition?.(fn);', // 13
    'window.RFMotion?.animate(el, {});', // 14
    'RFMotion', // 15
    '  .animate?.(el, {});', // 16
    "window.RFMotion?.play('pop', el);", // 17
    'RFMotion.enter?.(document);', // 18
    'window.RFMotion?.transition(k, f);', // 19
    'window.RFMotion', // 20
    '  .play (1, el);', // 21
  ].join('\n');
  assert.deepEqual(rules(`${JS}/x.js`, chained), [
    '1 animate-call',
    '2 animate-call',
    '4 animate-call',
    '6 animate-call',
    '8 anime-call',
    '9 anime-call',
    '10 window-anime',
    '11 window-anime',
    '13 view-transition',
    '14 rfmotion-animate',
    '15 rfmotion-animate',
    '17 rfmotion-play',
    '18 rfmotion-enter',
    '19 rfmotion-transition',
    '20 rfmotion-play',
  ]);
  // A / after a keyword starts a regex, so its \// and \/* open no comment.
  const regexes = [
    'function f(u) { return /^\\//.test(u) && el.animate([], 1); }', // 1
    'function g(u) { return /^\\/*/.test(u); }', // 2
    'el.animate([], 1); /* end */', // 3
    'var t = typeof /\\//; el.animate(x);', // 4
    'switch (v) { case /\\//.source: el.animate(x); }', // 5
    'if (v) {} else /\\//.test(v), el.animate(x);', // 6
    'var r = o.return / 2; // el.animate()', // 7 division
    'var s = myreturn / 2; // el.animate()', // 8 division
    'var q = total /* c */ / 2; // el.animate()', // 9 division
    'return /* c */ /\\//.test(u) && el.animate(x);', // 10
  ].join('\n');
  assert.deepEqual(rules(`${JS}/x.js`, regexes), [
    '1 animate-call',
    '3 animate-call',
    '4 animate-call',
    '5 animate-call',
    '6 animate-call',
    '10 animate-call',
  ]);
  const html = [
    '{# anime.animate(el) and data-rf-vt in a Jinja comment #}',
    '<!-- el.animate() and document.startViewTransition() -->',
    "<script src=\"{{ static_url('js/vendor/anime/anime.umd.min.js') }}\" defer></script>",
    '<p>Engine: anime.js 4.5.0, see https://animejs.com/</p>',
    '<script>',
    '  // window.anime is read by motion.js',
    "  var url = 'https://x'; el.animate([], 1);",
    '</script>',
  ].join('\n');
  assert.deepEqual(rules(`${T}/page.html`, html), ['7 animate-call']);
  // motion.js itself may call anime.
  assert.deepEqual(hits(MOTION, 'var a = window.anime; a.waapi.animate(el, { opacity: [0, 1] });'), []);
});

test('motion calls: motion.js keeps the engine rules, except inside the legacy fence', () => {
  const engine = [
    "a.waapi.animate(el, { opacity: [0, 'none'] });", // 1 ok
    "a.waapi.animate(el, { persist: true });", // 2
    "inst.commitStyles();", // 3
    "a.waapi.animate(el, { x: [0, 8], translateY: [0, 1] });", // 4 x, 4 translateY
    "var k = { 'scaleX': 1, rotateZ: 2, skewX: 3 };", // 5 three keys
    "el.animate([], 1);", // 6
    "var t = c ? x : y; // persist: here is a comment, x: too", // 7 ok
  ].join('\n');
  assert.deepEqual(rules(MOTION, engine), [
    '2 persist',
    '3 commit-styles',
    '4 transform-key',
    '4 transform-key',
    '5 transform-key',
    '5 transform-key',
    '5 transform-key',
    '6 animate-call',
  ]);
  const chained = [
    'a.waapi?.animate(el, {});', // 1 ok
    'a.waapi', // 2
    '  .animate?.(el, {});', // 3 ok
    'a . waapi ?. animate (el, {});', // 4 ok
    'el?.animate([], 1);', // 5
    'el.animate?.([], 1);', // 6
    'el', // 7
    '  .animate', // 8
    '  ([], 1);', // 9
  ].join('\n');
  assert.deepEqual(rules(MOTION, chained), ['5 animate-call', '6 animate-call', '8 animate-call']);
  const fence = [
    'var ok = 1;',
    '  // rf-motion:legacy-animate start',
    "  var TRANSFORMS = { x: ['translateX', 'px'], scaleX: ['scaleX', ''], rotate: ['rotate', 'deg'] };",
    '  function animate(t, p) { return a.animate(t, p); }',
    '  // rf-motion:legacy-animate end',
  ];
  assert.deepEqual(hits(MOTION, fence.join('\n')), []);
  const second = [...fence.slice(0, 4), '  function again(t) { return a.animate(t, {}); }', fence[4]];
  assert.deepEqual(rules(MOTION, second.join('\n')), ['5 animate-call']);
  const secondChained = [...fence.slice(0, 4), '  function again(t) { return a?.animate?.(t, {}); }', fence[4]];
  assert.deepEqual(rules(MOTION, secondChained.join('\n')), ['5 animate-call']);
  // Outside the fence the same keys are reported; an unterminated fence exempts nothing.
  assert.deepEqual(rules(MOTION, `${fence[2]}`), ['1 transform-key', '1 transform-key', '1 transform-key']);
  assert.deepEqual(rules(MOTION, fence.slice(0, 4).join('\n')), [
    '2 legacy-fence-unterminated',
    '3 transform-key',
    '3 transform-key',
    '3 transform-key',
    '4 animate-call',
  ]);
});

test('motion calls: the allow list holds its upper bounds', () => {
  const run = (text) => rules(`${JS}/app.js`, text);
  const helper = [
    'function _shellTransition(key, fn) {',
    "  if (window.RFMotion) return RFMotion.transition(key, fn);",
    '  fn();',
    '}',
  ];
  const valid = [
    "_shellTransition('mobile-detail-open:on', open);",
    "_shellTransition('mobile-detail-open:off', function () { close(); });",
    "_shellTransition(\"story-detail-open:on\", open);",
    "_shellTransition('story-detail-open:off', close);",
    "_shellTransition(wasOpen === 'x' ? 'deeplink-detail-open:off' : 'story-detail-open:off', close);",
    "_shellTransition(open ? 'mobile-detail-open:on' : 'mobile-detail-open:off', fn);",
  ];
  assert.deepEqual(run([...helper, ...valid].join('\n')), []);
  const bad = [
    ...helper, // 1-4
    ...valid, // 5-10
    "_shellTransition('mobile-detail-open:on', open);", // 11: seventh
    "_shellTransition('foo:on', open);", // 12
    '_shellTransition(key, open);', // 13
    "_shellTransition(a ? 'story-detail-open:on' : b ? 'story-detail-open:off' : 'mobile-detail-open:on', f);", // 14
    'RFMotion.transition(k, f);', // 15
    "RFMotion.play('pop', el);", // 16
    'RFMotion.enter(el);', // 17
  ].join('\n');
  assert.deepEqual(run(bad), [
    '11 shell-transition-count',
    '12 shell-transition-key',
    '13 shell-transition-key',
    '14 shell-transition-key',
    '15 rfmotion-transition',
    '16 rfmotion-play',
    '17 rfmotion-enter',
  ]);
  // A second transition( inside the helper is over the bound.
  const twice = ['function _shellTransition(key, fn) {', '  RFMotion.transition(key, fn);', '  RFMotion.transition(key, fn);', '}'];
  assert.deepEqual(run(twice.join('\n')), ['3 rfmotion-transition']);
  // ?. and line breaks: the same homes and bounds.
  const chainedHelper = [
    'function _shellTransition(key, fn) {',
    '  if (window.RFMotion) return window.RFMotion?.transition?.(key, fn);',
    '}',
  ];
  assert.deepEqual(run(chainedHelper.join('\n')), []);
  assert.deepEqual(run([...chainedHelper, 'window.RFMotion', '  ?.transition (k, f);'].join('\n')), ['4 rfmotion-transition']);
  const six = [...valid.slice(0, 5), "_shellTransition?.(open ? 'mobile-detail-open:on' : 'mobile-detail-open:off', fn);"];
  assert.deepEqual(run(six.join('\n')), []);
  assert.deepEqual(run([...six, "_shellTransition ?. ('foo:on', f);"].join('\n')), ['7 shell-transition-count', '7 shell-transition-key']);
  // play names and homes.
  assert.deepEqual(rules(`${JS}/ui/read.js`, "RFMotion.play('swipe-snap', row, { from: dx });"), []);
  assert.deepEqual(rules(`${JS}/ui/read.js`, "RFMotion.play('pop', row);"), ['1 rfmotion-play']);
  assert.deepEqual(rules(`${JS}/feeds-settings.js`, "window.RFMotion.play('flash', row);"), []);
  assert.deepEqual(rules(`${JS}/feeds-settings.js`, "RFMotion.play('swipe-snap', row);"), ['1 rfmotion-play']);
  assert.deepEqual(rules(`${JS}/ui/other.js`, "RFMotion.play('flash', row);"), ['1 rfmotion-play']);
  assert.deepEqual(rules(`${T}/dev/ui.html`, '<script>RFMotion.play(name, target); RFMotion.enter(document);</script>'), []);
  assert.deepEqual(rules(`${T}/other.html`, '<script>RFMotion.enter(document);</script>'), ['1 rfmotion-enter']);
  assert.deepEqual(rules(`${JS}/ui/read.js`, "window.RFMotion?.play?.('swipe-snap', row);"), []);
  assert.deepEqual(rules(`${JS}/ui/read.js`, "RFMotion\n  .play\n  ('swipe-snap', row);"), []);
  assert.deepEqual(rules(`${JS}/ui/read.js`, "RFMotion?.play('pop', row);"), ['1 rfmotion-play']);
  assert.deepEqual(rules(`${JS}/feeds-settings.js`, "RFMotion.play ?. ('flash', row);"), []);
  assert.deepEqual(rules(`${T}/dev/ui.html`, '<script>RFMotion?.play(name, target); RFMotion.enter?.(document);</script>'), []);
  assert.deepEqual(rules(`${T}/other.html`, '<script>RFMotion?.enter?.(document);</script>'), ['1 rfmotion-enter']);
  // Reading RFMotion is not an animation call.
  assert.deepEqual(rules(`${JS}/ui/assistant.js`, 'if (window.RFMotion && RFMotion.reduced()) x = RFMotion.tokens.med;'), []);
});

test('motion calls: transitional calls are bounded and data-rf-vt stays out of templates', () => {
  // read.js lost its transitional allowance with its snap-back (s2): .animate( is a hit.
  const snap = 'motion.animate(row, { x: [dx, 0] });';
  assert.deepEqual(rules(`${JS}/ui/read.js`, snap), ['1 animate-call']);
  assert.deepEqual(rules(`${JS}/ui/read.js`, 'motion?.animate?.(row, {});'), ['1 animate-call']);
  assert.deepEqual(rules(`${JS}/ui/read.js`, 'RFMotion.animate(row, {});'), ['1 rfmotion-animate']);
  const play = "RFMotion.play('swipe-snap', row, { from: dx });";
  assert.deepEqual(rules(`${JS}/ui/read.js`, `${play}\n${play}`), ['2 rfmotion-play'], 'one swipe-snap call');
  // feeds-settings.js keeps its one until s4.
  const flash = 'window.RFMotion.animate(row, { duration: 1 });';
  assert.deepEqual(rules(`${JS}/feeds-settings.js`, flash), []);
  assert.deepEqual(rules(`${JS}/feeds-settings.js`, `${flash}\n${flash}`), ['2 rfmotion-animate']);
  assert.deepEqual(rules(`${JS}/feeds-settings.js`, 'row.animate([], 1);'), ['1 animate-call']);
  assert.deepEqual(rules(`${JS}/ui/sources.js`, flash), ['1 rfmotion-animate']);
  for (const chained of ['window.RFMotion?.animate(row, {});', 'RFMotion.animate?.(row, {});', 'RFMotion ?. animate (row, {});']) {
    assert.deepEqual(rules(`${JS}/feeds-settings.js`, chained), [], chained);
    assert.deepEqual(rules(`${JS}/feeds-settings.js`, `${chained}\n${chained}`), ['2 rfmotion-animate'], chained);
  }
  assert.deepEqual(rules(`${T}/base.html`, '<html lang="en">\n<body data-rf-vt>'), ['2 data-rf-vt']);
  assert.deepEqual(rules(`${T}/base.html`, '{# data-rf-vt is set by app.js #}\n<!-- data-rf-vt -->'), []);
  assert.deepEqual(rules(`${JS}/app.js`, "document.documentElement.setAttribute('data-rf-vt', '');"), []);
});

test('motion calls: motion-presets.js is a home for play and definePreset but may not call anime or waapi or break the engine rules', () => {
  const allowed = [
    'var layer = window.RFMotion && window.RFMotion._layer;',
    'var motion = window.RFMotion;',
    "motion.definePreset('flip', { keys: ['translate'], build: build });",
    "RFMotion.play('flip', el, { dy: 1 });",
    "window.RFMotion.play(name, el);",
    "RFMotion.play(name, el);",
    'RFMotion.enter(document);',
    'RFMotion._layer.claim(\'motion-presets\');',
    '// anime.waapi.animate(el, { persist: true }) lives in motion.js',
  ].join('\n');
  assert.deepEqual(rules(PRESETS, allowed), []);
  const banned = [
    'anime.spring({});', // 1
    'var a = window.anime;', // 2
    'a.waapi.convertEase(e);', // 3
    'el.animate([], 1);', // 4
    'var o = { persist: true };', // 5
    'inst.commitStyles();', // 6
    "var f = { x: [0, 1] };", // 7
    'RFMotion.animate(el, {});', // 8
    'RFMotion.transition(f, {});', // 9
    'document.startViewTransition(f);', // 10
    "_shellTransition('mobile-detail-open:on', f);", // 11
    '// rf-motion:legacy-animate start', // 12
    'var g = { translateX: 1 };', // 13: the fence is motion.js's alone
    '// rf-motion:legacy-animate end', // 14
  ].join('\n');
  assert.deepEqual(rules(PRESETS, banned), [
    '1 anime-call',
    '2 window-anime',
    '3 waapi-call',
    '4 animate-call',
    '5 persist',
    '6 commit-styles',
    '7 transform-key',
    '8 rfmotion-animate',
    '9 rfmotion-transition',
    '10 view-transition',
    '11 shell-transition-outside',
    '13 transform-key',
  ]);
  assert.deepEqual(rules(PRESETS, 'a.waapi.animate(el, {});'), ['1 waapi-call', '1 animate-call']);
});

test('motion calls: aliasing RFMotion outside the homes is reported, reading its members is not', () => {
  const x = `${JS}/x.js`;
  const aliases = [
    'var m = window.RFMotion;', // 1
    'm = RFMotion', // 2
    'const {play} = window.RFMotion', // 3
    'let n = RFMotion || other;', // 4
    'var o = window?.RFMotion ?? {};', // 5
    'q ||= window', // 6
    '  .RFMotion;',
    'function f(motion = window.RFMotion) {}', // 8
    'var a = 1, b = globalThis.RFMotion, c;', // 9
  ].join('\n');
  assert.deepEqual(rules(x, aliases), [1, 2, 3, 4, 5, 6, 8, 9].map((n) => `${n} rfmotion-alias`));
  assert.deepEqual(rules(`${T}/page.html`, '<script>var m = window.RFMotion;</script>'), ['1 rfmotion-alias']);
  const reads = [
    'if (a === window.RFMotion || b !== RFMotion) {}',
    'if (a == window.RFMotion || b != RFMotion) {}',
    'window.RFMotion = api;',
    'var t = window.RFMotion.tokens.med;',
    'var r = window.RFMotion?.reduced();',
    "var ok = typeof window.RFMotion.play === 'function';",
    'var y = window.RFMotion && RFMotion.reduced();',
    'var z = RFMotion ? 1 : 2;',
    'var k = RFMotion === other;',
    'var f = () => RFMotion.tokens;',
    'var v = window.RFMotionTrace;',
    "if (page || (window.RFMotion && window.RFMotion.reduced())) { d.textContent = 'Waiting'; }",
  ].join('\n');
  assert.deepEqual(rules(x, reads), []);
  for (const home of [MOTION, PRESETS]) assert.deepEqual(rules(home, 'var m = window.RFMotion;'), [], home);
});

test('motion calls: _layer outside the homes is reported', () => {
  const text = [
    "window.RFMotion._layer.claim('x');", // 1
    'RFMotion?._layer;', // 2
    'RFMotion', // 3
    '  ._layer.vtSwap(t);',
    'var own = this._layer; RFMotion._layers;', // 5 ok
  ].join('\n');
  for (const path of [`${JS}/x.js`, `${JS}/app.js`, `${JS}/ui/read.js`]) {
    assert.deepEqual(rules(path, text), [1, 2, 3].map((n) => `${n} rfmotion-layer`), path);
  }
  assert.deepEqual(rules(`${T}/dev/ui.html`, '<script>RFMotion._layer;</script>'), ['1 rfmotion-layer']);
  for (const home of [MOTION, PRESETS]) assert.deepEqual(rules(home, text), [], home);
});

test('motion calls: window._shellTransition counts in app.js and the helper anywhere else is reported', () => {
  const app = `${JS}/app.js`;
  const definition = 'function _shellTransition(key, fn) {\n  fn();\n}';
  const call = "_shellTransition('mobile-detail-open:on', f);";
  assert.deepEqual(rules(app, [definition, ...Array(5).fill(call), `window.${call}`].join('\n')), []);
  assert.deepEqual(rules(app, [definition, ...Array(6).fill(call), `window.${call}`].join('\n')), ['10 shell-transition-count']);
  assert.deepEqual(rules(app, "window._shellTransition?.('foo:on', f);"), ['1 shell-transition-key']);
  for (const path of [`${JS}/ui/shell.js`, `${JS}/ui/read.js`, MOTION, PRESETS]) {
    assert.deepEqual(rules(path, `${call}\nwindow.${call}`), ['1 shell-transition-outside', '2 shell-transition-outside'], path);
  }
  assert.deepEqual(rules(`${T}/page.html`, `<script>${call}</script>`), ['1 shell-transition-outside']);
  assert.deepEqual(rules(`${JS}/x.js`, `// ${call}\nmy_shellTransition(a);`), []);
});
