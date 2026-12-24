/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Browser selection and sessions for the Jest `browser` project (W04).
 *
 * HTTP_CORE_TEST_BROWSERS picks the browsers, comma-separated, from:
 * - `chrome`, `msedge`: installed branded browsers through Playwright channels (no download)
 * - `firefox`, `webkit`: Playwright's own builds (`playwright-core install firefox webkit`)
 * - `safari`: branded Safari through safaridriver (macOS only; see safari-webdriver.ts)
 *
 * The default is `chrome`, which the CI test-browser job's runner provides without extra setup.
 * HTTP_CORE_TEST_BUNDLES picks `umd-pipeline`, `npm-consumer`, or both (default: both).
 */

import {BrowserType, chromium, firefox, LaunchOptions, webkit} from 'playwright-core';

import harnessPage from '../page/harness.page';
import openSafariSession from './safari-webdriver';

/**
 * A function from ../page/ that a session runs inside the browser: self-contained, with at most one
 * JSON-serializable argument and a JSON-serializable result (see harness.page.ts).
 */
export type PageFunction<A, R> = (arg: A) => R | Promise<R>;

/** One open browser on the harness page; Playwright and Safari sessions share this shape. */
export interface BrowserSession {
  name: string;
  version: string;
  evaluate<R, A = undefined>(fn: PageFunction<A, R>, arg?: A): Promise<R>;
  close(): Promise<void>;
}

const PLAYWRIGHT_BROWSERS: Record<string, {engine: BrowserType; launch: LaunchOptions}> = {
  chrome: {engine: chromium, launch: {channel: 'chrome'}},
  msedge: {engine: chromium, launch: {channel: 'msedge'}},
  firefox: {engine: firefox, launch: {}},
  webkit: {engine: webkit, launch: {}},
};

export const BUNDLES = ['umd-pipeline', 'npm-consumer'];

/**
 * @param {string} variable
 * @param {Array<string>} allowed
 * @param {Array<string>} fallback
 * @returns {Array<string>}
 */
const listFromEnv = (variable: string, allowed: string[], fallback: string[]): string[] => {
  const raw = process.env[variable];
  const values = raw
    ? raw
        .split(',')
        .map((value: string) => value.trim())
        .filter(Boolean)
    : fallback;
  const unknown = values.filter((value) => !allowed.includes(value));

  if (unknown.length) {
    throw new Error(`${variable} has unknown values: ${unknown.join(', ')}`);
  }

  return values;
};

export const selectedBrowsers = () =>
  listFromEnv(
    'HTTP_CORE_TEST_BROWSERS',
    [...Object.keys(PLAYWRIGHT_BROWSERS), 'safari'],
    ['chrome']
  );

export const selectedBundles = () => listFromEnv('HTTP_CORE_TEST_BUNDLES', BUNDLES, BUNDLES);

/**
 * Every browser × bundle pair, for `describe.each`.
 * @returns {Array<[string, string]>}
 */
export const targets = (): Array<[string, string]> =>
  selectedBrowsers().flatMap((browser) =>
    selectedBundles().map((bundle): [string, string] => [browser, bundle])
  );

export const harnessOrigin = () => process.env.HTTP_CORE_HARNESS_ORIGIN;

/**
 * Opens a fresh browser (and cookie store) on the harness page for one bundle.
 * @param {string} browserName
 * @param {string} bundle
 * @param {Object} [options]
 * @param {string} [options.host] `page` loads the bundle into the page; `membrane` loads only the
 *   near-membrane sandbox factory, and the suite evaluates the bundle inside a sandbox (W07)
 * @returns {Promise<{name: string, version: string, evaluate: Function, close: Function}>}
 */
export async function openSession(
  browserName: string,
  bundle: string,
  {host = 'page'}: {host?: 'page' | 'membrane'} = {}
): Promise<BrowserSession> {
  const url = `${harnessOrigin()}/?bundle=${bundle}&host=${host}`;
  const ready = host === 'membrane' ? harnessPage.waitForMembraneHost : harnessPage.waitForHttpCore;

  if (browserName === 'safari') {
    return openSafariSession(url, ready);
  }

  const {engine, launch} = PLAYWRIGHT_BROWSERS[browserName];
  const browser = await engine.launch({headless: true, ...launch});

  try {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto(url);
    await page.evaluate(ready);

    return {
      name: browserName,
      version: browser.version(),
      // Playwright types the argument through its handle-unboxing types; page functions take plain
      // JSON, so the call is typed by PageFunction instead.
      evaluate: <R, A>(fn: PageFunction<A, R>, arg?: A) =>
        page.evaluate(fn as (value: unknown) => unknown, arg) as Promise<R>,
      close: () => browser.close(),
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}
