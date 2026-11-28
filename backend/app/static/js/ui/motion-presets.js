// The second file of the motion layer (design:
// docs/arh-w-dev/designs/2026-11-28-motion-design.md, §6.1): the presets of stages 2
// to 4 and their wiring. A classic script, loaded deferred right after ui/motion.js.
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
//   overlays and reveals          §6.4.2, §6.5, §6.7
//   forms, settings, assistant    §6.4.1, §6.4.4, §6.7, §6.9. Its global listeners:
//     and loading                 htmx:beforeSend, htmx:afterRequest, rf:settingsaved,
//                                 rf:settingreverted, relevance-terms-saved,
//                                 rf:sourceschanged; the rest runs on the hooks above.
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
  //   onMutations(fn)   fn(records, added) for every batch of the one body observer;
  //   onStart(fn)       fn() once, when that observer starts watching (at once if it has).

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
  var startHooks = [];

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
  function onStart(fn) { if (observer) fn(); else startHooks.push(fn); }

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
    each(startHooks);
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
    if (hidesAtSettle(d)
      || (id && (id === INLINE || finishing.has(id) || (awaited.has(id) && awaited.get(id).el === d.target)))) {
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

  // === overlays and reveals (s3-T1) =============================================
  //
  // What opens, becomes visible or is built by a module, bound by selector: the overlay
  // macros are part of the offline snapshot and get no data-motion (§6.7), and no module
  // calls the layer. State changes first; closing is CSS (§6.4.2), the phone sidebar
  // aside. Nothing here marks or writes an element, so every reveal plays again.

  var PANEL_FROM = {
    scale: { scale: [0.95, L.REST] },
    right: { translate: ['100% 0px', L.REST] },
    left: { translate: ['-100% 0px', L.REST] },
    bottom: { translate: ['0px 100%', L.REST] },
    top: { translate: ['0px -100%', L.REST] },
  };
  var MENU_ITEMS = ['menuitem', 'menuitemradio', 'menuitemcheckbox'].map(function (role) {
    return '[role=' + role + ']:not([aria-hidden=true])';
  }).join(', ');
  var MENU_CASCADE = 8;
  var MENU_STEP = 12;
  var DETAILS_CASCADE = 10;

  // opts.from: 'scale' (a dialog) or the edge a sheet comes from.
  M.definePreset('panel-in', {
    keys: ['translate', 'scale'], budget: M.tokens.medMax,
    build: function (t, opts) {
      var from = PANEL_FROM[opts.from] || PANEL_FROM.scale;
      var frames = from.scale ? { scale: from.scale.slice() } : { translate: from.translate.slice() };
      return [springStep(t, frames, 'panel', M.tokens.medMax)];
    },
  });

  // opts.items: the entries to bring in, else the menu items of the target.
  M.definePreset('menu-in', {
    keys: ['opacity', 'translate'], budget: 220,
    build: function (t, opts) {
      var items = opts.items || t.querySelectorAll(MENU_ITEMS);
      return Array.prototype.filter.call(items, inView).slice(0, MENU_CASCADE).map(function (item, i) {
        return {
          target: item, duration: M.tokens.fast, delay: i * MENU_STEP,
          frames: { opacity: [0, L.REST], translate: ['0px -4px', L.REST] },
        };
      });
    },
  });

  M.definePreset('toast-in', {
    keys: ['translate', 'scale'], budget: M.tokens.medMax,
    build: function (t) {
      return [springStep(t, { translate: ['0px 100%', L.REST], scale: [0.96, L.REST] }, 'panel', M.tokens.medMax)];
    },
  });

  // The phone sidebar, opts.open its new state; opts.backdrop fades in with the opening.
  // CSS hides a closed sheet at once (and gives it no pointer), so the way out holds
  // visibility until it ends: the one exception to rule 3 (§6.5).
  M.definePreset('sidebar-sheet', {
    keys: ['transform', 'visibility', 'opacity'], exception: 'visibility', budget: M.tokens.medMax,
    build: function (t, opts) {
      if (opts.open === false) {
        var ease = window.getComputedStyle(document.documentElement).getPropertyValue('--rf-ease-in').trim();
        return [{
          target: t, duration: M.tokens.fastMax, ease: ease || 'cubic-bezier(0.4, 0, 1, 1)',
          frames: { transform: ['translateX(0px)', L.REST], visibility: ['visible', 'visible'] },
        }];
      }
      var steps = [springStep(t, { transform: ['translateX(-100%)', L.REST] }, 'panel', M.tokens.medMax)];
      var backdrop = opts.backdrop;
      if (backdrop && backdrop.isConnected) {
        steps.push({ target: backdrop, frames: { opacity: [0, L.REST] }, duration: M.tokens.fastMax });
      }
      return steps;
    },
  });

  function playable(el) { return !!el && !el.closest(SKIP) && rendered(el); }

  // An opened overlay brings its panel in wherever it is.
  function panelIn(panel, from) {
    if (playable(panel)) M.play('panel-in', panel, { from: from });
  }

  // Everything else only where it is seen.
  function reveal(name, el, opts) {
    if (playable(el) && inView(el)) M.play(name, el, opts);
  }

  function popButton(action) {
    return function (row) { reveal('pop', row.querySelector('[data-action="' + action + '"]')); };
  }

  function fadeShort(el) { reveal('fade-up-short', el); }

  // signal -> the attribute it watches and whether its value before the batch makes this
  // a reveal. 'child' (new element children) and 'text' watch childList records.
  var SIGNALS = {
    open: { attribute: 'open', test: REVEAL.open },
    'class': { attribute: 'class', test: REVEAL['class'] },
    touch: {
      attribute: 'class',
      test: function (el, old) {
        return !/(^|\s)touch-active(\s|$)/.test(old || '') && el.classList.contains('touch-active');
      },
    },
    'aria-hidden': { attribute: 'aria-hidden', test: REVEAL['aria-hidden'] },
    hidden: { attribute: 'hidden', test: REVEAL.hidden },
    child: null,
    text: null,
  };

  // The new children a 'child' entry answered: moving one later is not an entrance.
  function take(name, node, opts) {
    if (!playable(node)) return;
    handled.add(node);
    M.play(name, node, opts);
  }

  // play(element, change): change is the batch's childList summary of that element,
  // for 'child' and 'text' only: { added, removed, gone, all, isNew(el) }. added leaves
  // out the nodes another path has dealt with, all keeps them (what htmx swapped in);
  // gone are the removed elements.
  var REGISTRY = Object.freeze([
    {
      selector: 'dialog.dialog, dialog.alert-dialog, dialog.command-dialog', signal: 'open',
      play: function (el) { panelIn(el.firstElementChild, 'scale'); },
    },
    {
      selector: 'dialog.drawer', signal: 'open',
      play: function (el) { panelIn(el.firstElementChild, el.getAttribute('data-side') || 'bottom'); },
    },
    {
      selector: '#search-modal-overlay', signal: 'class',
      play: function () { panelIn(document.getElementById('search-modal-content'), 'scale'); },
    },
    {
      selector: '#feedback-modal-overlay', signal: 'class',
      play: function (el) { panelIn(el.lastElementChild, 'scale'); },
    },
    { selector: '#label-picker', signal: 'class', play: function (el) { reveal('pop', el); } },
    {
      selector: '#detail-share-picker', signal: 'class',
      play: function (el) { reveal('menu-in', el, { items: el.querySelectorAll('button') }); },
    },
    {
      selector: '[data-popover]', signal: 'aria-hidden',
      play: function (el) { reveal('menu-in', el.querySelector('[role=menu]')); },
    },
    { selector: '[role=tabpanel]', signal: 'hidden', play: fadeShort },
    {
      // Undo, or a failed send putting the row back: the layer cannot tell them apart.
      selector: '[data-rf-delete-key]', signal: 'hidden',
      play: function (el) { reveal('fade-up', el); reveal('flash', el); },
    },
    { selector: '[data-rf-pending-empty], [data-rf-pending-sep]', signal: 'hidden', play: fadeShort },
    { selector: '.mark-read-row', signal: 'touch', play: popButton('mark-read') },
    { selector: '.feed-nav-row', signal: 'touch', play: popButton('feed-refresh') },
    {
      selector: '#toaster', signal: 'child',
      play: function (el, change) {
        change.added.forEach(function (n) {
          if (!n.matches('.toast')) return;
          take('toast-in', n);
          // The tick of a confirm (§6.3): the icon of a success toast.
          var tick = n.matches('[data-category="success"]') && n.querySelector('.toast-content > svg');
          if (tick && playable(n)) M.play('pop', tick);
        });
      },
    },
    {
      selector: '#toaster .toast > .toast-content > section > h2', signal: 'text',
      play: function (el, change) {
        if (!change.isNew(el.closest('.toast')) && playable(el)) M.play('fade-up-short', el);
      },
    },
    {
      selector: '#rf-palette-results', signal: 'child',
      play: function (el, change) {
        var items = [];
        change.added.forEach(function (n) {
          if (n.closest(SKIP)) return;
          if (n.matches('[role=menuitem]')) items.push(n);
          items.push.apply(items, n.querySelectorAll('[role=menuitem]'));
        });
        if (items.length && playable(el)) M.play('list-enter', el, { items: items, max: 6, step: 15 });
      },
    },
    {
      // page.js writes the banner anew on every count; only an empty slot being filled enters.
      selector: '[data-rf-slot="offline-banner"]', signal: 'child',
      play: function (el, change) {
        if (change.removed) return;
        change.added.forEach(function (n) { take('fade-up', n, { dy: -8 }); });
      },
    },
    {
      // The panel, not the scrim.
      selector: 'body', signal: 'child',
      play: function (el, change) {
        change.added.forEach(function (n) {
          var panel = n.matches('[data-rf-logout-dialog], [data-rf-logout-busy]') && n.firstElementChild;
          if (panel && playable(panel)) M.play('pop', panel);
        });
      },
    },
  ].concat(stage4Entries()).map(Object.freeze));

  // One selector per watched attribute and one for childList, so that an element nothing
  // is registered for costs one matches() per record (§6.10).
  var watched = {}; // attribute name, or 'childList' -> { selector, entries }
  REGISTRY.forEach(function (entry) {
    var key = SIGNALS[entry.signal] ? SIGNALS[entry.signal].attribute : 'childList';
    var group = watched[key] || (watched[key] = { selector: '', entries: [] });
    group.selector += (group.selector ? ', ' : '') + entry.selector;
    group.entries.push(entry);
  });

  // Is el, or something around it, a node of this batch? Its changes are part of building
  // it (pending.js hides and shows parts of swapped-in content), not a reveal.
  function within(added, el) {
    for (var n = el; n; n = n.parentElement) if (added.has(n)) return true;
    return false;
  }

  function matching(records, added) {
    var attributes = new Map(); // element -> { attribute: its value before the batch }
    var children = new Map(); // element -> { added: [], removed }
    records.forEach(function (r) {
      var el = r.target;
      var group = watched[r.type === 'childList' ? 'childList' : r.attributeName];
      if (!group || el.nodeType !== 1 || !el.matches(group.selector)) return;
      if (r.type === 'attributes') {
        if (!attributes.has(el)) attributes.set(el, {});
        var seen = attributes.get(el);
        if (!(r.attributeName in seen)) seen[r.attributeName] = r.oldValue;
        return;
      }
      var change = children.get(el);
      if (!change) {
        change = {
          added: [], all: [], gone: [], removed: false,
          isNew: function (n) { return within(added, n); },
        };
        children.set(el, change);
      }
      Array.prototype.forEach.call(r.addedNodes, function (n) {
        if (n.nodeType !== 1 || n.parentNode !== el || change.all.indexOf(n) !== -1) return;
        change.all.push(n);
        if (!handled.has(n)) change.added.push(n);
      });
      Array.prototype.forEach.call(r.removedNodes, function (n) {
        if (n.nodeType !== 1) return;
        change.removed = true;
        change.gone.push(n);
      });
    });
    return { attributes: attributes, children: children };
  }

  onMutations(function (records, added) {
    var found = matching(records, added);
    found.attributes.forEach(function (seen, el) {
      // A data-motion of its own is the entrances' business.
      if (!el.isConnected || replacingHas(el.id) || el.closest(SKIP) || entranceOf(el)) return;
      Object.keys(seen).forEach(function (attribute) {
        watched[attribute].entries.forEach(function (entry) {
          if (!SIGNALS[entry.signal].test(el, seen[attribute]) || !el.matches(entry.selector)) return;
          // A dialog swapped in and opened in one task has opened all the same.
          if (entry.signal !== 'open' && within(added, el)) return;
          entry.play(el);
        });
      });
    });
    found.children.forEach(function (change, el) {
      if (!el.isConnected) return;
      watched.childList.entries.forEach(function (entry) {
        if (el.matches(entry.selector)) entry.play(el, change);
      });
    });
  });

  // <details>: toggle does not bubble, and dialogs and popovers fire it too. Not before
  // the observer watches. One that is open from the start, or inserted open, also fires
  // toggle, possibly later than the observer's batch: its first one, while still open,
  // plays nothing. Closing is instant.
  var painted = new WeakSet(); // <details> that arrived open

  function paintOpen(root) {
    if (root.matches && root.matches('details[open]')) painted.add(root);
    Array.prototype.forEach.call(root.querySelectorAll('details[open]'), function (el) { painted.add(el); });
  }

  onStart(function () { paintOpen(document); });
  onMutations(function (records, added) { added.forEach(paintOpen); });

  document.addEventListener('toggle', function (e) {
    var el = e.target;
    if (!observer || !el || el.tagName !== 'DETAILS' || painted.delete(el) || !el.open) return;
    var after = false;
    Array.prototype.filter.call(el.children, function (child) {
      if (after) return playable(child) && inView(child);
      after = child.tagName === 'SUMMARY';
      return false;
    }).slice(0, DETAILS_CASCADE).forEach(function (child) { M.play('fade-up-short', child); });
  }, true);

  // The phone sidebar: html.mobile-sidebar-open, in the one mode where it is a sheet. The
  // full-screen classes beside it are shown by the View Transition (§6.6.1).
  var SHEET_OPEN = /(^|\s)mobile-sidebar-open(\s|$)/;
  var SHEET_MODE = 'html[data-bucket="small"][data-sidebar-mode="hideable-up"]';

  onStart(function () {
    var root = document.documentElement;
    new window.MutationObserver(function (records) {
      var open = root.classList.contains('mobile-sidebar-open');
      if (open === SHEET_OPEN.test(records[0].oldValue || '') || !root.matches(SHEET_MODE)) return;
      var sheet = document.getElementById('sidebar');
      if (!playable(sheet)) return;
      M.play('sidebar-sheet', sheet, { open: open, backdrop: document.getElementById('mobile-sidebar-backdrop') });
    }).observe(root, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
  });

  // === forms, settings, assistant and loading (s4-T1) ===========================
  //
  // Settings answer their domain events, forms and the assistant the settle of their
  // swap, indicators the request itself, and the rest is bound by selector (the templates
  // concerned are part of the offline snapshot, or modules build the nodes).

  var TYPING = '[id$="-typing"]';
  var TRANSCRIPT = '#general-chat-messages, [id^="chat-messages-"]';
  var CHAT_PATH = /\/(?:htmx\/ai-chat|articles\/\d+\/ai-chat)$/;
  var POLLING = '[hx-trigger*="every"], [hx-trigger^="load"]';
  var INDICATORS = '.htmx-request.htmx-indicator, .htmx-request .htmx-indicator';
  var TEXT_FIELD = 'textarea, input:not([type]), input[type="text"], input[type="url"]';
  var SOURCE_ROW = '[id^="source-row-"]';
  var SKELETONS = 10;
  var NEW_ROWS = 2;

  // Three swings; the ring beside it is the border flash (a CSS class of the core).
  M.definePreset('attention', {
    keys: ['translate'], budget: M.tokens.fastMax, frequent: true,
    build: function (t) {
      var frames = ['0px 0px', '-4px 0px', '4px 0px', '-4px 0px', '4px 0px', '-2px 0px', L.REST];
      return [{ target: t, frames: { translate: frames }, duration: M.tokens.fastMax }];
    },
  });

  function attend(el) {
    if (!el) return;
    M.play('attention', el);
    M.play('attention-ring', el);
  }

  // --- settings -----------------------------------------------------------------

  // The first control of that name, for radios the checked one.
  function named(field) {
    var all = Array.prototype.filter.call(document.getElementsByName(String(field)), function (el) {
      return el.matches('input:not([type="hidden"]), select, textarea');
    });
    if (!all.length || all[0].type !== 'radio') return all[0] || null;
    return all.filter(function (el) { return el.checked; })[0] || all[0];
  }

  // What is seen of a control: itself, or, when it is visually hidden (a segmented
  // radio), what its label shows after it.
  function face(control) {
    if (!control) return null;
    if (!control.classList.contains('sr-only') && rendered(control)) {
      var box = control.getBoundingClientRect();
      if (box.width > 1 && box.height > 1) return control;
    }
    var label = control.closest('label');
    return label ? control.nextElementSibling || label : null;
  }

  function onSetting(type, answer) {
    document.addEventListener(type, function (e) {
      var el = e.detail && face(named(e.detail.field));
      if (el && onScreen(el)) answer(el);
    });
  }

  onSetting('rf:settingsaved', function (el) { M.play('confirm', el); });
  onSetting('rf:settingreverted', attend);

  // The event comes before htmx swaps the saved list in, so the ring waits for that
  // settle; the timer covers a response that swaps nothing.
  var termsTimer = null;

  function ringTerms() {
    if (termsTimer === null) return;
    clearTimeout(termsTimer);
    termsTimer = null;
    var area = document.getElementById('relevance_terms');
    if (area && onScreen(area)) M.play('confirm', area);
  }

  document.addEventListener('relevance-terms-saved', function () {
    clearTimeout(termsTimer);
    termsTimer = setTimeout(ringTerms, M.tokens.fast);
  });
  onSettled(function (e) { if (e.target && e.target.id === 'relevance_terms') ringTerms(); });

  // --- busy-in (m10) ------------------------------------------------------------
  //
  // htmx marks the indicators between beforeRequest and beforeSend. The fade is stopped
  // with its request: during its delay it holds the indicator invisible.

  var busy = new WeakSet(); // indicators fading in for a request
  var busyBy = new WeakMap(); // request -> [{ el, handle }]

  function requestOf(e) { return e.detail && (e.detail.requestConfig || e.detail.xhr); }

  document.addEventListener('htmx:beforeSend', function (e) {
    var request = requestOf(e);
    if (!request) return;
    var started = [];
    Array.prototype.forEach.call(document.querySelectorAll(INDICATORS), function (el) {
      if (busy.has(el) || !playable(el) || !inView(el)) return;
      var handle = M.play('busy-in', el);
      if (!handle) return;
      busy.add(el);
      started.push({ el: el, handle: handle });
    });
    if (started.length) busyBy.set(request, started);
  }, true);

  document.addEventListener('htmx:afterRequest', function (e) {
    var request = requestOf(e);
    var started = request && busyBy.get(request);
    if (!started) return;
    busyBy.delete(request);
    started.forEach(function (one) {
      busy.delete(one.el);
      one.handle.stop();
    });
  }, true);

  // --- forms and the assistant's reply, after settle ----------------------------

  var ruled = new WeakSet(); // requests answered: a swap settles each new element

  function chatPost(config) {
    return !!config && config.verb === 'post' && CHAT_PATH.test(config.path || '');
  }

  // Does this swap bring something a rule below fades in? Then it settles at once.
  function hidesAtSettle(d) {
    return chatPost(d.requestConfig) || (d.boosted === true && d.target === document.body)
      || String(d.serverResponse || '').indexOf('aria-invalid="true"') !== -1;
  }

  // The reply comes with the whole chat area, so nothing else sees it arrive. The module
  // scrolls to it a frame later: it need not be in view yet.
  function reply(area) {
    var error = area.querySelector('[data-chat-error]');
    if (error) {
      if (playable(error)) attend(error);
      return;
    }
    var transcript = area.querySelector(TRANSCRIPT);
    var last = transcript && transcript.lastElementChild;
    if (last && !last.matches('[data-role="user"], .justify-end') && playable(last)) M.play('fade-up', last);
  }

  function formError(root) {
    var field = root.querySelector('[aria-invalid="true"]');
    if (!field) return false;
    if (playable(field) && inView(field)) {
      attend(field);
      var id = (field.getAttribute('aria-describedby') || '').split(/\s+/)
        .filter(function (token) { return /-error$/.test(token); })[0];
      var text = id && document.getElementById(id);
      if (text) reveal('fade-up-short', text);
    }
    return true;
  }

  onSettled(function (e) {
    var d = e.detail || {};
    var config = d.requestConfig;
    var target = d.target;
    if (!config || !target || ruled.has(config) || configPoll.get(config) === true) return;
    ruled.add(config);
    // A same-id replacement is found again under its id.
    var root = target.isConnected ? target : target.id && document.getElementById(target.id);
    if (!root) return;
    if (chatPost(config)) { reply(root); return; }
    var requester = config.elt;
    var form = requester && requester.closest ? requester.closest('form') : null;
    if (!form && d.boosted !== true) return;
    if (d.boosted === true && root === document.body && !L.vtSwap(target)) {
      var main = Array.prototype.filter.call(root.querySelectorAll('main'), function (el) {
        return playable(el) && inView(el);
      })[0];
      if (main) M.play('fade-up', main);
    }
    if (formError(root)) return;
    // The one sticky Save bar (§7): its button rings; no other form answers success.
    if (!form || form.id !== 'reading-form' || root.id !== 'reading-form' || config.verb !== 'post') return;
    var status = d.xhr && d.xhr.status;
    var submit = status >= 200 && status < 300 && root.querySelector('[type="submit"]');
    if (submit) reveal('confirm', submit);
  });

  // --- saved and new sources ----------------------------------------------------

  var saved = null; // { id | known, timer }: the row the next table swap should flash

  function dropSaved() {
    if (saved) clearTimeout(saved.timer);
    saved = null;
  }

  // Capture: before the modules switch the tab and ask for the table.
  document.addEventListener('rf:sourceschanged', function (e) {
    var d = e.detail || {};
    if (d.kind === 'opml') return; // many rows at once
    dropSaved();
    var next = { id: d.id === undefined || d.id === null ? null : String(d.id), known: null };
    if (next.id === null) {
      // Behind the Stats tab there are no rows to compare with: every one would be new.
      if (document.querySelector('#tab-stats[aria-pressed="true"]')) return;
      next.known = new Set(Array.prototype.map.call(document.querySelectorAll(SOURCE_ROW), function (el) {
        return el.id;
      }));
    }
    next.timer = setTimeout(dropSaved, M.tokens.slow * 10);
    saved = next;
  }, true);

  onSettled(function (e) {
    var target = e.detail && e.detail.target;
    if (!saved || !target || target.id !== 'feeds-list') return;
    var wanted = saved;
    dropSaved();
    var rows = wanted.id !== null ? [document.getElementById('source-row-' + wanted.id)]
      : Array.prototype.filter.call(document.querySelectorAll(SOURCE_ROW), function (el) {
        return !wanted.known.has(el.id);
      }).slice(0, NEW_ROWS);
    rows.forEach(function (row) { if (row) reveal('flash', row); });
  });

  // --- bound by selector --------------------------------------------------------

  function idsIn(nodes) {
    var ids = new Set();
    nodes.forEach(function (node) {
      if (node.id) ids.add(node.id);
      Array.prototype.forEach.call(node.querySelectorAll('[id]'), function (el) { ids.add(el.id); });
    });
    return ids;
  }

  // The nodes among these and under them that match.
  function found(nodes, selector) {
    return nodes.reduce(function (out, node) {
      if (node.matches(selector)) out.push(node);
      return out.concat(Array.prototype.slice.call(node.querySelectorAll(selector)));
    }, []);
  }

  // The stage 4 part of the registry above, which calls this while it is built.
  function stage4Entries() {
    return [
      {
        // The reader's own message: ui/assistant.js appends it together with the typing
        // indicator. A cleared or restored transcript removes nodes or brings no indicator.
        selector: '#general-chat-messages, [id^="chat-messages-"]', signal: 'child',
        play: function (el, change) {
          if (change.isNew(el) || change.removed) return;
          if (!change.added.some(function (n) { return n.matches(TYPING); })) return;
          change.added.forEach(function (n) {
            if (!n.matches(TYPING)) take('fade-up-short', n, { dx: 4, dy: 0 });
          });
        },
      },
      {
        selector: '#general-chat-area, #rf-assistant-chat, [id^="chat-area-"]', signal: 'child',
        play: function (el, change) {
          change.added.forEach(function (n) {
            if (!n.matches('[data-chat-error]') || !playable(n)) return;
            handled.add(n);
            attend(n);
          });
        },
      },
      {
        // Polls fill it too, and the result itself arrives on one: the content decides.
        selector: '#catchup-result', signal: 'child',
        play: function (el, change) {
          var result = change.all.filter(function (n) {
            return !n.matches(POLLING) && !replacingHas(n.id) && !entranceOf(n);
          })[0];
          if (result && playable(result)) M.play('fade-up', result);
        },
      },
      {
        // The list is swapped whole: only the configurations that were not there cascade.
        selector: '#catchup-configs-list-wrapper, #catchup-configs-list', signal: 'child',
        play: function (el, change) {
          var old = idsIn(change.gone);
          var items = found(change.all, 'li').filter(function (li) { return !li.id || !old.has(li.id); });
          if (items.length && playable(el)) M.play('list-enter', el, { items: items });
        },
      },
      {
        selector: '[id^="config-menu-"]:not([id^="config-menu-container-"])', signal: 'class',
        play: function (el) { reveal('menu-in', el, { items: el.querySelectorAll('button') }); },
      },
      {
        // The feeds found, else the one alert that is the result.
        selector: '#feed-test-result', signal: 'child',
        play: function (el, change) {
          var items = found(change.all, 'li');
          if (!items.length) items = found(change.all, '.alert');
          if (items.length && playable(el)) M.play('list-enter', el, { items: items });
        },
      },
      {
        selector: '#welcome-error', signal: 'text',
        play: function (el) {
          if (!el.textContent.trim()) return;
          reveal('fade-up-short', el);
          var form = el.closest('form');
          var field = form && form.querySelector(TEXT_FIELD);
          if (field && playable(field) && inView(field)) attend(field);
        },
      },
    ];
  }

  // Skeletons, wherever they appear; the article list's own veil has its entrance above.
  onMutations(function (records, added) {
    var seen = new Set();
    added.forEach(function (node) {
      if (node.isConnected) found([node], '.skeleton').forEach(function (el) { seen.add(el); });
    });
    var left = SKELETONS;
    seen.forEach(function (el) {
      if (left < 1 || el.closest('#' + LIST) || !playable(el) || !inView(el)) return;
      left--;
      M.play('fade-up-short', el);
    });
  });

  // First paint (§6.9): the two presets without a hidden start, for what a full page
  // load reports (a rejected sign-in). They are not entrances.
  onStart(function () {
    var marked = document.querySelectorAll('[data-motion="attention"], [data-motion="flash"]');
    Array.prototype.forEach.call(marked, function (el) {
      if (el.hasAttribute(DONE) || !playable(el) || !inView(el)) return;
      el.setAttribute(DONE, '');
      if (el.getAttribute('data-motion') === 'flash') M.play('flash', el);
      else attend(el);
    });
  });
})();
