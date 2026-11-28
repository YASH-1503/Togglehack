// Demo content: a small fictional open-source project, "tinyflags".
// Nothing here is a real repository.

export const PROJECT = {
  name: 'tinyflags',
  tagline: 'A tiny feature-flag library for JavaScript',
  stars: '1.2k',
  language: 'JavaScript',
};

export const ISSUES = [
  {
    id: 41,
    title: 'Support remote config with ETag caching',
    labels: ['enhancement', 'performance'],
    comments: 14,
    body: 'Fetch flags from a remote URL and cache them with ETag headers so clients only download changes.',
  },
  {
    id: 37,
    title: 'Flaky test in evaluator on Windows',
    labels: ['bug', 'ci'],
    comments: 6,
    body: 'The evaluator test sometimes times out on Windows runners.',
  },
  {
    id: 12,
    title: 'Reject flag names longer than 64 characters',
    labels: ['good first issue', 'bug'],
    comments: 2,
    good: true,
    body:
      '`isValidFlagName()` in `src/validate.js` accepts names of any length, but the dashboard can only store 64 characters. ' +
      'Names longer than 64 characters should be rejected. A failing test already exists in `test/validate.test.js`.',
  },
  {
    id: 29,
    title: 'Docs: add a TypeScript example to the README',
    labels: ['documentation'],
    comments: 3,
    body: 'Show how to use tinyflags with TypeScript types.',
  },
];

export const GOOD_ISSUE = ISSUES.find((i) => i.good);

export const BRANCH = 'fix-flag-name-length';

// The file the contributor edits. The bug: no length limit.
export const BUGGY_CODE = `// src/validate.js
// A flag name may use lowercase letters, digits and underscores.
export function isValidFlagName(name) {
  return /^[a-z0-9_]+$/.test(name);
}
`;

// Tests run in the browser against whatever the user wrote.
export const TESTS = [
  { name: 'accepts "new_checkout"', run: (f) => f('new_checkout') === true },
  { name: 'rejects an empty name', run: (f) => f('') === false },
  { name: 'rejects uppercase letters', run: (f) => f('NewCheckout') === false },
  { name: 'accepts a 64-character name', run: (f) => f('a'.repeat(64)) === true },
  { name: 'rejects a 65-character name', run: (f) => f('a'.repeat(65)) === false },
];

export function runTests(code) {
  let fn;
  try {
    const body = code.replace(/^\s*export\s+/m, '') + '\nreturn isValidFlagName;';
    fn = new Function(body)();
    if (typeof fn !== 'function') throw new Error('isValidFlagName is not a function');
  } catch (err) {
    return { ok: false, error: `SyntaxError: ${err.message}`, results: [] };
  }
  const results = TESTS.map((t) => {
    try {
      return { name: t.name, pass: !!t.run(fn) };
    } catch (err) {
      return { name: t.name, pass: false, error: err.message };
    }
  });
  return { ok: results.every((r) => r.pass), results };
}

export const CONTRIBUTING_MD = `# Contributing to tinyflags

Thanks for your interest in contributing! Please read this guide before opening a pull request.

## Code of conduct
Be kind and respectful. See CODE_OF_CONDUCT.md.

## Finding something to work on
Issues labelled "good first issue" are a good place to start. Comment on the issue before you begin so maintainers know you are working on it.

## Development environment
tinyflags needs Node.js 20 or newer.

1. Fork the repository and clone your fork:
   git clone tinyflags
2. Move into the project folder:
   cd tinyflags
3. Install dependencies (required before running tests):
   npm install
4. Create a branch for your change:
   git checkout -b <short-description>

## Running tests
   npm test
All tests must pass before a pull request can be merged. CI runs the same command.

## Coding style
- Use ES modules and 2-space indentation.
- Keep functions small and pure where possible.
- Add or update tests for every behaviour change.

## Commit messages
Use the imperative mood ("Fix bug", not "Fixed bug"). Reference the issue number, for example "Fix #12".

## Opening a pull request
Push your branch and open a pull request against main. Fill in the template, link the issue, and describe how you tested your change. A maintainer will review it within a few days.

## Releases
Maintainers publish releases from main using semantic versioning.
`;
