/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Lifecycle of the shared fixture server (@webex/test-helper-server) for the Jest integration and
 * browser projects. Replaces the legacy runners' unawaited startServer(): start() resolves only once
 * the fixture and CORS ports accept connections, and fails fast if the server exits.
 */

import {ChildProcess, spawn} from 'child_process';
import net from 'net';
import path from 'path';

const STARTUP_TIMEOUT_MS = 30000;

/**
 * @param {number} port
 * @param {ChildProcess} child
 * @returns {Promise<void>}
 */
function waitForPort(port: number, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (child.exitCode !== null) {
        reject(new Error(`fixture server exited with code ${child.exitCode} before port ${port}`));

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
          reject(new Error(`fixture server did not listen on port ${port}`));
        } else {
          setTimeout(attempt, 100);
        }
      });
    };

    attempt();
  });
}

/**
 * Starts the fixture server with the current environment (FIXTURE_PORT, CORS_PORT, SERVER_PORT).
 * @returns {Promise<ChildProcess>}
 */
export async function start(): Promise<ChildProcess> {
  const serverDirectory = path.dirname(require.resolve('@webex/test-helper-server/package.json'));
  const child = spawn(process.execPath, [serverDirectory], {
    env: process.env,
    stdio: ['ignore', 'ignore', 'inherit'],
  });

  await Promise.all(
    [process.env.FIXTURE_PORT, process.env.CORS_PORT].map((port) =>
      waitForPort(parseInt(port as string, 10), child)
    )
  );

  return child;
}

/**
 * Stops a server started by start() and waits for it to exit.
 * @param {ChildProcess} child
 * @returns {Promise<void>}
 */
export async function stop(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null) {
    return;
  }

  await new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
  });
}
