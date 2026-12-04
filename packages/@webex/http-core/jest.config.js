/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Package-local Jest configuration (W03; identifiers in docs/adr/0003-axios-facade-replaces-request.md).
 *
 * http-core pins Jest 30 in its own devDependencies so `yarn workspace @webex/http-core test:*`
 * never resolves the workspace root's Jest 29. Select a tier with `--selectProjects unit`,
 * `--selectProjects integration`, or `--selectProjects browser`.
 */

// Functions in test/integration/browser/page/ run inside the browser from `fn.toString()`, so Babel
// may only remove their types and module syntax: no down-levelling, no helpers, and no coverage
// counters (`coveragePathIgnorePatterns` below). The more specific pattern must come first.
const PAGE_FUNCTIONS = '<rootDir>/test/integration/browser/page/';
const stripTypesOnly = [
  'babel-jest',
  {
    babelrc: false,
    configFile: false,
    presets: ['@babel/preset-typescript'],
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  },
];

const shared = {
  testEnvironment: 'node',
  transform: {
    '/test/integration/browser/page/.+\\.ts$': stripTypesOnly,
    '\\.[jt]sx?$': ['babel-jest', {rootMode: 'upward'}],
  },
  clearMocks: true,
  restoreMocks: true,
  testPathIgnorePatterns: [
    '/node_modules/',
    '/dist/',
    '<rootDir>/test/.*/lib/',
    '<rootDir>/test/.*/page/',
    '<rootDir>/test/.*/fixtures/',
  ],
};

module.exports = {
  projects: [
    {
      ...shared,
      displayName: 'unit',
      testMatch: ['<rootDir>/test/unit/spec/**/*.[jt]s'],
    },
    {
      ...shared,
      displayName: 'integration',
      testMatch: ['<rootDir>/test/integration/node/**/*.[jt]s'],
      setupFiles: ['<rootDir>/test/jest/load-env.ts'],
      globalSetup: '<rootDir>/test/jest/global-setup.ts',
      globalTeardown: '<rootDir>/test/jest/global-teardown.ts',
      testTimeout: 30000,
    },
    {
      ...shared,
      displayName: 'browser',
      testMatch: ['<rootDir>/test/integration/browser/**/*.[jt]s'],
      coveragePathIgnorePatterns: ['/node_modules/', PAGE_FUNCTIONS],
      setupFiles: ['<rootDir>/test/jest/load-env.ts'],
      globalSetup: '<rootDir>/test/jest/browser-global-setup.ts',
      globalTeardown: '<rootDir>/test/jest/browser-global-teardown.ts',
      testTimeout: 60000,
    },
  ],
};
