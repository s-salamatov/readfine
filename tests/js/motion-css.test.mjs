// The CSS half of the motion layer (motion design §6.3, §6.4.2, §6.6, §6.11): the motion
// tokens in styles/tokens.css, and styles/motion.css's view-transition cap, the
// cross-document transition, the closing-overlay rules and the reduced-motion reset.
// Read as text and parsed into flat rules, so nothing here builds or touches the
// committed tailwind.css.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...p) => readFileSync(join(REPO, ...p), 'utf8');
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const squash = (s) => s.trim().replace(/\s+/g, ' ');

// Every block that holds declarations becomes {media, selectors, declarations}: media is
// the stack of enclosing at-rule preludes, selectors the comma-split prelude (an at-rule
// with declarations, such as @view-transition, keeps its prelude as the one selector),
// declarations a property → value map ("!important" kept in the value).
function parseRules(source) {
  const css = stripComments(source);
  const rules = [];
  const stack = [];
  let start = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === '"' || c === "'") { i = css.indexOf(c, i + 1); continue; }
    if (c === '{') {
      stack.push({ prelude: squash(css.slice(start, i)), hasChild: false });
      if (stack.length > 1) stack[stack.length - 2].hasChild = true;
      start = i + 1;
    } else if (c === '}') {
      const node = stack.pop();
      const body = css.slice(start, i);
      if (node && !node.hasChild && body.trim()) {
        const declarations = {};
        for (const part of body.split(';')) {
          const at = part.indexOf(':');
          if (at > 0) declarations[squash(part.slice(0, at))] = squash(part.slice(at + 1));
        }
        const selectors = node.prelude.startsWith('@')
          ? [node.prelude]
          : splitSelectors(node.prelude);
        rules.push({ media: stack.map((s) => s.prelude), selectors, declarations });
      }
      start = i + 1;
    }
  }
  return rules;
}

// Splits on top-level commas only (":is(a, b)" stays whole).
function splitSelectors(prelude) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of prelude) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(squash(cur)); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(squash(cur));
  return out;
}

const REDUCED = /prefers-reduced-motion:\s*reduce/;
const NO_PREF = /prefers-reduced-motion:\s*no-preference/;
const isReduced = (r) => r.media.some((m) => REDUCED.test(m));
const motionRules = () => parseRules(read('styles', 'motion.css'));
const inputRules = () => parseRules(read('input.css'));
// The rules that list this exact selector, merged in source order.
function declsFor(rules, selector, pick = () => true) {
  const out = {};
  for (const r of rules) if (pick(r) && r.selectors.includes(selector)) Object.assign(out, r.declarations);
  return out;
}

const OVERLAYS = ['[data-motion]', '.toast', '[data-popover]', '.dialog', '.drawer', '.command-dialog'];
const COMPONENTS = ['.dialog', '.alert-dialog', '.command-dialog', '.drawer', '[data-popover]', '.toaster .toast',
  '.sidebar', '.tabs', '.switch', '.btn', '#sidebar', '#mobile-sidebar-backdrop'];
// Basecoat transitions that `.x *` does not reach: the switch is an input[role=switch]
// (templates/ui/forms.html) with its thumb on ::before; a tab's underline is its ::after.
const OWN_TRANSITIONS = ['input[role=switch]', 'input[role=switch]::before',
  ".tabs > [role='tablist'] > [role='tab']::after",
  // Basecoat sidebar.css: the content beside a sidebar slides its margin, and a group's
  // chevron is the summary's ::after.
  '.sidebar + *', '.sidebar details > summary::after'];

test('motion css: no reduced-motion rule sets transition none on overlays or [data-motion]', () => {
  for (const [name, rules] of [['styles/motion.css', motionRules()], ['input.css', inputRules()]]) {
    for (const r of rules.filter(isReduced)) {
      for (const sel of r.selectors) {
        if (!OVERLAYS.some((o) => sel.includes(o))) continue;
        for (const [prop, value] of Object.entries(r.declarations)) {
          if (prop !== 'transition' && prop !== 'transition-property') continue;
          assert.ok(!/^none\b/.test(value), `${name}: ${sel} { ${prop}: ${value} } under reduced motion`);
        }
      }
    }
  }
  const reduced = motionRules().filter(isReduced);
  assert.deepEqual(declsFor(reduced, '[data-motion]'), {
    animation: 'none !important',
    'transition-duration': '0.01ms !important',
    'transition-delay': '0s !important',
  });
  assert.deepEqual(declsFor(reduced, '.rf-flash'), {
    animation: 'none !important',
    transition: 'none !important',
  });
});

test('motion css: Basecoat components and shell get 0.01 ms under reduced motion, descendants keep their animations', () => {
  const reduced = motionRules().filter(isReduced);
  for (const c of COMPONENTS) {
    for (const sel of [c, `${c} *`, `${c}::backdrop`]) {
      assert.equal(declsFor(reduced, sel)['transition-duration'], '0.01ms !important', `${sel} transition-duration`);
    }
    const own = declsFor(reduced, c);
    assert.ok(own['animation-duration'] === '0.01ms !important' || /^none\b/.test(own.animation ?? ''),
      `${c} animation-duration`);
    if (own['animation-duration']) assert.equal(own['animation-iteration-count'], '1 !important', `${c} iteration count`);
  }
  for (const sel of OWN_TRANSITIONS) {
    assert.equal(declsFor(reduced, sel)['transition-duration'], '0.01ms !important', `${sel} transition-duration`);
  }
  for (const r of reduced) {
    for (const sel of r.selectors) {
      assert.ok(!/^html\b|^:root\b/.test(sel), `reduced-motion rule on ${sel}`);
      if (!/ \*$|::(backdrop|before|after)$/.test(sel)) continue;
      const anim = Object.keys(r.declarations).filter((p) => p.startsWith('animation'));
      assert.deepEqual(anim, [], `${sel} must keep its animations (spinners)`);
    }
  }
});

test('motion css: under reduced motion popover content takes its visibility from the popover at once', () => {
  // Basecoat focuses an [autofocus] field on the popover's transitionend. A descendant that
  // transitions the visibility it inherits is still hidden then (WebKit), so no focus.
  assert.equal(declsFor(motionRules().filter(isReduced), '[data-popover] *')['transition-property'], 'opacity !important');
});

test('motion css: the cross-document transition is declared only under no-preference and capped', () => {
  const all = [...motionRules(), ...inputRules()];
  const vt = all.filter((r) => r.selectors.includes('@view-transition'));
  assert.equal(vt.length, 1, 'one @view-transition');
  assert.ok(vt[0].media.some((m) => NO_PREF.test(m)), `@view-transition inside ${JSON.stringify(vt[0].media)}`);
  assert.ok(!vt[0].media.some((m) => REDUCED.test(m)));
  assert.equal(vt[0].declarations.navigation, 'auto');
  const rules = motionRules();
  for (const sel of ['::view-transition-group(*)', '::view-transition-old(*)', '::view-transition-new(*)']) {
    assert.equal(declsFor(rules, sel, (r) => r.media.length === 0)['animation-duration'], 'var(--t-fast-max)', sel);
  }
  const noPref = (r) => r.media.some((m) => NO_PREF.test(m));
  assert.equal(declsFor(rules, '#sidebar', noPref)['view-transition-name'], 'rf-sidebar');
  assert.equal(declsFor(rules, '#tab-bar', noPref)['view-transition-name'], 'rf-tab-bar');
  for (const r of all.filter((x) => 'view-transition-name' in x.declarations)) {
    assert.ok(noPref(r), `view-transition-name on ${r.selectors.join(', ')} inside ${JSON.stringify(r.media)}`);
  }
});

test('motion css: in-document transition rules live only under html[data-rf-vt], with only root and rf-detail named', () => {
  const rules = motionRules();
  const all = [...rules, ...inputRules()];
  const scoped = (sel) => /^html\[data-rf-vt(="[a-z-]+")?\]/.test(sel);
  for (const r of all) {
    for (const sel of r.selectors) {
      const pseudo = /::view-transition-[a-z-]+\(([^)]*)\)/.exec(sel);
      if (pseudo && pseudo[1] !== '*') {
        assert.ok(scoped(sel), `${sel} outside html[data-rf-vt]`);
        assert.ok(['root', 'rf-detail'].includes(pseudo[1]), sel);
      }
      const name = r.declarations['view-transition-name'];
      if (name === 'rf-detail') assert.ok(scoped(sel), `${sel} names rf-detail outside html[data-rf-vt]`);
      if (scoped(sel) && name) assert.ok(['rf-detail', 'none'].includes(name), `${sel}: ${name}`);
    }
  }
  const noPref = (r) => r.media.some((m) => NO_PREF.test(m));
  assert.equal(declsFor(rules, 'html[data-rf-vt] #article-detail', noPref)['view-transition-name'], 'rf-detail');
  // Every element named for the cross-document transition drops its name in-document.
  const shell = all.filter((r) => /^rf-(?!detail)/.test(r.declarations['view-transition-name'] ?? '')).flatMap((r) => r.selectors);
  assert.deepEqual(shell.slice().sort(), ['#sidebar', '#tab-bar']);
  assert.equal(declsFor(rules, `html[data-rf-vt] :is(${shell.join(', ')})`, noPref)['view-transition-name'], 'none');
  for (const part of ['group', 'old', 'new']) {
    assert.equal(declsFor(rules, `html[data-rf-vt]::view-transition-${part}(root)`).animation, 'none', part);
  }
  // The panel enters and leaves to the right; the (*) rule above still sets how long.
  for (const [sel, name, ease] of [
    ['html[data-rf-vt="shell-open"]::view-transition-new(rf-detail)', 'rf-detail-in', 'var(--rf-ease-out)'],
    ['html[data-rf-vt="shell-close"]::view-transition-old(rf-detail)', 'rf-detail-out', 'var(--rf-ease-in)'],
  ]) {
    const d = declsFor(rules, sel);
    assert.equal(d['animation-name'], name, sel);
    assert.equal(d['animation-timing-function'], ease, sel);
    assert.ok(!('animation' in d) && !('animation-duration' in d), `${sel} keeps the capped duration`);
  }
  const frame = (name, step) => declsFor(rules, step, (r) => r.media.at(-1) === `@keyframes ${name}`);
  assert.deepEqual(frame('rf-detail-in', 'from'), { translate: '16px 0', opacity: '0' });
  assert.deepEqual(frame('rf-detail-in', 'to'), { translate: 'none', opacity: '1' });
  assert.deepEqual(frame('rf-detail-out', 'from'), { translate: 'none', opacity: '1' });
  assert.deepEqual(frame('rf-detail-out', 'to'), { translate: '16px 0', opacity: '0' });
  // The panel itself is never transformed: its bars are position: fixed.
  for (const r of rules.filter((x) => x.selectors.some((s) => s.endsWith('#article-detail')))) {
    for (const prop of ['transform', 'translate', 'scale']) assert.ok(!(prop in r.declarations), prop);
  }
});

test('motion css: shell names drop while a modal is open, inside no-preference only', () => {
  const modal = motionRules().filter((r) => 'view-transition-name' in r.declarations
    && r.selectors.some((s) => s.includes(':modal')));
  assert.equal(modal.length, 1);
  assert.deepEqual(modal[0].selectors, ['html:has(:modal) :is(#sidebar, #tab-bar)']);
  assert.deepEqual(modal[0].declarations, { 'view-transition-name': 'none' });
  assert.equal(modal[0].media.length, 1);
  assert.match(modal[0].media[0], NO_PREF);
});

test('motion css: shell names drop while a closed dialog is still leaving, inside no-preference only', () => {
  const leaving = motionRules().filter((r) => r.selectors.some((s) => s.includes('data-rf-vt-leaving')));
  assert.equal(leaving.length, 1);
  assert.deepEqual(leaving[0].selectors, ['html[data-rf-vt-leaving] :is(#sidebar, #tab-bar)']);
  assert.deepEqual(leaving[0].declarations, { 'view-transition-name': 'none' });
  assert.match(leaving[0].media[0], NO_PREF);
});

test('motion css: the particle layer is fixed, ignores the pointer, sits at z 45 and its particles rest invisible in the star colour', () => {
  const rules = motionRules();
  const top = (r) => r.media.length === 0;
  assert.deepEqual(declsFor(rules, '#rf-motion-layer', top), {
    position: 'fixed', inset: '0', 'pointer-events': 'none', 'z-index': '45', overflow: 'hidden',
  });
  assert.deepEqual(declsFor(rules, '#rf-motion-layer > span', top), {
    position: 'absolute', width: '0.375rem', height: '0.375rem', margin: '-0.1875rem 0 0 -0.1875rem',
    'border-radius': '9999px', 'background-color': 'var(--rf-star)', opacity: '0',
  });
});

test('motion css: the list heading count is inline-block, so that count-pop can scale it', () => {
  assert.deepEqual(declsFor(motionRules(), '[data-view-unread-count]', (r) => r.media.length === 0), { display: 'inline-block' });
  assert.deepEqual(declsFor(motionRules(), '#catchup-estimate [data-motion-count]', (r) => r.media.length === 0), { display: 'inline-block' });
});

test('motion css: closing overlays stop catching the pointer at once and exit on tokens', () => {
  const src = read('styles', 'motion.css');
  const LIST = ":is(.dialog, .alert-dialog, .command-dialog, .drawer):not([open]), .drawer[data-closing], [data-popover][aria-hidden='true'], .toaster .toast[aria-hidden='true'] { pointer-events: none; }";
  assert.ok(src.includes(LIST), 'the pointer-events rule, verbatim');
  const rules = parseRules(src);
  for (const sel of [':is(.dialog, .alert-dialog, .command-dialog, .drawer):not([open])', '.drawer[data-closing]',
    "[data-popover][aria-hidden='true']", ".toaster .toast[aria-hidden='true']"]) {
    assert.equal(declsFor(rules, sel, (r) => r.media.length === 0)['pointer-events'], 'none', `${sel} at top level`);
  }
  const plain = rules.filter((r) => !isReduced(r));
  for (const sel of ['.dialog:not([open])', '.alert-dialog:not([open])', '.command-dialog:not([open])',
    "[data-popover][aria-hidden='true']"]) {
    const d = declsFor(plain, sel);
    assert.equal(d['transition-duration'], 'var(--t-fast)', `${sel} exit duration`);
    assert.equal(d['transition-timing-function'], 'var(--rf-ease-in)', `${sel} exit easing`);
  }
  assert.equal(declsFor(plain, ".toaster .toast[aria-hidden='true']")['transition-duration'], 'var(--t-fast-max)');
  // A sheet closes natively (ui/dialog.js): the dialog, its backdrop and its panel leave
  // together, whatever the motion preference (the reduced block still wins with 0.01 ms).
  for (const sel of ['.drawer:not([open])', '.drawer:not([open])::backdrop', '.drawer:not([open]) > *']) {
    const d = declsFor(rules, sel, (r) => r.media.length === 0);
    assert.equal(d['transition-duration'], 'var(--t-fast-max)', `${sel} exit duration`);
    assert.equal(d['transition-timing-function'], 'var(--rf-ease-in)', `${sel} exit easing`);
    // The exit only retimes Basecoat's transition: its properties and allow-discrete stay.
    assert.ok(!('transition' in d) && !('transition-property' in d) && !('transition-behavior' in d), sel);
  }
  for (const r of rules.filter(isReduced)) {
    for (const sel of r.selectors.filter((s) => s.includes('.drawer'))) {
      for (const prop of ['transition', 'transition-property']) {
        assert.ok(!/^none\b/.test(r.declarations[prop] ?? ''), `${sel} { ${prop}: none } under reduced motion`);
      }
    }
  }
  for (const r of plain) {
    for (const [prop, value] of Object.entries(r.declarations)) {
      assert.ok(!/(^|[^\w.-])\d*\.?\d+m?s\b/.test(value), `${r.selectors.join(', ')} { ${prop}: ${value} }: a time literal outside the reduced block`);
    }
  }
});

// The rules for this selector inside the no-preference block, and proof that none of the
// declarations asked for sits anywhere else.
function onlyNoPreference(rules, selector, expected) {
  const noPref = (r) => r.media.length === 1 && NO_PREF.test(r.media[0]);
  assert.deepEqual(declsFor(rules, selector, noPref), expected, `${selector} inside no-preference`);
  const outside = declsFor(rules, selector, (r) => !noPref(r) && !isReduced(r));
  for (const [prop, value] of Object.entries(expected)) assert.notEqual(outside[prop], value, `${selector} ${prop} outside no-preference`);
}

test('motion css: open panels leave scale and translate to panel-in inside no-preference, and the closed state keeps Basecoat\'s properties', () => {
  const rules = motionRules();
  onlyNoPreference(rules, ':is(.dialog, .alert-dialog, .command-dialog)[open] > *', { 'transition-property': 'opacity' });
  onlyNoPreference(rules, '.drawer[open]:not([data-closing]) > *', { 'transition-property': 'transform, scale, rotate' });
  // Nothing else narrows what an overlay transitions, so exits run on Basecoat's list.
  const overlay = /\.(dialog|alert-dialog|command-dialog|drawer)(?![\w-])/;
  const narrowing = rules.filter((r) => !isReduced(r)
    && ('transition' in r.declarations || 'transition-property' in r.declarations || 'transition-behavior' in r.declarations))
    .flatMap((r) => r.selectors).filter((s) => overlay.test(s));
  assert.deepEqual(narrowing.slice().sort(),
    ['.drawer[open]:not([data-closing]) > *', ':is(.dialog, .alert-dialog, .command-dialog)[open] > *']);
});

test('motion css: menus open on --t-fast-max with the overshoot curve, toasts lose Basecoat\'s entrance keyframes, inside no-preference only', () => {
  const rules = motionRules();
  onlyNoPreference(rules, "[data-popover][aria-hidden='false']", {
    'transition-duration': 'var(--t-fast-max)', 'transition-timing-function': 'var(--rf-ease-overshoot)',
  });
  onlyNoPreference(rules, '.toaster .toast', { animation: 'none' });
  // Closing a menu stays as it was.
  const closing = declsFor(rules, "[data-popover][aria-hidden='true']", (r) => !isReduced(r));
  assert.equal(closing['transition-duration'], 'var(--t-fast)');
  assert.equal(closing['transition-timing-function'], 'var(--rf-ease-in)');
});

test('motion css: sidebar folds and the admin sidebar run on tokens, overriding the layered rules, and stay instant under reduced motion', () => {
  const rules = motionRules();
  for (const sel of ['#sidebar .collapsible', '#sidebar .collapsible.collapsed', '#sidebar .collapse-toggle svg']) {
    onlyNoPreference(rules, sel, { 'transition-duration': 'var(--t-fast-max)' });
  }
  for (const sel of ['.sidebar > nav', '.sidebar + *']) {
    onlyNoPreference(rules, sel, { 'transition-duration': 'var(--t-med)' });
  }
  // sidebar.html's own times sit in @layer utilities; motion.css is imported with no
  // layer, so these win without !important.
  assert.match(read('backend', 'app', 'templates', 'app', 'partials', 'sidebar.html'),
    /@layer utilities \{[\s\S]*\.collapsible \{[^}]*transition: max-height 200ms/);
  assert.match(stripComments(read('input.css')), /@import\s+["']\.\/styles\/motion\.css["']\s*;/);
  assert.ok(!stripComments(read('styles', 'motion.css')).includes('@layer'));
  const reduced = rules.filter(isReduced);
  for (const sel of ['#sidebar *', '.sidebar *', '.sidebar + *']) {
    assert.equal(declsFor(reduced, sel)['transition-duration'], '0.01ms !important', sel);
  }
});

test('motion css: the phone sidebar leaves transform and visibility to sidebar-sheet inside no-preference only', () => {
  // mobile_bars.html (frozen with the snapshot) transitions both on the sheet, closed and
  // open. A CSS transition outranks a script animation, so it would hide sidebar-sheet and
  // hand it a mid-transition rest value.
  const bars = read('backend', 'app', 'templates', 'app', 'partials', 'mobile_bars.html');
  assert.match(bars, /transition: transform 200ms ease, visibility 0s linear 200ms;/);
  assert.match(bars, /transition: transform 200ms ease, visibility 0s;/);
  // !important: the open rule there outweighs a selector of ours without it.
  onlyNoPreference(motionRules(), "html[data-bucket='small'][data-sidebar-mode='hideable-up'] #sidebar", { transition: 'none !important' });
});

test('motion tokens: new motion tokens exist, durations unchanged, the dead folder flash is gone', () => {
  const tokens = read('styles', 'tokens.css');
  const root = declsFor(parseRules(tokens), ':root');
  const expected = {
    '--t-fast': '125ms', '--t-fast-max': '165ms', '--t-med': '300ms', '--t-med-max': '400ms', '--t-slow': '700ms',
    '--rf-ease-standard': 'cubic-bezier(0.2, 0, 0, 1)', '--rf-ease-out': 'cubic-bezier(0, 0, 0.2, 1)',
    '--rf-ease-in': 'cubic-bezier(0.4, 0, 1, 1)',
    '--rf-stagger-step': '20ms', '--rf-stagger-max': '10', '--rf-ease-overshoot': 'cubic-bezier(0.34, 1.4, 0.64, 1)',
  };
  for (const [name, value] of Object.entries(expected)) assert.equal(root[name], value, name);
  assert.ok(!stripComments(tokens).includes('--t-press'), 'no --t-press');
  const input = read('input.css');
  assert.ok(!input.includes('folder-just-moved'), '.folder-just-moved removed');
  assert.equal(declsFor(parseRules(input), '.row-just-saved').animation, 'row-just-saved 2s ease-out', '.row-just-saved kept');
  assert.ok(read('styles', 'motion.css').includes('.row-just-saved'), 'motion.css names the .row-just-saved exception');
});

// [ids, classes/attributes/pseudo-classes, elements] of a selector without functional
// pseudo-classes, which none of these has.
function specificity(selector) {
  const count = (re) => (selector.match(re) ?? []).length;
  return [count(/#[\w-]+/g), count(/\.[\w-]+|\[[^\]]*\]|(?<!:):[\w-]+/g), count(/(^|[\s>+~])[a-z][\w-]*/g)];
}
const outweighs = (a, b) => {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
};

test('motion css: the indicator transition htmx injects is removed by a more specific rule in both modes, and the resting indicator stays hidden', () => {
  const rules = motionRules();
  const top = (r) => r.media.length === 0;
  // The two selectors htmx 2.0.4 injects at the end of <head> with the transition.
  const injected = ['.htmx-request .htmx-indicator', '.htmx-request.htmx-indicator'];
  assert.ok(read('backend', 'app', 'static', 'js', 'htmx.min.js').includes('transition: opacity 200ms ease-in'));
  for (const theirs of injected) {
    const ours = `html ${theirs}`;
    assert.deepEqual(declsFor(rules, ours, top), { transition: 'none' }, `${ours} outside every media query`);
    assert.ok(outweighs(specificity(ours), specificity(theirs)), `${ours} outweighs ${theirs}`);
  }
  // htmx's own opacity: 0 keeps a resting indicator hidden: nothing of ours styles it.
  for (const r of [...rules, ...inputRules()]) {
    for (const sel of r.selectors.filter((s) => s.includes('.htmx-indicator'))) {
      assert.ok(!('opacity' in r.declarations) && !('visibility' in r.declarations) && !('display' in r.declarations), sel);
    }
  }
});

test('motion css: confirm and attention rings run on tokens and colour tokens and are off under reduced motion', () => {
  const rules = motionRules();
  const top = (r) => r.media.length === 0;
  const frame = (name, step) => declsFor(rules, step, (r) => r.media.at(-1) === `@keyframes ${name}`);
  for (const [name, time, colour] of [
    ['rf-confirm', '--t-med', '--rf-ok'],
    ['rf-attention-ring', '--t-fast-max', '--destructive'],
  ]) {
    assert.deepEqual(declsFor(rules, `.${name}`, top), { animation: `${name} var(${time}) var(--rf-ease-out)` }, name);
    // Paint only: the ring moves nothing around it.
    assert.deepEqual(frame(name, 'from'), { 'box-shadow': `var(--rf-ring, ) 0 0 0 3px var(${colour})` }, name);
    assert.deepEqual(frame(name, 'to'), { 'box-shadow': 'var(--rf-ring, ) 0 0 0 3px transparent' }, name);
    assert.deepEqual(declsFor(rules, `.${name}`, isReduced), { animation: 'none !important' }, name);
  }
  // A segmented radio face sits in a clipping box: its ring is inset.
  assert.deepEqual(declsFor(rules, '.sr-only + *', top), { '--rf-ring': 'inset' });
});
