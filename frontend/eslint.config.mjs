import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';

export default [
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    // eslint-config-next 16 enables the React Compiler lint rules as errors.
    // Existing code hydrates client state (localStorage, country) inside effects
    // on purpose; surface these as warnings until they are refactored.
    rules: {
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/use-memo': 'warn',
      'react-hooks/exhaustive-deps': 'warn',
      // As in the backend: a leading underscore marks a deliberately unused name (a dropped field, a placeholder parameter).
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
];
