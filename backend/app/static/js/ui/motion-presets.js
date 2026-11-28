// The second file of the motion layer (design:
// docs/arh-w-dev/designs/2026-11-28-motion-design.md, §6.1): the stage 2 presets and
// their wiring. A classic script, loaded deferred right after ui/motion.js.
//
// It talks to the core only through RFMotion.play, definePreset, reduced, tokens and
// springEase and through the layer-internal bridge RFMotion._layer { REST, vtSwap, claim }. All engine
// calls stay in motion.js. It writes no text and no structure into elements other code
// owns; apart from its own
// #rf-motion-layer, data-motion-done is its only mark (§6.14 invariant 6).
//
// Sections, in order:
//   swap bookkeeping, entrances   §6.4.1, §6.7 (skeleton), §6.9
//   FLIP                          §6.4.2
//   state and particles           §6.4.2 (layer), §6.4.4
//   counters, wave, AI            §6.4.1 (8), §6.4.4, §6.4.6
//   article                       §6.4.1 (article target), §6.4.4 (j/k)
//   swipe                         §6.4.5
(function () {
  'use strict';
  var M = window.RFMotion;
  if (!M || !M._layer || M._layer.claim('motion-presets') !== true) return;
  var L = M._layer;

  // === swap bookkeeping =========================================================
  //
  // What htmx and the DOM are doing right now, shared by the sections below:
  //   isPoll(elt)       the last request of this element is a background refresh;
  //   response          { config, poll, target } of the response htmx swaps now (its
  //                     htmx:oobBeforeSwap events carry no request of their own);
  //   replacingHas(id)  an element with this id is being replaced in place (§6.4.1, 4);
  //   handled           nodes a path has dealt with; OOB nodes are put here up front;
  //   onSettled(fn)     fn(event) on every htmx:afterSettle (once per settled element);
  //   onReleased(fn)    fn(holder) when a response (holder: its requestConfig) or an
  //                     observer batch is over;
  //   onMutations(fn)   fn(records, added) for every batch of the one body observer.

  var DONE = 'data-motion-done';
  var SKIP = '[data-motion-skip]';
  var LIST = 'article-list';
  var SENTINEL = 'load-more-sentinel';
  // A swap into one of these is navigation, even when a load trigger asked for it.
  var NAVIGATION = '#article-list, #article-detail, #inline-article-detail-content, '
    + '[data-motion], [data-motion-transition]';

  var configPoll = new WeakMap(); // requestConfig -> is a background refresh
  var elementPoll = new WeakMap(); // requesting element -> its last request was one
  var response = null;
  var replacing = new Map(); // id -> Set of holders
  var held = new Map(); // holder -> ids
  var handled = new WeakSet();
  var settledHooks = [];
  var releasedHooks = [];
  var mutationHooks = [];

  function rethrow(e) { setTimeout(function () { throw e; }); }

  // One failing hook must not take the others with it.
  function each(hooks, a, b) {
    for (var i = 0; i < hooks.length; i++) {
      try { hooks[i](a, b); } catch (e) { rethrow(e); }
    }
  }

  function onSettled(fn) { settledHooks.push(fn); }
  function onReleased(fn) { releasedHooks.push(fn); }
  function onMutations(fn) { mutationHooks.push(fn); }

  // Before the next paint; the timer covers a tab that renders no frames.
  function nextFrame(fn) {
    var done = false;
    function run() {
      if (done) return;
      done = true;
      fn();
    }
    if (window.requestAnimationFrame) window.requestAnimationFrame(run);
    setTimeout(run, 100);
  }

  function isPoll(elt) { return !!elt && elementPoll.get(elt) === true; }

  function replacingHas(id) { return !!id && replacing.has(String(id)); }

  function hold(id, holder) {
    if (!id) return;
    if (!replacing.has(id)) replacing.set(id, new Set());
    replacing.get(id).add(holder);
    if (!held.has(holder)) held.set(holder, []);
    held.get(holder).push(id);
  }

  function release(holder) {
    (held.get(holder) || []).forEach(function (id) {
      var holders = replacing.get(id);
      if (!holders) return;
      holders.delete(holder);
      if (!holders.size) replacing.delete(id);
    });
    held.delete(holder);
    if (response && response.config === holder) response = null;
    each(releasedHooks, holder);
  }

  // htmx passes no event for `every` and `load`, so the attribute is the signal.
  function pollRequest(elt, event, target) {
    if (event && event.type === 'sidebarRefresh') return true;
    var spec = elt.getAttribute('hx-trigger') || elt.getAttribute('data-hx-trigger') || '';
    if ((event && event.type === 'hx:poll:trigger') || /(^|,)\s*every\s/.test(spec)) return true;
    // A load trigger inside content that is already shown fills it in.
    if (event || !/(^|,)\s*load\b/.test(spec) || elt.id === LIST) return false;
    return !(target && target.nodeType === 1 && target.matches(NAVIGATION));
  }

  document.addEventListener('htmx:configRequest', function (e) {
    var d = e.detail;
    if (!d || !d.elt || d.elt.nodeType !== 1) return;
    var poll = pollRequest(d.elt, d.triggeringEvent, d.target);
    configPoll.set(d, poll);
    elementPoll.set(d.elt, poll);
  }, true);

  // The swap spec htmx is about to use: the override, else the inherited hx-swap ('' for
  // the default).
  function swapSpec(detail, elt) {
    var spec = detail.swapOverride;
    if (!spec && elt) {
      var from = elt.closest('[hx-swap], [data-hx-swap]');
      spec = from && (from.getAttribute('hx-swap') || from.getAttribute('data-hx-swap'));
    }
    return String(spec || '').trim();
  }

  function defaultStyle() {
    return (window.htmx && window.htmx.config && window.htmx.config.defaultSwapStyle) || 'innerHTML';
  }

  // For an entrance that is decided at htmx:afterSettle (until then the new node wears
  // the old classes). htmx settles 20 ms after the swap, long enough to paint the new
  // content once and then hide it again, so this swap settles in its own task.
  function settleAtOnce(detail) {
    var spec = swapSpec(detail, detail.requestConfig && detail.requestConfig.elt);
    if (spec === 'unset') spec = '';
    if (/^none(\s|$)/.test(spec) || /(^|\s)settle:/.test(spec)) return;
    detail.swapOverride = (spec || defaultStyle()) + ' settle:0ms';
  }

  // The style htmx is about to use.
  function swapStyle(detail, elt) {
    var style = swapSpec(detail, elt).split(/\s+/)[0];
    if (style && style !== 'unset' && style.indexOf(':') === -1) return style;
    return defaultStyle();
  }

  function directRows(list) {
    return Array.prototype.filter.call(list.children, function (c) { return c.classList.contains('article-row'); });
  }

  // On window, after every listener that may still change or cancel the swap.
  window.addEventListener('htmx:beforeSwap', function (e) {
    var d = e.detail || {};
    var target = d.target;
    if (!target || !d.shouldSwap || e.defaultPrevented) return;
    var config = d.requestConfig || {};
    var elt = config.elt || d.elt;
    var poll = configPoll.get(config) === true;
    var style = swapStyle(d, elt);
    response = { config: config, poll: poll, target: target };
    if (style === 'outerHTML') hold(target.id, config);
    var beside = style === 'beforebegin' || style === 'afterend';
    var parent = beside ? target.parentElement : target;
    var swap = { poll: poll, parent: parent, before: new Set(parent ? parent.children : []) };
    if (target.id === LIST && style === 'innerHTML') swap.view = true;
    var list = target.id === SENTINEL && target.closest('#' + LIST);
    if (list) swap.append = { list: list, rows: new Set(directRows(list)), played: false };
    swaps.set(target, swap);
    // htmx settles nothing after an empty outerHTML swap or a swap error.
    setTimeout(function () { release(config); }, M.tokens.slow + 100);
  });

  document.addEventListener('htmx:oobBeforeSwap', function (e) {
    var d = e.detail || {};
    var target = d.target;
    var fragment = d.fragment;
    if (!target || !fragment || !fragment.children) return;
    var holder = response ? response.config : {};
    var same = !!target.id && Array.prototype.some.call(fragment.querySelectorAll('[id]'), function (n) {
      return n.id === target.id;
    });
    if (same) {
      hold(target.id, holder);
      if (!response) nextFrame(function () { release(holder); });
    }
    // These very nodes are inserted: no path may play an entrance on them.
    Array.prototype.forEach.call(fragment.children, function (n) {
      handled.add(n);
      if (same && n.id === target.id) n.setAttribute(DONE, '');
    });
  }, true);

  function over(config) {
    // After the observer batch of this swap, which was queued first.
    Promise.resolve().then(function () { release(config); });
  }

  document.addEventListener('htmx:afterSettle', function (e) {
    each(settledHooks, e);
    var config = e.detail && e.detail.requestConfig;
    if (config) over(config);
  });

  document.addEventListener('htmx:swapError', function (e) {
    var config = e.detail && e.detail.requestConfig;
    if (config) over(config);
  });

  // === entrances ================================================================

  var ENTRANCES = { 'fade-up': true, 'fade-up-short': true, pop: true, 'list-enter': true };
  var swaps = new WeakMap(); // swap target -> what htmx:beforeSwap saw

  function rendered(el) {
    return typeof el.checkVisibility !== 'function' || el.checkVisibility();
  }

  // In the window and not scrolled out of a scrolling ancestor.
  function inView(el) {
    var r = el.getBoundingClientRect();
    var h = window.innerHeight || document.documentElement.clientHeight;
    var w = window.innerWidth || document.documentElement.clientWidth;
    if (r.bottom < 0 || r.right < 0 || r.top > h || r.left > w) return false;
    for (var p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (!/auto|scroll/.test(window.getComputedStyle(p).overflowY)) continue;
      var box = p.getBoundingClientRect();
      return r.bottom >= box.top && r.top <= box.bottom;
    }
    return true;
  }

  function entranceOf(el) {
    var name = el && el.getAttribute('data-motion');
    return name && ENTRANCES[name] === true ? name : null;
  }

  function withDescendants(node) {
    return [node].concat(Array.prototype.slice.call(node.querySelectorAll('[data-motion]')));
  }

  // A hidden element stays unmarked: becoming visible plays it. One out of view is
  // marked and stays still.
  function show(el, name) {
    if (el.hasAttribute(DONE) || !rendered(el)) return;
    el.setAttribute(DONE, '');
    if (name === 'list-enter' || inView(el)) M.play(name, el);
  }

  // One cascade over these items of a container, which itself is never marked.
  function cascade(container, items) {
    var fresh = items.filter(function (el) { return !el.hasAttribute(DONE) && rendered(el); });
    if (!fresh.length) return;
    fresh.forEach(function (el) { el.setAttribute(DONE, ''); });
    M.play('list-enter', container, { items: fresh });
  }

  // New elements, from a swap or the observer. Each plays its own data-motion, else the
  // one of the container it arrived in; list-enter containers get one cascade. quiet: a
  // poll or a View Transition swap.
  function arrive(nodes, quiet) {
    var groups = new Map(); // list-enter container -> its new children
    nodes.forEach(function (node) {
      handled.add(node);
      if (!node.isConnected) return;
      if (quiet || replacingHas(node.id) || node.closest(SKIP)) {
        withDescendants(node).forEach(function (el) { el.setAttribute(DONE, ''); });
        return;
      }
      var parent = node.parentElement;
      var own = entranceOf(node);
      var name = own || (node.hasAttribute('data-motion') ? null : entranceOf(parent));
      if (!own && name === 'list-enter') {
        if (!groups.has(parent)) groups.set(parent, []);
        groups.get(parent).push(node);
      } else if (name) {
        show(node, name);
      }
      Array.prototype.forEach.call(node.querySelectorAll('[data-motion]'), function (el) {
        if (el.closest(SKIP)) el.setAttribute(DONE, '');
        else if (entranceOf(el)) show(el, entranceOf(el));
      });
    });
    groups.forEach(function (items, container) { cascade(container, items); });
  }

  // Bubbling on document: the handlers on <body> have already shaped the new content.
  document.addEventListener('htmx:afterSwap', function (e) {
    var el = e.target;
    var d = e.detail || {};
    var target = d.target;
    var swap = target && swaps.get(target);
    if (!swap || !el || el.nodeType !== 1 || !el.isConnected) return;
    var quiet = swap.poll || L.vtSwap(target);
    var append = swap.append;
    if (append && !append.played) {
      append.played = true;
      var rows = directRows(append.list).filter(function (r) { return !append.rows.has(r); });
      rows.forEach(function (r) { handled.add(r); });
      if (!quiet && !append.list.closest(SKIP)) cascade(append.list, rows);
    }
    if (el !== target) {
      if (!handled.has(el)) arrive([el], quiet);
      return;
    }
    var added = Array.prototype.filter.call(swap.parent ? swap.parent.children : [], function (c) {
      return !swap.before.has(c) && !handled.has(c);
    });
    // A new view of the list cascades its rows, same ids or not.
    if (swap.view && !quiet && !el.closest(SKIP)) cascade(el, directRows(el));
    arrive(added, quiet);
  });

  // New children that no htmx path handled (chat bubbles, toasts, the list skeleton).
  function enterAdded(records, added) {
    added.forEach(function (node) {
      if (handled.has(node) || !node.isConnected || node.classList.contains('htmx-added')) return;
      for (var p = node.parentElement; p; p = p.parentElement) if (added.has(p)) return;
      var parent = node.parentElement;
      if (parent && parent.id === LIST && node.classList.contains('article-list-loading')) {
        handled.add(node);
        M.play('fade-up-short', node);
      } else if (node.hasAttribute('data-motion') || entranceOf(parent)) {
        arrive([node], false);
      }
    });
  }

  var REVEAL = {
    hidden: function (el, old) { return old !== null && !el.hasAttribute('hidden'); },
    'aria-hidden': function (el, old) { return old === 'true' && el.getAttribute('aria-hidden') !== 'true'; },
    open: function (el, old) { return old === null && el.hasAttribute('open'); },
    'class': function (el, old) { return /(^|\s)hidden(\s|$)/.test(old || '') && !el.classList.contains('hidden'); },
  };

  // "Became visible" is one of the four changes of REVEAL, compared with the value
  // before the batch; every such time plays again.
  function enterRevealed(records, added) {
    var before = new Map(); // element -> { attribute: its value before the batch }
    records.forEach(function (r) {
      if (r.type !== 'attributes' || added.has(r.target) || !entranceOf(r.target)) return;
      if (!before.has(r.target)) before.set(r.target, {});
      var seen = before.get(r.target);
      if (!(r.attributeName in seen)) seen[r.attributeName] = r.oldValue;
    });
    before.forEach(function (seen, el) {
      var revealed = Object.keys(seen).some(function (a) { return REVEAL[a](el, seen[a]); });
      if (!revealed || !el.isConnected || replacingHas(el.id) || el.closest(SKIP)) return;
      if (!rendered(el) || !inView(el)) return;
      el.setAttribute(DONE, '');
      M.play(entranceOf(el), el);
    });
  }

  onMutations(enterAdded);
  onMutations(enterRevealed);

  // The one observer on body (§6.10).
  function onBatch(records) {
    var added = new Set();
    var gone = new Set(); // ids removed in this batch
    records.forEach(function (r) {
      Array.prototype.forEach.call(r.removedNodes, function (n) { if (n.nodeType === 1 && n.id) gone.add(n.id); });
      Array.prototype.forEach.call(r.addedNodes, function (n) { if (n.nodeType === 1) added.add(n); });
    });
    // The same id removed and added in one batch is a replacement, whoever did it.
    var batch = null;
    added.forEach(function (n) {
      if (!n.id || !gone.has(n.id)) return;
      batch = batch || {};
      hold(n.id, batch);
    });
    if (batch) nextFrame(function () { release(batch); });
    each(mutationHooks, records, added);
  }

  var observer = null;

  function start() {
    if (observer || !document.body || !window.MutationObserver) return;
    observer = new window.MutationObserver(onBatch);
    observer.observe(document.body, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ['hidden', 'class', 'aria-hidden', 'open'], attributeOldValue: true,
    });
  }

  // Nothing plays on first paint: watching starts once the DOMContentLoaded work is done.
  if (document.readyState === 'complete') start();
  else {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(start, 0); });
    window.addEventListener('load', start);
  }

  // === FLIP (s2-T11) ============================================================
  //
  // A cause (a trusted input, a domain event, the swap of a user's request) records
  // where the children of a FLIP container sit. If the observer then sees one of them
  // removed or hidden, the siblings that moved slide from their old place. The state
  // changes first; the flight only follows.

  var FLIP = '#' + LIST + ', [data-motion-flip]';
  var SNAPSHOT_ROWS = 40;
  var FLIGHTS = 10;
  var snapshots = []; // { box, holder: a requestConfig or null, rects: [{ el, left, top }] }

  M.definePreset('flip', {
    keys: ['translate'], budget: M.tokens.fastMax, frequent: true,
    build: function (t, opts) {
      var from = (opts.dx || 0) + 'px ' + (opts.dy || 0) + 'px';
      return [{ target: t, frames: { translate: [from, L.REST] }, duration: M.tokens.fastMax }];
    },
  });

  function isHidden(el) { return el.hasAttribute('hidden') || el.classList.contains('hidden'); }

  function apart(a, b) {
    return a.bottom < b.top || a.top > b.bottom || a.right < b.left || a.left > b.right;
  }

  // The rect of a child on screen inside its box, else null. Rects only: a snapshot
  // sits in front of every input, so it reads no computed style.
  function place(el, box) {
    if (isHidden(el)) return null;
    var r = el.getBoundingClientRect();
    var h = window.innerHeight || document.documentElement.clientHeight;
    var w = window.innerWidth || document.documentElement.clientWidth;
    if (!r.width && !r.height) return null;
    return apart(r, { top: 0, left: 0, bottom: h, right: w }) || apart(r, box.getBoundingClientRect()) ? null : r;
  }

  function forget(drop) { snapshots = snapshots.filter(function (s) { return !drop(s); }); }

  // holder: the request this snapshot lives with; without one it lasts until the next
  // frame.
  function snapshot(box, holder) {
    if (!box || M.reduced()) return;
    if (snapshots.some(function (s) { return s.box === box && s.holder === holder; })) return;
    var rects = [];
    for (var i = 0; i < box.children.length && rects.length < SNAPSHOT_ROWS; i++) {
      var el = box.children[i];
      var r = place(el, box);
      if (!r) continue;
      rects.push({ el: el, left: r.left, top: r.top });
    }
    var snap = { box: box, holder: holder, rects: rects };
    snapshots.push(snap);
    if (!holder) nextFrame(function () { forget(function (s) { return s === snap; }); });
  }

  function closestBox(el) { return el && el.closest ? el.closest(FLIP) : null; }

  function listBox() { return document.getElementById(LIST); }

  // Compared by value: a delete key is not selector-safe.
  function deleteBoxes(trigger) {
    var spec = trigger.getAttribute('data-rf-delete');
    return Array.prototype.filter.call(document.querySelectorAll('[data-rf-delete-key]'), function (row) {
      return row.getAttribute('data-rf-delete-key') === spec;
    }).map(function (row) { return closestBox(row.parentElement); });
  }

  function inputCause(e) {
    if (!e.isTrusted) return;
    var t = e.target;
    if (!t || t.nodeType !== 1) return;
    var box = closestBox(t);
    // A shortcut with nothing focused (Escape closing the inline article) is the list's.
    if (!box && e.type === 'keydown' && (t === document.body || t === document.documentElement)) box = listBox();
    snapshot(box, null);
    var trigger = t.closest('[data-rf-delete]');
    if (trigger) deleteBoxes(trigger).forEach(function (b) { snapshot(b, null); });
  }

  ['click', 'keydown', 'pointerup'].forEach(function (type) {
    document.addEventListener(type, inputCause, true);
  });

  document.addEventListener('rf:markedall', function () { snapshot(listBox(), null); }, true);

  document.addEventListener('savedArticleRemoved', function (e) {
    snapshot(listBox(), null);
    var id = e.detail && e.detail.id;
    var detail = document.getElementById('article-detail');
    var open = '[id="article-content-' + Number(id) + '"]';
    if (!id || !detail || !detail.querySelector(open)) return;
    // app.js empties the open panel in its handler on <body>, which runs after this one.
    Promise.resolve().then(function () {
      var empty = detail.firstElementChild;
      if (!empty || detail.querySelector(open)) return;
      empty.setAttribute(DONE, '');
      M.play('fade-up', empty);
    });
  }, true);

  // The swap of a user's request, main or out of band. A swap of a whole container is
  // navigation: nothing in it slides.
  function swapCause(target) {
    if (!target || target.nodeType !== 1) return;
    forget(function (s) { return target.contains(s.box); });
    if (!response || response.poll) return;
    var box = closestBox(target);
    if (box !== target) snapshot(box, response.config);
  }

  window.addEventListener('htmx:beforeSwap', function (e) {
    var d = e.detail || {};
    if (!d.shouldSwap || e.defaultPrevented) return;
    // swap: none changes nothing here (its target is often <body>); its out-of-band
    // parts arrive below.
    if (swapStyle(d, d.requestConfig && d.requestConfig.elt) !== 'none') swapCause(d.target);
  });

  // The out-of-band parts of the same response.
  document.addEventListener('htmx:oobBeforeSwap', function (e) {
    swapCause(e.detail && e.detail.target);
  }, true);

  onReleased(function (holder) { forget(function (s) { return s.holder === holder; }); });

  // Removed or hidden for good: not moved, not replaced under the same id.
  function left(el) {
    if (el.id && replacingHas(el.id)) return false;
    if (el.isConnected && isHidden(el)) return true;
    return !el.isConnected && !(el.id && document.getElementById(el.id));
  }

  // The boxes a child has just left.
  function leftBoxes(records) {
    var boxes = new Set();
    records.forEach(function (r) {
      if (r.type === 'childList') {
        if (Array.prototype.some.call(r.removedNodes, function (n) { return n.nodeType === 1 && left(n); })) boxes.add(r.target);
        return;
      }
      var el = r.target;
      var hid = r.attributeName === 'hidden' ? r.oldValue === null
        : r.attributeName === 'class' && !/(^|\s)hidden(\s|$)/.test(r.oldValue || '');
      if (hid && el.parentElement && isHidden(el) && left(el)) boxes.add(el.parentElement);
    });
    return boxes;
  }

  // In the observer callback, so before the browser paints the new places.
  onMutations(function (records) {
    if (!snapshots.length) return;
    leftBoxes(records).forEach(function (box) {
      var moved = new Set();
      snapshots.forEach(function (snap) {
        if (snap.box !== box) return;
        snap.rects.forEach(function (was) {
          if (moved.size >= FLIGHTS || moved.has(was.el) || was.el.parentElement !== box) return;
          var now = place(was.el, box);
          if (!now) return;
          var dx = was.left - now.left;
          var dy = was.top - now.top;
          if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
          moved.add(was.el);
          M.play('flip', was.el, { dx: dx, dy: dy });
        });
      });
      // One removal, one flight.
      if (moved.size) forget(function (s) { return s.box === box; });
    });
  });

  // === state and particles (s2-T12) =============================================
  //
  // Star, read and archive are animated from their domain events only, one owner per
  // change (§6.4.4): the same value again plays nothing. The value last shown is what the
  // article's list row says, else what this layer was told last, else what a control
  // says. The row comes first because app.js keeps it true even where no event does
  // (mark on scroll, a new list). The listeners run in capture, before app.js redraws;
  // the play waits for the redraw in a microtask.

  var STAR = '[data-star-btn], [data-bottom-star], [data-header-star]';
  var ARCHIVE = '[data-bottom-archive], [data-header-archive]';
  var PARTICLES = 6;
  var RADIUS = 16;
  var BURSTS = 2;
  var shown = { star: new Map(), read: new Map(), archive: new Map() }; // article id -> value
  var reverting = new Set(); // article ids app.js is putting back after a failed request
  var bursts = 0;

  // A spring step; without the spring maths it is a plain eased one.
  function springStep(target, frames, spring, fallback) {
    var se = M.springEase(spring);
    return { target: target, frames: frames, duration: se ? se.duration : fallback, ease: se ? se.ease : null };
  }

  // opts.particles: the spans of one burst, each resting where it lands.
  M.definePreset('star-on', {
    keys: ['scale', 'opacity', 'translate'], budget: M.tokens.medMax,
    build: function (t, opts) {
      return [springStep(t, { scale: [1, 1.2, L.REST] }, 'pop', M.tokens.medMax)]
        .concat((opts.particles || []).map(function (span) {
          return {
            target: span, duration: M.tokens.med,
            frames: { opacity: [1, L.REST], translate: ['0px 0px', L.REST] },
          };
        }));
    },
  });

  M.definePreset('star-off', {
    keys: ['scale'], budget: M.tokens.fast, frequent: true,
    build: function (t) { return [{ target: t, frames: { scale: [1, 0.85, L.REST] }, duration: M.tokens.fast }]; },
  });

  M.definePreset('revert', {
    keys: ['translate'], budget: M.tokens.fastMax, frequent: true,
    build: function (t) {
      var frames = ['3px 0px', '-3px 0px', '3px 0px', '-3px 0px', '3px 0px', '-3px 0px', L.REST];
      return [{ target: t, frames: { translate: frames }, duration: M.tokens.fastMax }];
    },
  });

  // The unread dot arriving at its new look; opts.read is the new state.
  function dotStep(dot, read) {
    var frames = read === false ? { scale: [0.4, L.REST], opacity: [0, L.REST] } : { scale: [1.6, L.REST] };
    return { target: dot, frames: frames, duration: M.tokens.fast };
  }

  M.definePreset('read-dot', {
    keys: ['scale', 'opacity'], budget: M.tokens.fast, frequent: true,
    build: function (t, opts) { return [dotStep(t, opts.read)]; },
  });

  function rowOf(id) { return document.getElementById('article-row-' + id); }

  // The controls of one article: the article is named by the nearest data-article-id
  // (the row, the bottom bar, the detail), as app.js finds them.
  function controls(selector, id) {
    return Array.prototype.filter.call(document.querySelectorAll(selector), function (el) {
      var owner = el.closest('[data-article-id]');
      return !!owner && owner.getAttribute('data-article-id') === id;
    });
  }

  // The glyph of a row or bar star, the fill of a menu star (app.js _starIsStarred).
  function starred(btn) {
    var svg = btn.querySelector('svg');
    if (svg) return svg.getAttribute('fill') === 'currentColor';
    var span = btn.querySelector('span');
    return !!span && span.textContent.trim() === '★';
  }

  function starNow(id) {
    var row = rowOf(id);
    var btn = row && row.querySelector('[data-star-btn]');
    if (btn) return starred(btn);
    if (shown.star.has(id)) return shown.star.get(id);
    var other = controls(STAR, id)[0];
    return other ? starred(other) : null;
  }

  function readNow(id) {
    var row = rowOf(id);
    var value = row && row.getAttribute('data-is-read');
    if (value) return value === 'true';
    return shown.read.has(id) ? shown.read.get(id) : null;
  }

  function archivedNow(id) {
    var row = rowOf(id);
    var mark = row && row.querySelector('[data-archived-indicator]');
    if (mark) return !isHidden(mark);
    if (shown.archive.has(id)) return shown.archive.get(id);
    var control = controls(ARCHIVE, id)[0];
    var icon = control && control.querySelector('svg');
    return icon ? icon.classList.contains('text-gray-700') : null;
  }

  function onScreen(el) { return rendered(el) && inView(el); }

  // listener(id, value), for a domain event {detail: {id, <key>: value}}.
  function onState(type, key, listener) {
    document.addEventListener(type, function (e) {
      var d = e.detail || {};
      if (d.id === undefined || d.id === null || typeof d[key] !== 'boolean') return;
      listener(String(d.id), d[key]);
    }, true);
  }

  // Runs play() once app.js has redrawn, if the value really changed (an unknown old
  // value counts as a change).
  function changed(map, id, old, value, play) {
    map.set(id, value);
    if (old !== value) Promise.resolve().then(play);
  }

  function removeBurst(spans) {
    if (!spans.live) return;
    spans.live = false;
    bursts--;
    spans.list.forEach(function (s) { s.remove(); });
  }

  function particleLayer() {
    var layer = document.getElementById('rf-motion-layer');
    if (layer) return layer;
    layer = document.createElement('div');
    layer.id = 'rf-motion-layer';
    layer.setAttribute('aria-hidden', 'true');
    layer.setAttribute('inert', '');
    document.body.appendChild(layer);
    return layer;
  }

  // Six spans around the star's centre, or null: when nothing would play, with two
  // bursts in the air, or when something covers the star.
  function burst(star) {
    if (M.reduced() || document.hidden || bursts >= BURSTS || !document.elementFromPoint) return null;
    var r = star.getBoundingClientRect();
    var left = r.left + r.width / 2;
    var top = r.top + r.height / 2;
    var hit = document.elementFromPoint(left, top);
    if (!hit || !star.contains(hit)) return null;
    var layer = particleLayer();
    var spans = { live: true, list: [] };
    for (var k = 0; k < PARTICLES; k++) {
      var angle = k * 2 * Math.PI / PARTICLES;
      var span = document.createElement('span');
      span.style.left = left + 'px';
      span.style.top = top + 'px';
      span.style.setProperty('translate', (RADIUS * Math.cos(angle)).toFixed(2) + 'px '
        + (RADIUS * Math.sin(angle)).toFixed(2) + 'px');
      layer.appendChild(span);
      spans.list.push(span);
    }
    bursts++;
    return spans;
  }

  function starOn(btn) {
    var spans = burst(btn);
    var handle = M.play('star-on', btn, spans ? { particles: spans.list } : undefined);
    if (!spans) return;
    if (!handle) { removeBurst(spans); return; }
    var done = function () { removeBurst(spans); };
    handle.finished.then(done);
    setTimeout(done, M.tokens.medMax + 100);
  }

  onState('articleStarChanged', 'isStarred', function (id, value) {
    if (reverting.delete(id)) { shown.star.set(id, value); return; }
    changed(shown.star, id, starNow(id), value, function () {
      controls(STAR, id).filter(onScreen).forEach(function (btn) {
        if (value) starOn(btn);
        else M.play('star-off', btn);
      });
    });
  });

  // A failed star request. This runs in capture, before app.js (on <body>) sends the old
  // value again: that event is a return, not a change.
  function starFailed(e) {
    var elt = e.detail && e.detail.elt;
    var btn = elt && elt.closest ? elt.closest(STAR) : null;
    var owner = btn && btn.closest('[data-article-id]');
    if (!owner) return;
    var id = owner.getAttribute('data-article-id');
    reverting.add(id);
    // app.js answers within this dispatch, if it answers at all.
    setTimeout(function () { reverting.delete(id); }, 0);
    Promise.resolve().then(function () { M.play('revert', btn); });
  }

  document.addEventListener('htmx:responseError', starFailed, true);
  document.addEventListener('htmx:sendError', starFailed, true);

  // The row's opacity stays with CSS (§6.8, rule 3): only its dot moves.
  onState('articleReadChanged', 'isRead', function (id, value) {
    changed(shown.read, id, readNow(id), value, function () {
      var row = rowOf(id);
      var dot = row && row.querySelector('.rf-unread-dot');
      if (dot && onScreen(dot)) M.play('read-dot', dot, { read: value });
    });
  });

  // The row stays where it is, so no snapshot and no FLIP.
  onState('articleArchiveChanged', 'isArchived', function (id, value) {
    changed(shown.archive, id, archivedNow(id), value, function () {
      var row = rowOf(id);
      var mark = row && row.querySelector('[data-archived-indicator]');
      (mark ? [mark] : []).concat(controls(ARCHIVE, id)).filter(onScreen).forEach(function (el) {
        M.play('pop', el);
      });
    });
  });

  // === counters, wave, AI (s2-T13) ==============================================
  //
  // A counter pops when its number changes, whoever wrote it. The text is already final
  // and this layer never writes it. One memory per counter: its own observer, the body
  // observer and htmx:afterSettle all end in count(), so one change gives one pop.
  // Background refreshes count too: nothing here asks whether a request was a poll.

  var COUNTERS = '#sidebar .mark-read-badge, [data-saved-count], [id^="label-badge-"] .mark-read-badge, '
    + '#mobile-title-count, #article-list [data-view-unread-count], [data-motion-count]';
  // What can be a counter, without the ancestors COUNTERS asks for: a search inside a
  // node filtered by matches(COUNTERS).
  var CANDIDATES = '.mark-read-badge, [data-saved-count], #mobile-title-count, '
    + '[data-view-unread-count], [data-motion-count]';
  var HOLDER = '[id^="label-badge-"], [id^="feed-badge-"], [id^="saved-count-"]';
  var POPS = 8;
  var WAVE_ROWS = 12;
  var WAVE_STEP = 15; // ms
  var BUSY_DELAY = 150; // ms: a quick answer never shows the spinner fading
  var BUSY_WAIT = 10000; // ms: a spinner that has not arrived by then is not awaited
  var AI_ID = /^ai-(summary|context)-\d+$/;
  var POLL_STUB = '[hx-trigger*="every"], .ai-loading-indicator';

  M.definePreset('count-pop', {
    keys: ['scale'], budget: M.tokens.fastMax, frequent: true,
    build: function (t, opts) {
      return [springStep(t, { scale: [1, opts.big ? 1.25 : 1.15, L.REST] }, 'press', M.tokens.fastMax)];
    },
  });

  // opts.items: the dots, top to bottom.
  M.definePreset('mark-all-wave', {
    keys: ['scale', 'opacity'], budget: 300,
    build: function (t, opts) {
      return (opts.items || []).map(function (dot, i) {
        var step = dotStep(dot, true);
        step.delay = i * WAVE_STEP;
        return step;
      });
    },
  });

  M.definePreset('busy-in', {
    keys: ['opacity'], budget: BUSY_DELAY + M.tokens.fast,
    build: function (t) {
      return [{ target: t, frames: { opacity: [0, L.REST] }, duration: M.tokens.fast, delay: BUSY_DELAY }];
    },
  });

  // What names a counter across a replacement: the badge holder's id, its own id, else
  // the view its sidebar link opens (most sidebar badges sit under no id of their own).
  // One without a name is known only as long as its element lives.
  function counterKey(el) {
    var holder = el.closest(HOLDER);
    if (holder) return holder.id;
    if (el.id) return el.id;
    var link = el.closest('#sidebar a[hx-get]');
    return link ? 'view ' + link.getAttribute('hx-get') : null;
  }

  var byElement = new WeakMap(); // counter -> its last number
  var byKey = new Map(); // key -> the last number under it
  var popping = 0;

  function countersIn(node) {
    return [node].concat(Array.prototype.slice.call(node.querySelectorAll(CANDIDATES)))
      .filter(function (el) { return el.matches(COUNTERS); });
  }

  // The number a counter shows, or null: hidden, empty, or only the wrapper of a badge
  // that is a counter itself.
  function numberOf(el) {
    if (isHidden(el) || el.querySelector('.mark-read-badge')) return null;
    var digits = el.textContent.replace(/\D/g, '');
    return digits ? Number(digits) : null;
  }

  function pop(el, big) {
    if (popping >= POPS || !onScreen(el)) return;
    var handle = M.play('count-pop', el, { big: big });
    if (!handle) return;
    popping++;
    var held = true;
    function free() {
      if (!held) return;
      held = false;
      popping--;
    }
    handle.finished.then(free);
    // A badge a swap takes away mid-flight may report no end.
    setTimeout(free, M.tokens.fastMax + 100);
  }

  // Records what the counter shows now; a number that differs from the one last known
  // pops. A first sight never does, and a hidden counter is forgotten.
  function count(el) {
    var key = counterKey(el);
    var n = numberOf(el);
    if (n === null) {
      if (isHidden(el)) {
        byElement.delete(el);
        if (key) byKey.delete(key);
      }
      return;
    }
    var old = key ? byKey.get(key) : byElement.get(el);
    byElement.set(el, n);
    if (key) byKey.set(key, n);
    if (old !== undefined && old !== n) pop(el, Math.abs(n - old) > 1);
  }

  var textObserver = window.MutationObserver && new window.MutationObserver(function (records) {
    records.forEach(function (r) {
      var el = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      el = el && el.closest(COUNTERS);
      if (el && el.isConnected) count(el);
    });
  });

  function watch(el) {
    // Observing a node again only replaces the options.
    if (textObserver) textObserver.observe(el, { childList: true, characterData: true, subtree: true });
    count(el);
  }

  onMutations(function (records, added) {
    added.forEach(function (node) {
      if (node.isConnected) countersIn(node).forEach(watch);
    });
    // Hidden or shown again.
    records.forEach(function (r) {
      if (r.type === 'attributes' && r.target.matches(COUNTERS)) watch(r.target);
    });
  });

  function watchAll() { if (document.body) countersIn(document.body).forEach(watch); }

  if (document.readyState === 'complete') watchAll();
  else {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(watchAll, 0); });
    window.addEventListener('load', watchAll);
  }

  // --- a finished AI block, and the spinner of a new one ------------------------

  var finishing = new Map(); // block id -> { el: the poll stub, holder: its response }
  var awaited = new Map(); // block id -> { el: the block, holder, timer }

  // What is about to be replaced: counters not seen yet, and an AI poll stub.
  function before(target) {
    if (!target || target.nodeType !== 1) return;
    countersIn(target).forEach(watch);
    if (response && AI_ID.test(target.id) && target.matches(POLL_STUB)) {
      finishing.set(target.id, { el: target, holder: response.config });
    }
    var wait = awaited.get(target.id);
    if (response && wait && wait.el === target) wait.holder = response.config;
  }

  window.addEventListener('htmx:beforeSwap', function (e) {
    var d = e.detail || {};
    if (!d.shouldSwap || e.defaultPrevented) return;
    before(d.target);
    var id = d.target && d.target.id;
    if (id && (id === INLINE || finishing.has(id) || (awaited.has(id) && awaited.get(id).el === d.target))) {
      settleAtOnce(d);
    }
  });

  document.addEventListener('htmx:oobBeforeSwap', function (e) {
    before(e.detail && e.detail.target);
  }, true);

  // The element now under this id, once the response that replaced entry.el has
  // settled it (before that it still wears the old classes); the entry is then done.
  function arrived(map, id, entry, config) {
    if (entry.holder !== config) return null;
    var el = document.getElementById(id);
    if (!el || el === entry.el) return null;
    map.delete(id);
    clearTimeout(entry.timer);
    return el;
  }

  onSettled(function (e) {
    if (e.target && e.target.nodeType === 1 && e.target.isConnected) countersIn(e.target).forEach(watch);
    var config = e.detail && e.detail.requestConfig;
    if (!config) return;
    finishing.forEach(function (entry, id) {
      var el = arrived(finishing, id, entry, config);
      if (el && !el.matches(POLL_STUB) && onScreen(el)) M.play('fade-up', el);
    });
    awaited.forEach(function (entry, id) {
      var el = arrived(awaited, id, entry, config);
      if (el && el.matches(POLL_STUB) && onScreen(el)) M.play('busy-in', el);
    });
  });

  onReleased(function (holder) {
    finishing.forEach(function (entry, id) { if (entry.holder === holder) finishing.delete(id); });
  });

  // Capture: before app.js asks for the spinner.
  document.addEventListener('summaryStarted', function (e) {
    var id = e.detail && 'ai-summary-' + e.detail.id;
    var block = id && document.getElementById(id);
    if (!block) return;
    var earlier = awaited.get(id);
    if (earlier) clearTimeout(earlier.timer);
    awaited.set(id, {
      el: block, holder: null,
      timer: setTimeout(function () { awaited.delete(id); }, BUSY_WAIT),
    });
  }, true);

  // The wave runs over the rows still unread on screen. A list that redraws at once
  // takes it along; the counters pop on their own path.
  document.addEventListener('rf:markedall', function (e) {
    var list = listBox();
    if (!list || !(e.detail && e.detail.count > 0)) return;
    var dots = Array.prototype.filter.call(
      list.querySelectorAll('.article-row[data-is-read="false"] .rf-unread-dot'), onScreen);
    if (dots.length) M.play('mark-all-wave', list, { items: dots.slice(0, WAVE_ROWS) });
  }, true);

  // === article (s2-T14) =========================================================
  //
  // The entrance in an article panel is on the new <article>, never on its wrapper: the
  // chat modal (fixed inset-0) comes beside the article in the same swap, and a
  // translate on their parent would pin it to the parent instead of the window.

  var PANEL = 'article-detail';
  var INLINE = 'inline-article-detail-content';

  // Once per element; one out of view is marked and stays still.
  function enterArticle(box, name) {
    var article = box.querySelector('article');
    if (!article || article.hasAttribute(DONE) || box.closest(SKIP) || !rendered(article)) return;
    article.setAttribute(DONE, '');
    if (inView(article)) M.play(name, article);
  }

  // A swap of the panel that no View Transition animates: j/k, a vetoed transition,
  // "Next" on a phone, the answer that lands in a raised story overlay.
  document.addEventListener('htmx:afterSwap', function (e) {
    var target = e.detail && e.detail.target;
    if (!target || e.target !== target || target.id !== PANEL || L.vtSwap(target)) return;
    enterArticle(target, 'fade-up-short');
  });

  // The inline article, once htmx has settled it.
  onSettled(function (e) {
    var target = e.detail && e.detail.target;
    if (target && target.id === INLINE && target.isConnected) enterArticle(target, 'fade-up');
  });

  // j/k open a row with a click of their own on the row itself (app.js _kbOpenRow): the
  // row the cursor moved to flashes. The swipe's click lands on a control inside it.
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!e.isTrusted && t && t.nodeType === 1 && t.matches('.article-row')) M.play('flash', t);
  }, true);

  // === swipe (s2-T15) ===========================================================
  //
  // read.js moves a swiped row with its inline transform and clears it on release; the
  // way back is a translate of this layer, which adds to no transform of read.js.

  var snapping = new WeakSet(); // rows a snap was started on

  // opts.from: where the finger left the row, in px. Without a distance there is no step.
  M.definePreset('swipe-snap', {
    keys: ['translate'], budget: M.tokens.fastMax, frequent: true,
    build: function (t, opts) {
      if (!opts.from) return [];
      snapping.add(t);
      return [springStep(t, { translate: [opts.from + 'px 0px', L.REST] }, 'snap', M.tokens.fastMax)];
    },
  });

  M.definePreset('swipe-commit', {
    keys: ['scale'], budget: M.tokens.fast, frequent: true,
    build: function (t) { return [{ target: t, frames: { scale: [1, 1.25, L.REST] }, duration: M.tokens.fast }]; },
  });

  // A finger on a row owns it at once. Capture, so before read.js: playing the snap with
  // no distance stops the row's running one (play stops what shares its key) and adds
  // nothing.
  document.addEventListener('pointerdown', function (e) {
    var t = e.target;
    var row = t && t.closest ? t.closest('.article-row') : null;
    if (row && snapping.delete(row)) M.play('swipe-snap', row);
  }, true);

  // The drag passed the commit point: the icon of what releasing will do answers.
  document.addEventListener('rf:swipearmed', function (e) {
    var row = e.target;
    var dir = e.detail && e.detail.dir;
    if (!row || !row.querySelector || (dir !== 'right' && dir !== 'left')) return;
    var icon = row.querySelector(dir === 'right' ? '[data-star-btn]' : '.rf-unread-dot');
    if (icon) M.play('swipe-commit', icon);
  });
})();
