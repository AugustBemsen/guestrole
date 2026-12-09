import base from '@guestrole/config/eslint';

export default [
  ...base,
  {
    rules: {
      // Nest DI and @dataui/crud lean on classes with decorators only.
      '@typescript-eslint/no-extraneous-class': 'off',
    },
  },
];
