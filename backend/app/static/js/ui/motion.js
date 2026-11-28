// Readfine motion layer: window.RFMotion over the vendored anime.js UMD (window.anime).
//
// A classic script, loaded deferred after anime.umd.min.js. The motion layer is two
// files (design: docs/arh-w-dev/designs/2026-11-28-motion-design.md, §6.1): this one and
// ui/motion-presets.js, loaded right after it. All anime calls are here:
//   - core: tokens, reduced(), the engine run() over anime.waapi.animate, springs;
//   - the preset registry and RFMotion.play(name, target) as the one way in;
//   - wiring: presses (pointerdown / Enter / Space);
//   - View Transitions: the document.startViewTransition wrapper and RFMotion.transition;
//   - the trace tests read.
// motion-presets.js holds the other presets and their wiring. It talks to this file
// only through play, definePreset and the layer-internal bridge RFMotion._layer. There
// is no global htmx:afterSwap listener here: entrances on swaps are wired there.
// Under prefers-reduced-motion: reduce, in a hidden tab or without anime.waapi no
// preset plays and nothing is written: the end state is already in the DOM.
// Durations come from the motion tokens in styles/tokens.css; the View Transition cap
// and the reduced-motion CSS reset live in styles/motion.css.
//
// Markup opts in with data-motion="fade-up|fade-up-short|pop|list-enter";
// RFMotion.enter(root) plays each element once and marks it data-motion-done (the
// /dev/ui gallery calls it). Nothing plays on first paint.
// play() options of the presets here: fade-up and fade-up-short take dy (px, signed, at
// most their own distance); list-enter takes items, and max and step (ms), each only
// below its stagger token.
// data-motion-press="off|soft" tunes the press.
(function () {
  'use strict';
  if (window.RFMotion) return;

  var DEFAULTS = { fast: 125, fastMax: 165, med: 300, medMax: 400, slow: 700 };
  var VARS = { fast: '--t-fast', fastMax: '--t-fast-max', med: '--t-med', medMax: '--t-med-max', slow: '--t-slow' };
  var DONE = 'data-motion-done';
  var TRACE_ATTR = 'data-rf-motion-trace';
  var EASE_OUT = 'cubic-bezier(0, 0, 0.2, 1)';

  // "125ms", ".7s" or " 0.3s " -> milliseconds; anything else -> fallback.
  function toMs(raw, fallback) {
    var s = String(raw == null ? '' : raw).trim();
    var m = /^(-?(?:\d+\.?\d*|\.\d+))(ms|s)$/.exec(s);
    if (!m) return fallback;
    var n = parseFloat(m[1]) * (m[2] === 's' ? 1000 : 1);
    return isFinite(n) && n > 0 ? n : fallback;
  }

  function rootVar(name) {
    try {
      return String(window.getComputedStyle(document.documentElement).getPropertyValue(name) || '').trim();
    } catch (e) {
      return '';
    }
  }

  function readTokens() {
    var out = {};
    for (var k in DEFAULTS) out[k] = toMs(rootVar(VARS[k]), DEFAULTS[k]);
    return out;
  }

  var tokens = readTokens();

  // Read per call: styles/tokens.css may arrive after this script.
  function staggerStep() { return toMs(rootVar('--rf-stagger-step'), 20); }
  function staggerMax() {
    var n = parseInt(rootVar('--rf-stagger-max'), 10);
    return n > 0 && n <= 50 ? n : 10;
  }
  function easeOut() {
    var v = rootVar('--rf-ease-out');
    return /^cubic-bezier\(/.test(v) ? v : EASE_OUT;
  }

  function anime() { return window.anime || null; }

  function reduced() {
    try {
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) {
      return false;
    }
  }

  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  function rethrow(e) { setTimeout(function () { throw e; }); }

  // --- springs ------------------------------------------------------------------
  //
  // anime 4.5.0 settles a spring only at full rest (440-740 ms here), far past the
  // budget, so springEase trims the invisible tail at the budget and normalises the
  // curve to end exactly at 1 (the last frame is the rest value, rule 3).
  var springs = Object.freeze({
    press: Object.freeze({ bounce: 0.35, duration: 140, budget: tokens.fastMax }),
    pop: Object.freeze({ bounce: 0.5, duration: 220, budget: tokens.medMax }),
    panel: Object.freeze({ bounce: 0.15, duration: 280, budget: tokens.medMax }),
    snap: Object.freeze({ bounce: 0.25, duration: 160, budget: tokens.fastMax }),
  });
  var springCache = {};

  function springEase(name) {
    if (!has(springs, name)) return null;
    if (springCache[name]) return springCache[name];
    var a = anime();
    if (!a || typeof a.spring !== 'function' || !a.waapi || typeof a.waapi.convertEase !== 'function') return null;
    var spec = springs[name];
    var s = a.spring({ bounce: spec.bounce, duration: spec.duration });
    var settle = s && s.settlingDuration;
    if (!(settle > 0) || typeof s.ease !== 'function') return null;
    var k = Math.min(1, spec.budget / settle);
    var end = s.ease(k);
    if (!(end > 0)) return null;
    var ease = a.waapi.convertEase(function (t) { return s.ease(t * k) / end; });
    springCache[name] = Object.freeze({ ease: ease, duration: Math.min(settle, spec.budget) });
    return springCache[name];
  }

  // --- the engine ---------------------------------------------------------------
  //
  // Every preset animation goes through run(): one anime.waapi.animate instance per
  // target per call, under the five rules of design §6.1:
  //   1. onComplete reverts the instance (native finish, cancel and override land there;
  //      a finish is turned into a cancel first, see run());
  //   2. keyframes are arrays only;
  //   3. the last frame is the rest value: own animations of the element sharing a key
  //      stop first, scale / translate rest at 'none', opacity at its computed value,
  //      and an opacity preset is skipped during a CSS opacity transition;
  //   4. persist is never set;
  //   5. a stop is native cancel() on the instance's animations (complete() as fallback).
  var REST = 'rest';
  var ALLOWED = { opacity: 1, scale: 1, translate: 1 };
  var EXCEPTION_KEYS = { transform: 1, visibility: 1 };
  var live = [];

  function waapi() {
    var a = anime();
    return a && a.waapi && typeof a.waapi.animate === 'function' ? a.waapi : null;
  }

  function canPlay() {
    return !reduced() && !document.hidden && !!waapi();
  }

  function forget(entry) {
    var i = live.indexOf(entry);
    if (i !== -1) live.splice(i, 1);
  }

  function stopEntry(entry) {
    if (entry.over) return;
    entry.over = true;
    forget(entry);
    if (entry.cleanup) entry.cleanup();
    var inst = entry.instance;
    if (inst) {
      try {
        var anims = inst.animations;
        if (anims && anims.length) {
          for (var i = 0; i < anims.length; i++) anims[i].cancel();
        } else if (typeof inst.complete === 'function') {
          inst.complete();
        }
      } catch (e) {
        rethrow(e);
      }
    }
    entry.resolve();
  }

  // Rule 3, first half: stop this element's own instances that share a key (whole
  // instance) before anything reads its computed style.
  function stopOwn(target, keys) {
    var hit = live.filter(function (e) {
      if (e.target !== target) return false;
      for (var i = 0; i < keys.length; i++) if (e.keys.indexOf(keys[i]) !== -1) return true;
      return false;
    });
    hit.forEach(stopEntry);
  }

  function opacityTransitionRunning(target) {
    if (typeof target.getAnimations !== 'function') return false;
    var list;
    try { list = target.getAnimations(); } catch (e) { return false; }
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (a && a.transitionProperty === 'opacity' && a.playState !== 'finished' && a.playState !== 'idle') return true;
    }
    return false;
  }

  function restValue(target, key) {
    var cs = null;
    try { cs = window.getComputedStyle(target); } catch (e) { cs = null; }
    var v = cs ? String(cs[key] == null ? '' : cs[key]).trim() : '';
    if (key === 'opacity') return v || '1';
    if (key === 'scale' || key === 'translate' || key === 'transform') return v && v !== 'none' ? v : 'none';
    return v;
  }

  // run(target, keyframes, opts) -> live entry | null. opts: { duration, delay, ease,
  // budget, exception }. Throws on a broken keyframe (the caller reports it).
  function run(target, keyframes, opts) {
    var a = anime();
    if (!waapi() || !target || target.nodeType !== 1 || !target.isConnected) return null;
    var keys = Object.keys(keyframes);
    keys.forEach(function (k) {
      var v = keyframes[k];
      if (!Array.isArray(v) || v.length < 2) throw new TypeError('motion: ' + k + ' keyframes must be an array');
      var exempt = opts.exception === 'visibility' && k === 'visibility';
      if (!exempt && v[v.length - 1] !== REST) throw new TypeError('motion: ' + k + ' must end at rest');
    });
    stopOwn(target, keys);
    if (has(keyframes, 'opacity') && opacityTransitionRunning(target)) return null;

    var params = {};
    keys.forEach(function (k) {
      params[k] = keyframes[k].map(function (v) { return v === REST ? restValue(target, k) : v; });
    });
    var budget = Math.min(opts.budget, tokens.slow);
    var duration = Math.max(0, Math.min(Number(opts.duration) || 0, budget));
    params.duration = duration;
    params.delay = Math.max(0, Math.min(Number(opts.delay) || 0, budget - duration));
    params.ease = opts.ease || easeOut();

    var entry = { target: target, keys: keys, instance: null, over: false, resolve: null, finished: null };
    entry.finished = new Promise(function (res) { entry.resolve = res; });
    params.onComplete = function (inst) {
      try { (inst || entry.instance).revert(); } catch (e) { rethrow(e); }
      entry.over = true;
      forget(entry);
      entry.resolve();
    };
    live.push(entry);
    try {
      entry.instance = a.waapi.animate(target, params);
    } catch (e) {
      entry.over = true;
      forget(entry);
      entry.resolve();
      throw e;
    }
    // A native finish is a cancel as well. anime's own finish handler calls
    // commitStyles(), which in Chrome and WebKit can write the first keyframe after a
    // very short delayed step (the cascade hold), and the element's CSS opacity
    // transition then ran from it. Its cancel handler, with the effect gone, completes
    // the instance the same way.
    var native = (entry.instance && entry.instance.animations) || [];
    Array.prototype.forEach.call(native, function (a) {
      a.onfinish = function () { a.cancel(); };
    });
    return entry;
  }

  // --- the preset registry ------------------------------------------------------
  //
  // A preset is { keys, budget (ms, whole call), frequent, exception?, build }, where
  // build(target, opts) returns steps [{ target, frames, duration, delay, ease }]; every
  // frame list ends at 'rest' (the core resolves it). Frequent presets fit --t-fast-max.
  var registry = {};
  var presetsView = Object.freeze({});

  function describe(name) {
    var p = registry[name];
    var out = { keys: Object.freeze(p.keys.slice()), budget: p.budget, frequent: p.frequent };
    if (p.exception) out.exception = p.exception;
    if (p.css) out.css = p.css;
    return Object.freeze(out);
  }

  function publish() {
    var view = {};
    Object.keys(registry).forEach(function (n) { view[n] = describe(n); });
    presetsView = Object.freeze(view);
  }

  function definePreset(name, spec) {
    if (typeof name !== 'string' || !name) throw new TypeError('motion: a preset needs a name');
    if (has(registry, name)) throw new Error('motion: preset ' + name + ' already exists');
    if (!isPlainObject(spec) || typeof spec.build !== 'function') throw new TypeError('motion: ' + name + ' needs build()');
    if (spec.exception !== undefined && spec.exception !== 'visibility') throw new TypeError('motion: unknown exception ' + spec.exception);
    if (!Array.isArray(spec.keys) || !spec.keys.length) throw new TypeError('motion: ' + name + ' needs keys');
    spec.keys.forEach(function (k) {
      if (ALLOWED[k] || (EXCEPTION_KEYS[k] && spec.exception === 'visibility')) return;
      throw new TypeError('motion: ' + name + ' may not animate ' + k);
    });
    var frequent = !!spec.frequent;
    var cap = frequent ? tokens.fastMax : tokens.slow;
    var budget = Number(spec.budget);
    if (!(budget > 0) || budget > cap) throw new RangeError('motion: ' + name + ' budget must be within ' + cap + ' ms');
    registry[name] = { keys: spec.keys.slice(), budget: budget, frequent: frequent, exception: spec.exception, build: spec.build };
    publish();
  }

  // The one CSS-class preset (the colour flash of styles/motion.css: anime cannot animate
  // a CSS variable). Registered here only; definePreset takes no css presets.
  registry.flash = { keys: [], budget: tokens.slow, frequent: false, css: 'rf-flash' };
  publish();

  function inView(el) {
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) return false;
    var r = el.getBoundingClientRect();
    var h = window.innerHeight || document.documentElement.clientHeight;
    var w = window.innerWidth || document.documentElement.clientWidth;
    return r.bottom >= 0 && r.right >= 0 && r.top <= h && r.left <= w;
  }

  // opts.dy: where it comes from, in px; a negative one is from above.
  function fadeUp(distance, duration) {
    return function (target, opts) {
      var dy = opts && opts.dy;
      if (!(typeof dy === 'number' && Math.abs(dy) <= distance)) dy = distance;
      return [{ target: target, frames: { opacity: [0, REST], translate: ['0px ' + dy + 'px', REST] }, duration: duration }];
    };
  }

  function springStep(target, frames, spring, fallback) {
    var se = springEase(spring);
    return { target: target, frames: frames, duration: se ? se.duration : fallback, ease: se ? se.ease : null };
  }

  // The element's resting computed scale when it is one number (a label swatch's
  // hover:scale-110), else 1. play() has stopped this element's own scale animations.
  function restingScale(t) {
    var v = String(restValue(t, 'scale'));
    return /^-?(\d+\.?\d*|\.\d+)(e-?\d+)?$/.test(v) ? parseFloat(v) : 1;
  }

  // A dip from the resting scale and back, so an element with its own scale does not jump.
  function pressBuild(depth) {
    return function (t) {
      var r = restingScale(t);
      return [springStep(t, { scale: [r, r * depth, REST] }, 'press', tokens.fastMax)];
    };
  }

  definePreset('press', { keys: ['scale'], budget: tokens.fastMax, frequent: true, build: pressBuild(0.94) });
  definePreset('press-soft', { keys: ['scale'], budget: tokens.fastMax, frequent: true, build: pressBuild(0.985) });
  definePreset('fade-up', { keys: ['opacity', 'translate'], budget: tokens.med, build: fadeUp(8, tokens.med) });
  definePreset('fade-up-short', {
    keys: ['opacity', 'translate'], budget: tokens.fast, frequent: true, build: fadeUp(4, tokens.fast),
  });
  definePreset('pop', {
    keys: ['opacity', 'scale'], budget: tokens.medMax,
    build: function (t) { return [springStep(t, { opacity: [0, REST], scale: [0.92, REST] }, 'pop', tokens.medMax)]; },
  });
  // fade-up at --t-fast-max on the first --rf-stagger-max items in view, one step apart.
  // Every further item in view is held invisible (a 1 ms opacity step) until the last
  // animated one starts, so it appears together with it; items out of view get nothing.
  // The items are opts.items (an array of elements) when given, else the children.
  // opts.max and opts.step (ms) may only lower the tokens.
  definePreset('list-enter', {
    keys: ['opacity', 'translate'], budget: tokens.medMax,
    build: function (t, opts) {
      var max = staggerMax();
      var step = staggerStep();
      if (typeof opts.max === 'number' && opts.max >= 1 && opts.max < max && opts.max === Math.floor(opts.max)) max = opts.max;
      if (typeof opts.step === 'number' && opts.step > 0 && opts.step < step) step = opts.step;
      var items = opts.items || t.children;
      var out = [];
      var shown = 0;
      for (var i = 0; i < items.length; i++) {
        var item = items[i];
        if (!inView(item)) continue;
        if (shown < max) {
          var s = fadeUp(8, tokens.fastMax)(item)[0];
          s.delay = shown * step;
          out.push(s);
          shown++;
        } else {
          out.push({ target: item, frames: { opacity: [0, REST] }, duration: 1, delay: (max - 1) * step });
        }
      }
      return out;
    },
  });

  var trace = [];

  function record(name, target) {
    var root = document.documentElement;
    if (!root || !root.hasAttribute(TRACE_ATTR)) return;
    var t = window.performance && typeof performance.now === 'function' ? performance.now() : Date.now();
    trace.push({ name: name, target: target, t: t });
    if (trace.length > 500) trace.shift();
  }

  // A CSS-class preset: (re)adds the class and counts as live until the element's own
  // animationend of that name, or the safety timer; stop() removes the class at once.
  function playClass(name, cls, target) {
    live.filter(function (e) { return e.target === target && e.css === cls; }).forEach(stopEntry);
    var entry = { target: target, keys: [], css: cls, instance: null, over: false, resolve: null, finished: null, cleanup: null };
    entry.finished = new Promise(function (res) { entry.resolve = res; });
    function onEnd(e) {
      if (e.target === target && e.animationName === cls) stopEntry(entry);
    }
    target.classList.remove(cls);
    void target.offsetWidth; // a reflow, so that adding the class again replays it
    target.classList.add(cls);
    target.addEventListener('animationend', onEnd);
    var timer = setTimeout(function () { stopEntry(entry); }, tokens.slow + 100);
    entry.cleanup = function () {
      clearTimeout(timer);
      target.removeEventListener('animationend', onEnd);
      target.classList.remove(cls);
    };
    live.push(entry);
    record(name, target);
    return { stop: function () { stopEntry(entry); }, finished: entry.finished.then(function () {}) };
  }

  // play(name, target, opts) -> { stop(), finished } | null. null, with nothing
  // written, under reduced motion, in a hidden tab, without anime.waapi, for an unknown
  // name or a detached target, and when every step was skipped.
  function play(name, target, opts) {
    var preset = has(registry, name) ? registry[name] : null;
    if (!preset || !target || target.nodeType !== 1 || !target.isConnected || !canPlay()) return null;
    if (preset.css) return playClass(name, preset.css, target);
    var entries = [];
    try {
      // Before build, which may read the target's resting style (the press does).
      stopOwn(target, preset.keys);
      var steps = preset.build(target, opts || {}) || [];
      var budget = Math.min(preset.budget, preset.frequent ? tokens.fastMax : tokens.slow);
      for (var i = 0; i < steps.length; i++) {
        var s = steps[i];
        Object.keys(s.frames).forEach(function (k) {
          if (preset.keys.indexOf(k) === -1) throw new TypeError('motion: ' + name + ' does not declare ' + k);
        });
        var entry = run(s.target, s.frames, {
          duration: s.duration, delay: s.delay, ease: s.ease, budget: budget, exception: preset.exception,
        });
        if (entry) entries.push(entry);
      }
    } catch (e) {
      entries.forEach(stopEntry);
      rethrow(e);
      return null;
    }
    if (!entries.length) return null;
    record(name, target);
    return {
      stop: function () { entries.forEach(stopEntry); },
      finished: Promise.all(entries.map(function (e) { return e.finished; })).then(function () {}),
    };
  }

  function activeCount() {
    var n = 0;
    for (var i = 0; i < live.length; i++) if (live[i].target.isConnected) n++;
    return n;
  }

  // Resolves once no connected target animates and the current View Transition is
  // done. Waits re-check at least every --t-slow + 100 ms; detached targets do not
  // count, so an animation on a removed node never holds it.
  function idle() {
    return new Promise(function (resolve) {
      function check() {
        var waits = [];
        live.forEach(function (e) { if (e.target.isConnected) waits.push(e.finished); });
        if (current && current.finished && typeof current.finished.then === 'function') {
          waits.push(current.finished);
        }
        if (!waits.length) { resolve(); return; }
        var all = Promise.all(waits.map(function (p) { return Promise.resolve(p).then(null, function () {}); }));
        var tick = new Promise(function (res) { setTimeout(res, tokens.slow + 100); });
        Promise.race([all, tick]).then(check);
      }
      check();
    });
  }

  // --- presses ------------------------------------------------------------------
  //
  // One capture listener each for pointerdown and keydown (Enter / Space): a single
  // fire-and-forget press, nothing on release, never preventDefault (design §6.4.3).
  var PRESS = 'button, a[href], [role=button], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], '
    + '[role=tab], [role=option], summary, label.switch, [data-rf-open], [data-rf-nav], '
    + '[hx-get]:not([hx-trigger]), [hx-post]:not([hx-trigger]), [hx-trigger="click"]';
  var SOFT = '.article-row, #sidebar a, tr, [data-motion-press=soft]';
  var FIELD = 'input, textarea, select';

  function textEntry(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.isContentEditable) return true;
    if (el.matches('textarea, select')) return true;
    return el.matches('input') && !/^(checkbox|radio|button|submit|reset|image)$/i.test(el.type || '');
  }

  function pressTarget(from) {
    if (!from || from.nodeType !== 1 || typeof from.closest !== 'function') return null;
    if (textEntry(from)) return null;
    var el = from.closest(PRESS);
    // A matched <form hx-post> is never pressed, and the lookup stops there.
    if (!el || el.matches('form')) return null;
    if (el.matches(FIELD) || el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true') return null;
    if (el.closest('[data-motion-press="off"], [data-rf-swipe], #rf-motion-layer')) return null;
    var display = '';
    try { display = window.getComputedStyle(el).display; } catch (e) { display = ''; }
    if (display === 'inline') return null;
    return el;
  }

  function press(from) {
    var el = pressTarget(from);
    if (el) play(el.matches(SOFT) ? 'press-soft' : 'press', el);
  }

  document.addEventListener('pointerdown', function (e) {
    if (e.button > 0) return;
    press(e.target);
  }, { capture: true, passive: true });

  document.addEventListener('keydown', function (e) {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
    press(e.target);
  }, { capture: true, passive: true });

  // --- entrances ----------------------------------------------------------------
  var ENTRANCES = { 'fade-up': 1, 'fade-up-short': 1, pop: 1, 'list-enter': 1 };

  function enter(root) {
    root = root || document;
    if (typeof root.querySelectorAll !== 'function') return;
    var els = Array.prototype.slice.call(root.querySelectorAll('[data-motion]:not([' + DONE + '])'));
    if (root.nodeType === 1 && root.matches('[data-motion]:not([' + DONE + '])')) els.unshift(root);
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      el.setAttribute(DONE, '');
      var name = el.getAttribute('data-motion');
      if (has(ENTRANCES, name)) play(name, el);
    }
  }

  // --- View Transitions ---------------------------------------------------------
  //
  // document.startViewTransition is wrapped once (design §6.6.2), so htmx and transition()
  // share one path. html[data-rf-vt] (the scope of the in-document CSS) is written and
  // removed only here. current is the last transition the wrapper saw.
  var VT_ATTR = 'data-rf-vt';
  var current = null;
  var pendingScope = null; // the scope of the next startViewTransition call
  var startedAt = Object.create(null); // scope -> when such a transition last started
  var pending = null; // transition()'s job whose update has not run yet
  var held = null; // htmx's own detail swap the browser has not run yet: { run, vt }

  function now() {
    return window.performance && typeof performance.now === 'function' ? performance.now() : Date.now();
  }

  function vtStartedAt(scope) {
    return scope in startedAt ? startedAt[scope] : -Infinity;
  }

  function quiet(p) {
    if (p && typeof p.catch === 'function') p.catch(function () {});
  }

  // What a caller gets when there is no real transition: already over.
  function standIn(done) {
    return { finished: done, updateCallbackDone: done, ready: done, skipTransition: function () {} };
  }

  var startNative = document.startViewTransition;
  if (typeof startNative === 'function') {
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      writable: true,
      value: function (arg) {
        var root = document.documentElement;
        var scope = pendingScope;
        pendingScope = null;
        if (scope) {
          // Before the original: the old state is captured at a later rendering step.
          root.setAttribute(VT_ATTR, scope);
          startedAt[scope] = now();
        }
        var vt;
        var job = null;
        var args = arguments;
        if (scope === DETAIL && typeof arg === 'function') {
          job = { vt: null, done: false, result: undefined };
          job.run = function () {
            if (job.done) return job.result;
            job.done = true;
            if (held === job) held = null;
            job.result = arg.apply(this, arguments);
            return job.result;
          };
          held = job;
          args = [job.run];
        }
        try {
          vt = startNative.apply(document, args);
        } catch (e) {
          if (held === job) held = null;
          // The update (htmx's swap) is never lost.
          root.removeAttribute(VT_ATTR);
          var update = typeof arg === 'function' ? arg : arg && arg.update;
          try {
            if (typeof update === 'function') quiet(update());
          } catch (err) {
            rethrow(err);
          }
          return standIn(Promise.resolve());
        }
        current = vt;
        if (job) job.vt = vt;
        // A skipped transition rejects ready; nobody has to hear about it.
        if (vt) quiet(vt.ready);
        // Only the current transition clears: a skipped one leaves its successor's attribute.
        var clear = function () {
          if (current !== vt) return;
          current = null;
          root.removeAttribute(VT_ATTR);
        };
        if (vt && vt.finished && typeof vt.finished.then === 'function') vt.finished.then(clear, clear);
        return vt;
      },
    });
  }

  // Runs the pending update now and skips its transition, so that whatever comes next
  // (a swap's handlers, the keyboard) sees the new state. Returns the skipped one.
  function flush() {
    var job = pending;
    if (!job || job.done) return null;
    try { quiet(job.run()); } catch (e) { rethrow(e); }
    if (job.vt && typeof job.vt.skipTransition === 'function') job.vt.skipTransition();
    return job.vt;
  }

  // htmx swaps inside the browser's later call of its update. An answer that arrives
  // before that call (vetoed, so it swaps at once) must not be overwritten by it: the
  // older swap goes in first and its transition is skipped.
  function flushSwap() {
    var job = held;
    if (!job) return;
    try { quiet(job.run()); } catch (e) { rethrow(e); }
    if (job.vt && typeof job.vt.skipTransition === 'function') job.vt.skipTransition();
  }

  // A scope that no transition consumed must not leak into somebody else's call.
  function dropScope() { pendingScope = null; }

  // Between documents: a dialog closed by the very click that navigates is no longer
  // :modal when this page is captured, yet may still be fading. The mark unnames the
  // shell (styles/motion.css) so that it is not painted over that dialog.
  var VT_LEAVING = 'data-rf-vt-leaving';
  window.addEventListener('pageswap', function (e) {
    if (!e.viewTransition) return;
    var leaving = Array.prototype.some.call(document.querySelectorAll('dialog:not([open])'), function (d) {
      return window.getComputedStyle(d).display !== 'none';
    });
    if (leaving) document.documentElement.setAttribute(VT_LEAVING, '');
  });
  window.addEventListener('pageshow', function () { document.documentElement.removeAttribute(VT_LEAVING); });

  document.addEventListener('htmx:beforeSwap', flush, true);
  document.addEventListener('htmx:beforeSwap', function (e) {
    if (isDetailTarget(e.detail && e.detail.target)) flushSwap();
  }, true);
  document.addEventListener('keydown', flush, true);
  document.addEventListener('htmx:afterSettle', dropScope, true);
  document.addEventListener('htmx:swapError', dropScope, true);

  // transition(update, { key, scope, instant }) -> the transition. Under reduced motion or
  // without the API, update runs at once. Otherwise it runs once, when the browser calls
  // it; until then a call with the same key is folded into this one (its update is not
  // called), and any other call first runs this update, then replaces the transition.
  // instant: no transition for this change. A pending update runs now, a transition still
  // animating is skipped, and update runs at once unless it was the pending one.
  function transition(update, opts) {
    var key = opts && opts.key;
    var instant = !!(opts && opts.instant);
    var same = !!(pending && !pending.done && key !== undefined && pending.key === key && !reduced());
    if (same && !instant) return pending.vt;
    var skipped = flush();
    if (same) return skipped;
    if (!instant && (reduced() || typeof document.startViewTransition !== 'function')) {
      return standIn(Promise.resolve(update()));
    }
    if (current && current !== skipped && typeof current.skipTransition === 'function') current.skipTransition();
    if (instant) return standIn(Promise.resolve(update()));
    var job = { key: key, vt: null, done: false, result: undefined };
    job.run = function () {
      if (job.done) return job.result;
      job.done = true;
      if (pending === job) pending = null;
      job.result = update();
      return job.result;
    };
    pending = job;
    pendingScope = (opts && opts.scope) || null;
    job.vt = document.startViewTransition(job.run);
    return job.vt;
  }

  // --- article open in three columns (design §6.6.2) ----------------------------
  //
  // A trusted click on a list row or a story member that swaps a data-motion-transition
  // target gets transition:true through detail.swapOverride; htmx:beforeTransition
  // vetoes any such transition that does not qualify. The View Transition is then the
  // animation: _layer.vtSwap(target) tells the entrances to stay away.
  var DETAIL = 'detail';
  var DETAIL_TARGET = 'data-motion-transition';
  var MEMBER = '[data-open-story-member]';
  var DETAIL_FROM = '.article-row, ' + MEMBER;
  var DETAIL_GAP = 300; // ms between two such transitions, start to request
  var trustedBy = new WeakMap(); // requesting element -> its last request was a real click
  var trustedMember = null; // htmx.ajax carries no event: the member last really pressed
  var transitioned = new WeakMap(); // swap target -> token, while it swaps in a transition

  function isDetailTarget(el) {
    return !!el && el.nodeType === 1 && el.hasAttribute(DETAIL_TARGET);
  }

  // detail.elt is the dispatching element (the target on beforeSwap), not the requester.
  function requester(detail) {
    return (detail.requestConfig && detail.requestConfig.elt) || detail.elt;
  }

  function detailAllowed(elt) {
    var root = document.documentElement;
    // Connected: htmx dispatches htmx:beforeTransition on the requester, so one that has
    // left the document would get a transition that neither the veto nor the scope sees.
    return !!elt && elt.nodeType === 1 && elt.isConnected && elt.matches(DETAIL_FROM)
      && root.getAttribute('data-layout') === '3' && root.getAttribute('data-bucket') !== 'small'
      && !reduced() && !document.hidden && typeof document.startViewTransition === 'function'
      && trustedBy.get(elt) === true
      && now() - vtStartedAt(DETAIL) >= DETAIL_GAP;
  }

  // The swap spec htmx would use without an override: the nearest hx-swap, else the default.
  function actingSwap(elt) {
    var from = elt.closest('[hx-swap], [data-hx-swap]');
    var own = from && (from.getAttribute('hx-swap') || from.getAttribute('data-hx-swap'));
    if (own && own !== 'unset') return own;
    var config = window.htmx && window.htmx.config;
    return (config && config.defaultSwapStyle) || 'innerHTML';
  }

  document.addEventListener('htmx:configRequest', function (e) {
    var d = e.detail || {};
    var elt = d.elt;
    if (!elt || elt.nodeType !== 1) return;
    var event = d.triggeringEvent;
    trustedBy.set(elt, event ? event.isTrusted === true : elt === trustedMember);
    if (elt.matches(MEMBER)) trustedMember = null;
  }, true);

  function rememberMember(e) {
    var t = e.target;
    var member = t && typeof t.closest === 'function' ? t.closest(MEMBER) : null;
    if (member) trustedMember = e.isTrusted ? member : null;
  }

  document.addEventListener('pointerdown', rememberMember, { capture: true, passive: true });
  document.addEventListener('click', rememberMember, true);

  document.addEventListener('htmx:beforeSwap', function (e) {
    var d = e.detail || {};
    var target = d.target;
    if (!target) return;
    transitioned.delete(target);
    if (!d.shouldSwap || !isDetailTarget(target)) return;
    var elt = requester(d);
    if (!detailAllowed(elt)) return;
    // The whole acting spec: htmx does not merge an override with hx-swap. settle:0ms
    // keeps htmx's settle delay out of the paused rendering of the transition.
    var spec = String(d.swapOverride || actingSwap(elt));
    if (/^\s*none(\s|$)/.test(spec)) return;
    if (!/(^|\s)transition:/.test(spec)) spec += ' transition:true';
    if (!/(^|\s)settle:/.test(spec)) spec += ' settle:0ms';
    d.swapOverride = spec;
    if (/(^|\s)transition:true(\s|$)/.test(spec)) transitioned.set(target, {});
  }, true);

  document.addEventListener('htmx:beforeTransition', function (e) {
    var d = e.detail || {};
    var target = d.target;
    if (!reduced()) {
      if (!isDetailTarget(target)) return;
      if (detailAllowed(requester(d))) { pendingScope = DETAIL; return; }
    }
    e.preventDefault();
    if (target) transitioned.delete(target);
  }, true);

  // One swap settles each of its new elements in one go, so the mark is dropped after
  // all of them (and after the observers of the swap) have run.
  document.addEventListener('htmx:afterSettle', function (e) {
    var target = e.detail && e.detail.target;
    var token = target && transitioned.get(target);
    if (!token) return;
    Promise.resolve().then(function () {
      if (transitioned.get(target) === token) transitioned.delete(target);
    });
  }, true);

  document.addEventListener('htmx:swapError', function (e) {
    var target = e.detail && e.detail.target;
    if (target) transitioned.delete(target);
  }, true);

  function vtSwap(target) {
    return !!target && transitioned.has(target);
  }

  function spring(opts) {
    var a = anime();
    if (reduced() || !a || typeof a.spring !== 'function') return undefined;
    return a.spring(opts);
  }

  // rf-motion:legacy-animate start
  //
  // RFMotion.animate / RFMotion.stagger: the JS-engine path, kept with its contract
  // until its last caller, feeds-settings.js, moves to RFMotion.play (s4), then
  // removed. Under reduced motion (or without anime.js) the end state is set
  // at once; every timing key is capped so the animation ends by --t-slow.

  // Keys anime.js reads as timing or callbacks, never as animated properties.
  var TIMING_KEYS = {
    duration: 1, delay: 1, endDelay: 1, ease: 1, easing: 1, loop: 1, loopDelay: 1, alternate: 1,
    reversed: 1, autoplay: 1, frameRate: 1, playbackRate: 1, playbackEase: 1,
    composition: 1, modifier: 1, keyframes: 1,
  };
  var SEGMENT_KEYS = ['duration', 'delay', 'endDelay'];

  // A timing value in ms for one target; junk and negatives count as 0.
  function ms(v, self, args) {
    var n = Number(typeof v === 'function' ? v.apply(self, args || []) : v);
    return isFinite(n) && n > 0 ? n : 0;
  }

  function hasTiming(o) {
    if (!isPlainObject(o)) return false;
    for (var i = 0; i < SEGMENT_KEYS.length; i++) if (has(o, SEGMENT_KEYS[i])) return true;
    return false;
  }

  // Caps the timing keys of `own` (in the order duration, delay, endDelay) into what
  // `budget` leaves after the `fixed` values, which count but are not ours to change.
  // Returns the capped keys: numbers when every input is static, functions otherwise.
  function fit(own, fixed, budget) {
    var keys = [];
    var dynamic = false;
    var i;
    for (i = 0; i < SEGMENT_KEYS.length; i++) {
      if (!has(own, SEGMENT_KEYS[i])) continue;
      keys.push(SEGMENT_KEYS[i]);
      if (typeof own[SEGMENT_KEYS[i]] === 'function') dynamic = true;
    }
    for (i = 0; i < fixed.length; i++) if (typeof fixed[i] === 'function') dynamic = true;
    function alloc(self, args) {
      var left = budget;
      for (var j = 0; j < fixed.length; j++) left -= ms(fixed[j], self, args);
      left = Math.max(0, left);
      var out = {};
      for (var k = 0; k < keys.length; k++) {
        out[keys[k]] = Math.min(ms(own[keys[k]], self, args), left);
        left -= out[keys[k]];
      }
      return out;
    }
    if (!dynamic) return alloc(null, []);
    var result = {};
    keys.forEach(function (key) {
      result[key] = function () { return alloc(this, arguments)[key]; };
    });
    return result;
  }

  // A keyframe sequence (an array, or an object of percentage keys) whose frames carry
  // their own delay / duration / endDelay: static values are scaled down together so
  // that their sum fits `budget`, keeping their proportions; each function-valued one
  // is capped at an equal share. Returns { frames: a copy, total: the capped sum (an
  // upper bound) }, or null when no frame carries timing (plain value arrays).
  function fitFrames(frames, budget) {
    var keys = Object.keys(frames);
    var count = 0;
    var fnCount = 0;
    var staticSum = 0;
    keys.forEach(function (k) {
      var f = frames[k];
      if (!hasTiming(f)) return;
      SEGMENT_KEYS.forEach(function (t) {
        if (!has(f, t)) return;
        count++;
        if (typeof f[t] === 'function') fnCount++;
        else staticSum += ms(f[t]);
      });
    });
    if (!count) return null;
    var share = budget / count;
    var scale = staticSum > 0 ? Math.min(1, Math.max(0, budget - fnCount * share) / staticSum) : 1;
    var out = Array.isArray(frames) ? frames.slice() : {};
    keys.forEach(function (k) {
      var f = frames[k];
      if (!hasTiming(f)) { out[k] = f; return; }
      var copy = {};
      for (var p in f) if (has(f, p)) copy[p] = f[p];
      SEGMENT_KEYS.forEach(function (t) {
        if (!has(f, t)) return;
        var v = f[t];
        copy[t] = typeof v === 'function'
          ? function () { return Math.min(ms(v, this, arguments), share); }
          : Math.floor(ms(v) * scale);
      });
      out[k] = copy;
    });
    return { frames: out, total: Math.floor(staticSum * scale) + fnCount * share };
  }

  function isFrameList(v) {
    if (!Array.isArray(v)) return false;
    for (var i = 0; i < v.length; i++) if (hasTiming(v[i])) return true;
    return false;
  }

  // The params anime gets: a copy with every timing key capped.
  function capParams(params) {
    var slow = tokens.slow;
    var copy = {};
    for (var key in params) if (has(params, key)) copy[key] = params[key];

    // 1. The top-level duration, defaulting to --t-med.
    var duration = fit({ duration: params.duration == null ? tokens.med : params.duration }, [], slow).duration;
    copy.duration = duration;

    // 2. Keyframe sequences (top-level keyframes and property keyframe arrays) fit in
    //    what a static top-level delay leaves; they may run longer than duration.
    var staticDelay = has(params, 'delay') && typeof params.delay !== 'function'
      ? Math.min(ms(params.delay), Math.max(0, slow - ms(duration))) : 0;
    var frameBudget = slow - staticDelay;
    var framesTotal = 0;
    for (key in copy) {
      if (!has(copy, key)) continue;
      var v = copy[key];
      var isKeyframes = key === 'keyframes' && v !== null && typeof v === 'object';
      if (!isKeyframes && (TIMING_KEYS[key] || !isFrameList(v))) continue;
      var fitted = fitFrames(v, frameBudget);
      if (!fitted) continue;
      copy[key] = fitted.frames;
      framesTotal = Math.max(framesTotal, fitted.total);
    }

    // 3. delay and endDelay take what the body (duration or the longest sequence) leaves.
    var body = duration;
    if (framesTotal > 0) {
      body = typeof duration === 'function'
        ? function () { return Math.max(ms(duration, this, arguments), framesTotal); }
        : Math.max(duration, framesTotal);
    }
    var own = {};
    if (has(params, 'delay')) own.delay = params.delay;
    if (has(params, 'endDelay')) own.endDelay = params.endDelay;
    var top = fit(own, [body], slow);
    if (has(top, 'delay')) copy.delay = top.delay;
    if (has(top, 'endDelay')) copy.endDelay = top.endDelay;

    // 4. Per-property timing objects ({ to, duration, delay }) fit in what the
    //    top-level values they inherit leave.
    for (key in copy) {
      if (!has(copy, key) || TIMING_KEYS[key] || !hasTiming(copy[key])) continue;
      var prop = copy[key];
      var fixed = [];
      if (!has(prop, 'duration')) fixed.push(duration);
      if (!has(prop, 'delay') && has(copy, 'delay')) fixed.push(copy.delay);
      var capped = fit(prop, fixed, slow);
      var inner = {};
      for (var p in prop) if (has(prop, p)) inner[p] = prop[p];
      for (p in capped) inner[p] = capped[p];
      copy[key] = inner;
    }
    return copy;
  }

  // The value a property ends on: [from, to] -> to; { from, to } -> to.
  function endValue(v) {
    if (Array.isArray(v)) return v.length ? endValue(v[v.length - 1]) : undefined;
    if (isPlainObject(v)) return 'to' in v ? endValue(v.to) : undefined;
    return v;
  }

  function endState(params) {
    var out = {};
    for (var key in params) {
      if (!has(params, key)) continue;
      if (TIMING_KEYS[key] || /^on[A-Z]/.test(key)) continue;
      var v = endValue(params[key]);
      if (v !== undefined) out[key] = v;
    }
    return out;
  }

  function toElements(targets) {
    if (!targets) return [];
    if (typeof targets === 'string') return Array.prototype.slice.call(document.querySelectorAll(targets));
    if (targets.nodeType === 1) return [targets];
    if (typeof targets.length === 'number') {
      var out = [];
      for (var i = 0; i < targets.length; i++) out = out.concat(toElements(targets[i]));
      return out;
    }
    return [];
  }

  var TRANSFORMS = {
    x: ['translateX', 'px'], y: ['translateY', 'px'], translateX: ['translateX', 'px'],
    translateY: ['translateY', 'px'], scale: ['scale', ''], scaleX: ['scaleX', ''],
    scaleY: ['scaleY', ''], rotate: ['rotate', 'deg'],
  };

  // Without anime.js: write the end state straight onto each element's style.
  function setStyles(targets, state) {
    var els = toElements(targets);
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var transform = [];
      for (var key in state) {
        var v = typeof state[key] === 'function' ? state[key](el, i, els.length) : state[key];
        if (TRANSFORMS[key]) {
          var unit = typeof v === 'number' ? TRANSFORMS[key][1] : '';
          transform.push(TRANSFORMS[key][0] + '(' + v + unit + ')');
        } else {
          el.style[key] = String(v);
        }
      }
      if (transform.length) el.style.transform = transform.join(' ');
    }
  }

  // A settled stand-in for an anime.js animation. It resolves with undefined (never
  // with itself), so `await` terminates.
  function finished() {
    var p = Promise.resolve();
    function noop() { return api; }
    var api = {
      then: function (a, b) { return p.then(a, b); },
      catch: function (b) { return p.catch(b); },
      play: noop, pause: noop, resume: noop, restart: noop, complete: noop,
      cancel: noop, revert: noop, seek: noop,
      finished: p,
    };
    return api;
  }

  function animate(targets, params) {
    params = params || {};
    var a = anime();
    if (reduced() || !a || typeof a.animate !== 'function') {
      var state = endState(params);
      if (a && a.utils && typeof a.utils.set === 'function') a.utils.set(targets, state);
      else setStyles(targets, state);
      if (typeof params.onComplete === 'function') {
        try { params.onComplete(); } catch (e) { rethrow(e); }
      }
      return finished();
    }
    return a.animate(targets, capParams(params));
  }

  function stagger(value, opts) {
    var a = anime();
    if (reduced() || !a || typeof a.stagger !== 'function') return function () { return 0; };
    return a.stagger(value, opts);
  }
  // rf-motion:legacy-animate end

  var api = {
    tokens: tokens,
    reduced: reduced,
    animate: animate,
    stagger: stagger,
    spring: spring,
    enter: enter,
    transition: transition,
    play: play,
    definePreset: definePreset,
    springs: springs,
    springEase: springEase,
    activeCount: activeCount,
    idle: idle,
    trace: trace,
  };
  // A frozen snapshot, rebuilt by definePreset.
  Object.defineProperty(api, 'presets', { enumerable: true, get: function () { return presetsView; } });

  // The bridge to ui/motion-presets.js: layer-internal, not for other modules.
  // vtSwap(target): is this swap target being swapped inside a View Transition?
  // claim(key): true the first time a key is claimed (a double-load guard).
  var claimed = Object.create(null);
  Object.defineProperty(api, '_layer', {
    enumerable: false,
    value: Object.freeze({
      REST: REST,
      vtSwap: vtSwap,
      claim: function (key) {
        if (claimed[key]) return false;
        claimed[key] = true;
        return true;
      },
    }),
  });
  window.RFMotion = api;
})();
