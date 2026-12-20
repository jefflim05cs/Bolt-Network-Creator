// ESLint configuration.
//
// Besides the usual TypeScript checks, this file enforces the layer rules
// described in docs/architecture.md:
//
//   ui/   -> may import app/ (and core/ for types only)
//   app/  -> may import core/, never ui/ or React
//   core/ -> may import nothing from app/ or ui/, no React, no browser APIs
//
// Breaking a rule fails `npm run lint`.

import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

const REACT = ['react', 'react/*', 'react-dom', 'react-dom/*'];
const UI = ['**/ui', '**/ui/**'];
const APP = ['**/app', '**/app/**'];
const CORE = ['**/core', '**/core/**'];

// Browser globals that must not appear in core/ (it has to run in plain Node).
const BROWSER_GLOBALS = [
  'window',
  'document',
  'navigator',
  'localStorage',
  'sessionStorage',
  'location',
  'history',
  'alert',
  'confirm',
  'prompt',
  'fetch',
  'HTMLElement',
  'Blob',
  'URL',
].map((name) => ({
  name,
  message: 'core/ must not use browser APIs. Do this in app/ or ui/ instead.',
}));

export default tseslint.config(
  { ignores: ['dist/', 'node_modules/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,

  // Default for everything.
  {
    languageOptions: { globals: { ...globals.es2022 } },
  },

  // core/: pure TypeScript.
  {
    files: ['src/core/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: [...UI, ...APP], message: 'core/ must not depend on app/ or ui/.' },
            { group: REACT, message: 'core/ must not depend on React.' },
          ],
        },
      ],
      'no-restricted-globals': ['error', ...BROWSER_GLOBALS],
    },
  },

  // app/: state and commands, no views.
  {
    files: ['src/app/**/*.ts'],
    languageOptions: { globals: { ...globals.browser } },
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: UI, message: 'app/ must not depend on ui/.' },
            { group: REACT, message: 'app/ must not depend on React.' },
          ],
        },
      ],
    },
  },

  // ui/: views only. Real logic comes through app/; core/ is allowed for types.
  {
    files: ['src/ui/**/*.{ts,tsx}', 'src/main.tsx'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: CORE,
              allowTypeImports: true,
              message: 'ui/ must go through app/. Only type imports from core/ are allowed.',
            },
          ],
        },
      ],
    },
  },

  // Tests and config files run in Node.
  {
    files: ['tests/**/*.{ts,tsx}', '*.config.{js,ts}'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
);
