/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Minimal W3C WebDriver client for branded Safari through the system `safaridriver` (W04, D02).
 *
 * Playwright's WebKit is not evidence for branded Safari, so the Jest browser suite drives real
 * Safari through this client instead of adding a second test runner. Prerequisites, done once by a
 * person on the machine: `safaridriver --enable` (admin password) and Safari > Settings > Developer >
 * "Allow remote automation". Safari runs one automation session at a time.
 */

import {ChildProcess, spawn} from 'child_process';
import net, {AddressInfo} from 'net';

import harnessPage from '../page/harness.page';
import type {BrowserSession, PageFunction} from './browsers';

const START_TIMEOUT_MS = 15000;
const SCRIPT_TIMEOUT_MS = 60000;

/**
 * Wraps a page function so the async WebDriver script can call it and report errors as data.
 * The function source travels as a string and is revived with indirect eval inside the page.
 */
const ASYNC_RUNNER = `
  var source = arguments[0];
  var arg = arguments[1];
  var done = arguments[arguments.length - 1];
  Promise.resolve()
    .then(function () { return (0, eval)('(' + source + ')')(arg); })
    .then(
      function (value) { done({ok: true, value: value === undefined ? null : value}); },
      function (error) { done({ok: false, error: String((error && error.stack) || error)}); }
    );
`;

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = net.createServer();

    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const {port} = server.address() as AddressInfo;

      server.close(() => resolve(port));
    });
  });

/**
 * @param {number} port
 * @param {ChildProcess} child
 * @returns {Promise<void>}
 */
const waitForDriver = (port: number, child: ChildProcess) =>
  new Promise<void>((resolve, reject) => {
    const deadline = Date.now() + START_TIMEOUT_MS;
    const attempt = () => {
      if (child.exitCode !== null) {
        reject(new Error(`safaridriver exited with code ${child.exitCode}`));

        return;
      }
      const socket = net.connect(port, '127.0.0.1');

      socket.once('connect', () => {
        socket.end();
        resolve();
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() > deadline) {
          reject(new Error('safaridriver did not start'));
        } else {
          setTimeout(attempt, 100);
        }
      });
    };

    attempt();
  });

/**
 * @param {string} base
 * @param {string} method
 * @param {string} route
 * @param {Object} [body]
 * @returns {Promise<any>} the WebDriver `value`
 */
async function command(base: string, method: string, route: string, body?: unknown): Promise<any> {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: {'content-type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json();

  if (!response.ok) {
    const {error, message} = payload.value || {};

    throw new Error(`safaridriver ${method} ${route} failed: ${error}: ${message}`);
  }

  return payload.value;
}

/**
 * Opens real Safari on `url` and returns a session with the same interface as the Playwright one.
 * @param {string} url
 * @param {Function} [ready] page function that resolves once the page is ready
 * @returns {Promise<{name: string, version: string, evaluate: Function, close: Function}>}
 */
export default async function openSafariSession(
  url: string,
  ready: PageFunction<undefined, boolean> = harnessPage.waitForHttpCore
): Promise<BrowserSession> {
  const port = await freePort();
  const driver = spawn('safaridriver', ['--port', String(port)], {stdio: 'ignore'});
  const base = `http://127.0.0.1:${port}`;
  let sessionId: string | undefined;

  const stopDriver = () =>
    new Promise<void>((resolve) => {
      if (driver.exitCode !== null) {
        resolve();

        return;
      }
      driver.once('exit', () => resolve());
      driver.kill('SIGTERM');
    });

  try {
    await waitForDriver(port, driver);
    const session = await command(base, 'POST', '/session', {
      capabilities: {alwaysMatch: {browserName: 'safari'}},
    });

    ({sessionId} = session);
    await command(base, 'POST', `/session/${sessionId}/timeouts`, {script: SCRIPT_TIMEOUT_MS});
    await command(base, 'POST', `/session/${sessionId}/url`, {url});

    const evaluate = async <R, A>(fn: PageFunction<A, R>, arg?: A): Promise<R> => {
      const result = await command(base, 'POST', `/session/${sessionId}/execute/async`, {
        script: ASYNC_RUNNER,
        args: [fn.toString(), arg === undefined ? null : arg],
      });

      if (!result.ok) {
        throw new Error(result.error);
      }

      return result.value;
    };

    await evaluate(ready);

    return {
      name: 'safari',
      version: session.capabilities.browserVersion,
      evaluate,
      close: async () => {
        await command(base, 'DELETE', `/session/${sessionId}`).catch(() => {});
        await stopDriver();
      },
    };
  } catch (error) {
    if (sessionId) {
      await command(base, 'DELETE', `/session/${sessionId}`).catch(() => {});
    }
    await stopDriver();
    throw new Error(
      `${(error as Error).message.replace(/\.+$/, '')}. Real Safari needs a one-time ` +
        '`safaridriver --enable` and Safari > Settings > Developer > "Allow remote automation".'
    );
  }
}
