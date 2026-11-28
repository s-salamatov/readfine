// The second file of the motion layer (design:
// docs/arh-w-dev/designs/2026-11-28-motion-design.md, §6.1): the stage 2 presets and
// their wiring. A classic script, loaded deferred right after ui/motion.js.
//
// It talks to the core only through RFMotion.play, definePreset, reduced and tokens and
// through the layer-internal bridge RFMotion._layer { REST, vtSwap, claim }. All engine
// calls stay in motion.js. It writes no text and no structure into elements other code
// owns; data-motion-done is its only mark (§6.14 invariant 6).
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

  // The style htmx is about to use: the override, else the inherited hx-swap, else the
  // default.
  function swapStyle(detail, elt) {
    var spec = detail.swapOverride;
    if (!spec && elt) {
      var from = elt.closest('[hx-swap], [data-hx-swap]');
      spec = from && (from.getAttribute('hx-swap') || from.getAttribute('data-hx-swap'));
    }
    var style = String(spec || '').trim().split(/\s+/)[0];
    if (style && style !== 'unset' && style.indexOf(':') === -1) return style;
    return (window.htmx && window.htmx.config && window.htmx.config.defaultSwapStyle) || 'innerHTML';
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

  // === counters, wave, AI (s2-T13) ==============================================

  // === article (s2-T14) =========================================================

  // === swipe (s2-T15) ===========================================================
})();
