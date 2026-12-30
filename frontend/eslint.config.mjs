import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
import prettier from 'eslint-config-prettier';

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      // Tokens are never stored in browser storage (docs/SECURITY.md §2).
      'no-restricted-globals': [
        'error',
        {
          name: 'localStorage',
          message: 'Use the wrapped storage helper; never store auth data in the browser.',
        },
        {
          name: 'sessionStorage',
          message: 'Use the wrapped storage helper; never store auth data in the browser.',
        },
      ],
    },
  },
  prettier,
  globalIgnores(['.next/**', '.next-e2e/**', 'out/**', 'build/**', 'next-env.d.ts']),
]);
