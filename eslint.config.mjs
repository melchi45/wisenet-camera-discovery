// ESLint: bug-finding rules only (the "recommended" sets). There is no
// formatter and no style rule, so a lint fix never reformats code.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Every src/ file belongs to one of these; a file in none of them is an error.
const TS_PROJECTS = [
  'tsconfig.extension.json',
  'tsconfig.node.json',
  'src/common/tsconfig.socket.json',
  'src/shared-v2/tsconfig.window.json',
];

export default tseslint.config(
  { ignores: ['dist/', 'build/', 'node_modules/', 'playwright-report/', 'test-results/'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      // SUNAPI responses and the player element have no published types.
      '@typescript-eslint/no-explicit-any': 'off',
      // Scripts, tests and the Node.js package are CommonJS.
      '@typescript-eslint/no-require-imports': 'off',
      // socket.ts declares page globals with `var`; `let` would not create them.
      'no-var': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
      // Playwright needs `async ({}, testInfo)`.
      'no-empty-pattern': ['error', { allowObjectPatternsAsParameters: true }],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    // Rules that need type information. A promise nobody awaits or catches
    // hides its error.
    files: ['src/**/*.ts'],
    ignores: ['src/shared-v2/vite.config.ts'], // build config, in no tsconfig
    languageOptions: { parserOptions: { project: TS_PROJECTS, tsconfigRootDir: import.meta.dirname } },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }],
      '@typescript-eslint/await-thenable': 'error',
    },
  },
  {
    files: ['src/common/scripts/legacy-globals-bridge.js', 'tools/static-demo-ws-check/check.js'],
    languageOptions: { globals: { ...globals.browser } },
  },
);
