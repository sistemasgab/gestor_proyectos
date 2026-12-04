import hooks from 'eslint-plugin-react-hooks';
import base from './eslint.js';

export default [
  ...base,
  {
    ...hooks.configs.flat.recommended,
    files: ['**/*.{js,jsx,ts,tsx}'],
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
  },
];
