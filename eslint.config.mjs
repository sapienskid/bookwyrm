import obsidianPlugin from 'eslint-plugin-obsidianmd';
import tseslint from 'typescript-eslint';

export default [
  {
    ignores: ['main.js', 'node_modules', '**/*.mjs'],
  },
  ...obsidianPlugin.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        project: './tsconfig.json',
      },
    },
  },
  {
    rules: {
      'obsidianmd/settings-tab/prefer-setting-definitions': 'off',
    },
  },
];
