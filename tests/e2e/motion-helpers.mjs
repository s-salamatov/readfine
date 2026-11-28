// Helpers shared by the motion specs (motion.spec.mjs and the stage-2 ones): the
// in-page instrumentation, RFMotion's trace and idle(), what an animation could leave
// behind on an element, and where to press it.

// ---- in-page instrumentation (runs before the page's own scripts) -------------------

export function instrument() {
  const ATTR = 'data-rf-motion-trace';
  const mark = () => { if (document.documentElement) document.documentElement.setAttribute(ATTR, ''); };
  mark();
  new MutationObserver(mark).observe(document, { childList: true });
  document.addEventListener('DOMContentLoaded', mark);

  const label = (el) => (el && el.nodeType === 1
    ? `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.classList.contains('article-row') ? '.article-row' : ''}${el.matches?.('form') ? '[form]' : ''}`
    : String(el));
  window.__label = label;

  // Script animations (anime.waapi -> Element.animate) present right after a press:
  // the window's bubbling listener runs after motion.js's capture listener on document.
  const scriptAnimations = () => document.getAnimations()
    .filter((a) => a.constructor.name === 'Animation' && !a.effect?.pseudoElement)
    .map((a) => ({
      target: label(a.effect?.target),
      scale: a.effect.getKeyframes().map((k) => k.scale),
      props: [...new Set(a.effect.getKeyframes().flatMap((k) => Object.keys(k)
        .filter((p) => !['offset', 'computedOffset', 'easing', 'composite'].includes(p))))],
      duration: a.effect.getComputedTiming().duration,
      endTime: a.effect.getComputedTiming().endTime,
    }));
  window.__presses = [];
  const onPress = (e) => window.__presses.push({ type: e.type, key: e.key, target: label(e.target), t: performance.now(), animations: scriptAnimations() });
  window.addEventListener('pointerdown', onPress);
  window.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') onPress(e); });

  // Cross-document View Transitions: one record per pagereveal of this document.
  window.__vt = [];
  const vtAnimations = () => document.getAnimations()
    .filter((a) => String(a.effect?.pseudoElement || '').startsWith('::view-transition'))
    .map((a) => ({ pseudo: a.effect.pseudoElement, duration: a.effect.getComputedTiming().duration, endTime: a.effect.getComputedTiming().endTime }));
  window.__vtAnimations = vtAnimations;
  window.addEventListener('pagereveal', async (e) => {
    const vt = e.viewTransition || null;
    const rec = { vt: !!vt, t: performance.now(), anims: [], after: null, done: false };
    window.__vt.push(rec);
    if (!vt) { rec.done = true; return; }
    try {
      await vt.ready;
      rec.anims = vtAnimations();
      // A paused first frame, for the overlay observation (motion e2e case 5).
      if (sessionStorage.getItem('rf-e2e-pause-vt') === '1') {
        sessionStorage.removeItem('rf-e2e-pause-vt');
        const list = document.getAnimations().filter((a) => String(a.effect?.pseudoElement || '').startsWith('::view-transition'));
        list.forEach((a) => { a.pause(); a.currentTime = 0; });
        rec.paused = true;
        await new Promise((resolve) => { window.__resumeVt = () => { list.forEach((a) => a.play()); resolve(); }; });
      }
      await vt.finished;
    } catch (err) {
      rec.error = String(err);
    }
    rec.after = vtAnimations().length;
    rec.done = true;
  });
}

// ---- helpers -------------------------------------------------------------------------

export const traceNames = (page) => page.evaluate(() => window.RFMotion.trace.map((r) => `${r.name} ${window.__label(r.target)}`));
export const clearTrace = (page) => page.evaluate(() => { window.RFMotion.trace.length = 0; window.__presses.length = 0; });
export const idle = (page) => page.evaluate(() => window.RFMotion.idle());

// The inline values a press could leave behind: every inline longhand (Chrome may
// re-serialise style text after revert(), design point 6) and the four motion ones.
export async function inlineState(locator) {
  return locator.evaluate((el) => {
    const longhands = {};
    for (let i = 0; i < el.style.length; i++) longhands[el.style[i]] = el.style.getPropertyValue(el.style[i]);
    return {
      longhands,
      scale: el.style.scale, translate: el.style.translate, opacity: el.style.opacity, transform: el.style.transform,
      computed: { scale: getComputedStyle(el).scale, opacity: getComputedStyle(el).opacity },
    };
  });
}

export async function center(locator) {
  const b = await locator.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

// A point on an element's own surface (a row, a form), off its links, buttons and
// fields, so a press there is the element's own.
export async function rowSpot(locator) {
  await locator.scrollIntoViewIfNeeded();
  return locator.evaluate((row) => {
    const r = row.getBoundingClientRect();
    for (const fy of [0.5, 0.6, 0.7, 0.8, 0.9, 0.4, 0.3, 0.2, 0.1]) {
      for (let fx = 0.95; fx > 0.05; fx -= 0.05) {
        const x = r.left + r.width * fx;
        const y = r.top + r.height * fy;
        const hit = document.elementFromPoint(x, y);
        if (hit && row.contains(hit) && !hit.closest('a, button, [role=button], [role=switch], label, input, select, textarea')) return { x, y };
      }
    }
    throw new Error(`no bare spot on ${row.id}`);
  });
}

// Transitions still running on the element once RFMotion is idle, by property and
// keyframes (an identity scale/translate transition after revert() is a no-op).
export const leftovers = (target) => target.evaluate((el) => el.getAnimations()
  .filter((a) => a.playState === 'running')
  .map((a) => {
    const prop = a.transitionProperty || a.animationName || '';
    const values = a.effect.getKeyframes().map((k) => k[prop]);
    const rest = (v) => (/^(none|1( 1)*|0px( 0px)*)$/.test(String(v).trim()) ? 'rest' : v);
    return { kind: a.constructor.name, prop, identity: values.length > 0 && values.every((v) => rest(v) === rest(values[0])), values };
  }));

// ---- stage 2: what actually animated ---------------------------------------------------
// A second init script (add it before instrument or after, both before the page's own
// scripts). It records, in the page, every Element.animate call (with whether the target
// was still connected and the animation alive a frame later), every opacity
// transitionrun, uncaught errors and rejections, and every in-document View Transition:
// the scope html[data-rf-vt] had when it started, how many others were unfinished, and
// the ::view-transition* animations seen while it ran. It attaches only to `finished`
// (which the layer handles too), so it hides no unhandled rejection of `ready`; a call
// of skipTransition() is recorded as `skipped`.

export function recorder() {
  const rec = { anims: [], runs: [], errors: [], vts: [] };
  window.__rec = rec;
  window.addEventListener('error', (e) => rec.errors.push(`error ${e.message}`));
  window.addEventListener('unhandledrejection', (e) => rec.errors.push(`unhandledrejection ${e.reason}`));
  document.addEventListener('transitionrun', (e) => {
    if (e.propertyName === 'opacity') rec.runs.push({ id: e.target.id, cls: String(e.target.className), t: performance.now() });
  }, true);

  const animate = Element.prototype.animate;
  Element.prototype.animate = function (frames, options) {
    const anim = animate.call(this, frames, options);
    const r = this.getBoundingClientRect();
    const entry = {
      el: this,
      t: performance.now(),
      id: this.id,
      cls: String(this.getAttribute('class') || ''),
      tag: this.tagName.toLowerCase(),
      row: this.closest('.article-row')?.id || '',
      rect: { x: r.x, y: r.y, width: r.width, height: r.height },
      style: { left: this.style.left, top: this.style.top },
      frames: JSON.parse(JSON.stringify(frames)),
      duration: options?.duration,
      delay: options?.delay || 0,
      alive: null,
      finished: false,
    };
    rec.anims.push(entry);
    // A slow frame can end the animation (and the layer's revert) before the next one.
    anim.addEventListener('finish', () => { entry.finished = this.isConnected; });
    requestAnimationFrame(() => { entry.alive = this.isConnected && anim.playState !== 'idle'; });
    return anim;
  };

  const start = Document.prototype.startViewTransition;
  if (typeof start !== 'function') return;
  Document.prototype.startViewTransition = function (...args) {
    const call = {
      t: performance.now(),
      scope: document.documentElement.getAttribute('data-rf-vt'),
      live: rec.vts.filter((v) => !v.done).length,
      done: false,
      finishedAt: null,
      anims: {},
    };
    rec.vts.push(call);
    const vt = start.apply(this, args);
    const end = () => { call.done = true; call.finishedAt = performance.now(); };
    vt.finished.then(end, end);
    const collect = () => {
      for (const a of document.getAnimations()) {
        const pseudo = a.effect?.pseudoElement;
        if (!pseudo || !pseudo.startsWith('::view-transition')) continue;
        call.anims[`${pseudo} ${a.animationName || ''}`] = a.effect.getComputedTiming().endTime;
      }
    };
    const sample = () => {
      collect();
      if (!call.done) requestAnimationFrame(sample);
    };
    // Timers too: a busy page may get no frame while the animations run.
    const tick = () => {
      collect();
      if (!call.done) setTimeout(tick, 8);
    };
    setTimeout(tick, 0);
    requestAnimationFrame(sample);
    const skip = vt.skipTransition;
    vt.skipTransition = function () { call.skipped = 'skipTransition() called'; return skip.call(vt); };
    return vt;
  };
}

// Everything recorded so far, without the element references.
export const recorded = (page) => page.evaluate(() => ({
  anims: window.__rec.anims.map(({ el, ...rest }) => rest),
  runs: window.__rec.runs,
  errors: window.__rec.errors,
  vts: window.__rec.vts,
}));
export const clearRecorded = (page) => page.evaluate(() => {
  window.__rec.anims.length = 0; window.__rec.runs.length = 0; window.__rec.vts.length = 0;
  window.RFMotion.trace.length = 0;
});
// The presets started, presses left out.
export const presets = (page) => page.evaluate(() => window.RFMotion.trace
  .filter((r) => !r.name.startsWith('press'))
  .map((r) => `${r.name} ${window.__label(r.target)}`));
// htmx done with every request and swap.
export const settled = (page) => page.waitForFunction(
  () => !document.querySelector('.htmx-request, .htmx-settling, .htmx-swapping, .htmx-added'),
  null, { polling: 'raf' },
);
// A horizontal touch drag through Chrome's own touch input (CDP).
export async function touchDrag(cdp, { x, y }, dx, { rest = 150 } = {}) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 8; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + Math.round((dx * i) / 8), y }] });
  }
  if (rest) await new Promise((r) => setTimeout(r, rest));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

// ---- closing overlays (lifted from the s2 closing-overlay case) ------------------------

// Holds the exit of the overlay at `selector` so that no load can race it: an observer
// reacts to the closing change of `attr` ('open' removed, or aria-hidden set to 'true')
// in its microtask, the same task as the close, forces style and pauses the CSS
// transitions and animations of the overlay and its subtree. Resolves to release(): it
// plays them on and answers what was held.
export async function holdExit(page, selector, attr) {
  await page.evaluate(({ selector, attr }) => {
    const el = document.querySelector(selector);
    let held = [];
    const observer = new MutationObserver(() => {
      const closing = attr === 'open' ? !el.open : el.getAttribute(attr) === 'true';
      if (!closing) return;
      observer.disconnect();
      void getComputedStyle(el).opacity;
      held = el.getAnimations({ subtree: true })
        .filter((a) => ['CSSTransition', 'CSSAnimation'].includes(a.constructor.name) && a.playState === 'running')
        .map((a) => {
          a.pause();
          return {
            animation: a,
            own: a.effect.target === el && !a.effect.pseudoElement,
            on: `${window.__label(a.effect.target)}${a.effect.pseudoElement || ''}`,
            prop: a.transitionProperty || a.animationName,
            duration: a.effect.getTiming().duration,
          };
        });
    });
    observer.observe(el, { attributes: true, attributeFilter: [attr] });
    window.__release = () => {
      observer.disconnect();
      return held.map(({ animation, ...rec }) => { animation.play(); return rec; });
    };
  }, { selector, attr });
  return () => page.evaluate(() => window.__release());
}

// One real click at `point`, swallowed on window so the page stays as it is. Resolves to
// what it hit, whether that was inside `selector`'s element, and whether that element was
// still on its way out (a held, paused exit counts).
export async function clickThrough(page, point, selector) {
  await page.evaluate((selector) => {
    window.__clicked = null;
    window.addEventListener('click', (e) => {
      e.preventDefault(); e.stopImmediatePropagation();
      const el = document.querySelector(selector);
      const opacity = el ? Number(getComputedStyle(el).opacity) : 0;
      window.__clicked = {
        t: performance.now(),
        target: window.__label(e.target),
        inside: !!el?.contains(e.target),
        exiting: !!el && (el.getAnimations().some((a) => ['running', 'paused'].includes(a.playState)) || (opacity > 0 && opacity < 1)),
      };
    }, { capture: true, once: true });
  }, selector);
  await page.mouse.click(point.x, point.y);
  return page.evaluate(() => window.__clicked);
}
