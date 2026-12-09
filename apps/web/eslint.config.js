import base from '@guestrole/config/eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  ...base,
  reactHooks.configs.flat['recommended-latest'] ?? reactHooks.configs.flat.recommended,
];
