// The swipe presets of static/js/ui/motion-presets.js (motion design §6.4.5) next to the
// real motion.js; anime is a stub. read.js owns the row's inline transform and calls
// swipe-snap (tests/js/ui-read.test.mjs covers its side).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const JS = path.join(ROOT, 'backend', 'app', 'static', 'js');

const row = (id) => '<div class="article-row" id="r' + id + '"><button id="star' + id + '" data-star-btn>s</button>'
  + '<span id="dot' + id + '" class="rf-unread-dot"></span></div>';

function load(t) {
  const calls = [];
  const dom = new JSDOM('<!doctype html><html data-rf-motion-trace><head></head><body><div id="article-list">'
    + row(1) + row(2) + '</div></body></html>', {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://readfine.test/',
    beforeParse(w) {
      w.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
      w.anime = {
        waapi: {
          animate(target, params) {
            const call = { target, params, cancelled: 0 };
            calls.push(call);
            return { animations: [{ cancel() { call.cancelled++; } }], revert() {} };
          },
          convertEase: () => 'linear(0, 1)',
        },
        spring: ({ duration }) => ({ settlingDuration: duration * 3, ease: (x) => 1 - Math.pow(1 - x, 3) }),
      };
    },
  });
  const w = dom.window;
  t.after(() => w.close());
  for (const file of ['ui/motion.js', 'ui/motion-presets.js']) {
    const script = w.document.createElement('script');
    script.textContent = fs.readFileSync(path.join(JS, file), 'utf8');
    w.document.head.appendChild(script);
  }
  const t2 = { w, doc: w.document, calls, $: (id) => w.document.getElementById(id) };
  t2.pointerdown = (el) => el.dispatchEvent(new w.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', isPrimary: true, button: 0 }));
  return t2;
}

test('motion swipe: snap animates translate from the drag distance to rest with the snap spring and leaves transform alone', (tc) => {
  const t = load(tc);
  const r = t.$('r1');
  r.style.transform = 'translateX(4px)';
  assert.equal(t.w.RFMotion.play('swipe-snap', r, { from: 0 }), null);
  assert.equal(t.w.RFMotion.play('swipe-snap', r), null);
  assert.equal(t.calls.length, 0, 'no distance, no step');

  assert.ok(t.w.RFMotion.play('swipe-snap', r, { from: -80 }));
  const [call] = t.calls;
  assert.equal(call.target, r);
  assert.deepEqual(Array.from(call.params.translate), ['-80px 0px', 'none']);
  const spring = t.w.RFMotion.springEase('snap');
  assert.deepEqual([call.params.ease, call.params.duration], [spring.ease, spring.duration]);
  assert.ok(call.params.duration <= t.w.RFMotion.tokens.fastMax);
  assert.equal('transform' in call.params, false);
  assert.equal(r.style.transform, 'translateX(4px)');
});

test('motion swipe: a new pointerdown on the row stops the running snap first', (tc) => {
  const t = load(tc);
  t.w.RFMotion.play('swipe-snap', t.$('r1'), { from: 60 });
  t.w.RFMotion.play('swipe-snap', t.$('r2'), { from: 60 });
  const [first, second] = t.calls;
  const seen = [];
  // read.js listens as the event bubbles to document.
  t.doc.addEventListener('pointerdown', () => seen.push(first.cancelled));
  t.pointerdown(t.$('dot1'));
  assert.deepEqual(seen, [1], 'stopped before read.js sees the touch');
  assert.equal(second.cancelled, 0, 'only the row under the pointer');
});

test('motion swipe: the armed event pulses the action icon of its row', (tc) => {
  const t = load(tc);
  const armed = (dir) => t.$('r2').dispatchEvent(new t.w.CustomEvent('rf:swipearmed', { bubbles: true, detail: { dir } }));
  armed('right');
  armed('left');
  assert.deepEqual(t.calls.map((c) => [c.target.id, Array.from(c.params.scale)]),
    [['star2', [1, 1.25, 'none']], ['dot2', [1, 1.25, 'none']]]);
  assert.ok(t.calls.every((c) => c.params.duration === t.w.RFMotion.tokens.fast));
});
