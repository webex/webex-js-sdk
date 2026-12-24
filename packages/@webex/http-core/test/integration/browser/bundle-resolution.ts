/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Bundle-resolution checks (W04, updated in W06): both browser bundles built by
 * test/jest/browser-bundles.ts must swap in the browser platform module and Axios's browser build,
 * and keep every Node-only module out.
 */

import {describe, expect, it} from '@jest/globals';

import fs from 'fs';

import type {BrowserBundle} from '../../jest/browser-bundles';

const bundles: Record<string, BrowserBundle> = JSON.parse(
  fs.readFileSync(process.env.HTTP_CORE_HARNESS_BUNDLES as string, 'utf8')
);

const SOURCE_DIRECTORY: Record<string, string> = {
  'umd-pipeline': 'src',
  'npm-consumer': 'dist',
};

// The UMD pipeline compiles http-core's ES-module source, so webpack takes Axios's ESM files with
// Axios's own browser mappings; the npm consumer requires http-core's CommonJS dist, so webpack
// takes Axios's prebuilt CommonJS browser build.
const AXIOS_BROWSER_BUILD: Record<string, RegExp> = {
  'umd-pipeline': /\/node_modules\/axios\/lib\/platform\/browser\/index\.js$/,
  'npm-consumer': /\/node_modules\/axios\/dist\/browser\/axios\.cjs$/,
};

/** Packages only the Node platform module (or Axios's Node adapter) loads. */
const NODE_ONLY_PACKAGES = [
  'request',
  'tough-cookie',
  'http-cookie-agent',
  'agent-base',
  'form-data',
  'follow-redirects',
  'proxy-from-env',
  'https-proxy-agent',
];

describe.each(Object.keys(bundles))('the %s bundle', (name) => {
  const {modules} = bundles[name];
  const http = (file: string) => new RegExp(`/@webex/http-core/${SOURCE_DIRECTORY[name]}/${file}$`);
  const has = (pattern: RegExp) => modules.some((module) => pattern.test(module));

  it(`resolves http-core from ${SOURCE_DIRECTORY[name]}`, () => {
    expect(has(http('index\\.(js|ts)'))).toBe(true);
  });

  it('includes the shared transport, the browser platform module, and the Axios browser build', () => {
    expect(has(http('request/transport\\.(js|ts)'))).toBe(true);
    expect(has(http('request/platform\\.browser\\.(js|ts)'))).toBe(true);
    expect(has(AXIOS_BROWSER_BUILD[name])).toBe(true);
  });

  it('excludes the Node platform module and the Axios Node build', () => {
    expect(has(http('request/platform\\.(js|ts)'))).toBe(false);
    expect(
      has(/\/node_modules\/axios\/(dist\/node|lib\/adapters\/http\.js|lib\/platform\/node)/)
    ).toBe(false);
  });

  // X1: the vendored XHR fork was deleted in W07 (ADR-0002); keep it out of every bundle.
  it('no longer includes the vendored XHR fork', () => {
    expect(has(http('lib/xhr\\.js'))).toBe(false);
  });

  it.each(NODE_ONLY_PACKAGES)('excludes the Node-only package %s', (packageName) => {
    expect(has(new RegExp(`/node_modules/${packageName}/`))).toBe(false);
  });
});
