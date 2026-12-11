// Lint: ESLint's recommended rules (unused variables, undefined names, unreachable code, ...).
// The app has no npm dependencies: CI installs ESLint for the check only (see .github/workflows).
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['.claude/**', 'node_modules/**'] },
  {
    files: ['src/**/*.js', 'scripts/**/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node } },
    rules: { ...js.configs.recommended.rules, 'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }] },
  },
  {
    files: ['public/**/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.browser } },
    rules: { ...js.configs.recommended.rules, 'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }] },
  },
  {
    // tests run in Node and hand functions to the browser (page.evaluate): both sets of names
    files: ['test/**/*.js', 'test/**/*.mjs'],
    // (unused helpers and BOM-bearing sample files are part of test code; undefined names are not)
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node, ...globals.browser } },
    rules: { ...js.configs.recommended.rules, 'no-unused-vars': 'off', 'no-irregular-whitespace': 'off' },
  },
];
