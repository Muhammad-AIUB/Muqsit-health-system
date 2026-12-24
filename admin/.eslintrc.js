// The same rules in client/ and admin/: change both files together.
module.exports = {
  root: true,
  extends: ['next/core-web-vitals', 'plugin:@typescript-eslint/recommended'],
  ignorePatterns: ['.next*/', 'out/', 'coverage/', 'public/', 'next-env.d.ts', '.eslintrc.js'],
  reportUnusedDisableDirectives: true,
  rules: {
    // A name that starts with `_` is unused ON PURPOSE in two places only: a
    // parameter that has to be there (`(_id, body) => …`), and a field named to
    // leave it OUT (`const { removedAt: _a, ...rest } = s`). A plain `const _x`
    // nobody reads is still an error: `_` is not a way to keep dead code.
    '@typescript-eslint/no-unused-vars': [
      'error',
      { argsIgnorePattern: '^_', ignoreRestSiblings: true },
    ],
    // It asks for `next/image`, which these apps must not use: the optimizer is
    // off for security (next.config.mjs, imageOptimizerOff.test.ts).
    '@next/next/no-img-element': 'off',
  },
  overrides: [
    {
      // A test's throwaway wrapper needs no name for React DevTools.
      files: ['**/*.test.ts', '**/*.test.tsx'],
      rules: { 'react/display-name': 'off' },
    },
  ],
};
