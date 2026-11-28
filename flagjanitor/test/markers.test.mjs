import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMarkers, hasMarkers, fileVerdict, MarkerError } from '../src/markers.mjs';

const src = `import { a, getVariant } from './x.js'; // flagjanitor:replace results_screen -> import { a } from './x.js';
let variant = getVariant(); // flagjanitor:replace results_screen -> let variant = '{winner}';

// flagjanitor:if results_screen=ghost
showGhost();
// flagjanitor:end

// flagjanitor:if results_screen=goal
showGoal();
// flagjanitor:end

// flagjanitor:if results_screen!=control
celebrate();
// flagjanitor:end

// flagjanitor:remove results_screen
export const FLAG = 'results_screen';
// flagjanitor:end
done();
`;

test('keeps the winner, drops the rest, fills {winner}', () => {
  const { text, changed } = applyMarkers(src, 'results_screen', 'ghost');
  assert.equal(changed, true);
  assert.equal(
    text,
    `import { a } from './x.js';
let variant = 'ghost';

showGhost();

celebrate();

done();
`,
  );
  assert.ok(!text.includes('results_screen'));
});

test('control as winner removes != control blocks', () => {
  const { text } = applyMarkers(src, 'results_screen', 'control');
  assert.ok(!text.includes('showGhost') && !text.includes('showGoal') && !text.includes('celebrate'));
  assert.ok(text.includes("let variant = 'control';"));
});

test('html comments and indentation', () => {
  const html = `<div>
  <!-- flagjanitor:if results_screen=goal -->
  <p>goal</p>
  <!-- flagjanitor:end -->
  <span id="x">{v}</span> <!-- flagjanitor:replace results_screen -> <span id="x">{winner}</span> -->
</div>`;
  const { text } = applyMarkers(html, 'results_screen', 'ghost');
  assert.equal(text, `<div>\n  <span id="x">ghost</span>\n</div>`);
});

test('blocks for other flags are left alone, nesting works', () => {
  const s = `// flagjanitor:if other_flag=on
a();
// flagjanitor:if results_screen=goal
b();
// flagjanitor:end
// flagjanitor:end
`;
  const { text } = applyMarkers(s, 'results_screen', 'ghost');
  assert.equal(text, `// flagjanitor:if other_flag=on\na();\n// flagjanitor:end\n`);
});

test('unclosed block is an error', () => {
  assert.throws(() => applyMarkers('// flagjanitor:if results_screen=a\nx\n', 'results_screen', 'a'), MarkerError);
  assert.throws(() => applyMarkers('x\n// flagjanitor:end\n', 'results_screen', 'a'), MarkerError);
});

test('hasMarkers matches only the given flag', () => {
  assert.equal(hasMarkers(src, 'results_screen'), true);
  assert.equal(hasMarkers(src, 'results'), false);
});

test('file marker: keep the winner\'s file, delete the others', () => {
  const src = `// flagjanitor:file onboarding_flow=guided\nexport const guided = 1;\n`;
  assert.equal(fileVerdict(src, 'onboarding_flow', 'guided'), true);
  assert.equal(fileVerdict(src, 'onboarding_flow', 'ai_mentor'), false);
  assert.equal(fileVerdict(src, 'other_flag', 'guided'), null);
  assert.equal(applyMarkers(src, 'onboarding_flow', 'guided').text, 'export const guided = 1;\n');
  assert.equal(hasMarkers(src, 'onboarding_flow'), true);
});
