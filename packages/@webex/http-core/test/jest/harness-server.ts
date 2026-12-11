/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * HTTP servers for the Jest `browser` project (W04).
 *
 * The harness origin serves the test page and the bundles, and proxies `/fixtures/*` to the shared
 * fixture server, mirroring the legacy Karma `/fixtures/` proxy that @webex/test-helper-make-local-url
 * targets in browsers. `/harness/echo` reports the request a browser actually sent. A second origin
 * answers without CORS headers so browser CORS failures can be observed.
 */

import fs from 'fs';
import http from 'http';
import type {AddressInfo} from 'net';
import path from 'path';

export interface Harness {
  origin: string;
  noCorsOrigin: string;
  close: () => Promise<unknown>;
}

/**
 * @param {http.Server} server
 * @returns {Promise<number>} the ephemeral port
 */
function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
}

/**
 * @param {http.Server} server
 * @returns {Promise<void>}
 */
function close(server: http.Server): Promise<void> {
  return new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

/**
 * @param {string} bundleName
 * @param {string | null} host
 * @returns {string}
 */
function page(bundleName: string, host: string | null): string {
  // A membrane-hosted page (W07) loads only the sandbox factory; the suite evaluates the http-core
  // bundle inside the sandbox itself.
  const script = host === 'membrane' ? 'membrane-host' : bundleName;

  return `<!DOCTYPE html>
<html>
  <head><meta charset="utf-8"><title>http-core browser harness</title></head>
  <body><script src="/bundles/${script}.js"></script></body>
</html>`;
}

/**
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 * @param {number} fixturePort
 * @returns {undefined}
 */
function proxyToFixtures(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  fixturePort: number
): void {
  const upstream = http.request(
    {
      host: '127.0.0.1',
      port: fixturePort,
      method: req.method,
      path: (req.url as string).replace(/^\/fixtures/, '') || '/',
      headers: {...req.headers, host: `localhost:${fixturePort}`},
    },
    (upstreamResponse) => {
      res.writeHead(upstreamResponse.statusCode as number, upstreamResponse.headers);
      upstreamResponse.pipe(res);
    }
  );

  upstream.on('error', () => {
    res.writeHead(502);
    res.end();
  });
  req.pipe(upstream);
}

/**
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 * @returns {undefined}
 */
function echo(req: http.IncomingMessage, res: http.ServerResponse): void {
  const chunks: Buffer[] = [];

  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => {
    const body = Buffer.concat(chunks);

    res.writeHead(200, {'content-type': 'application/json'});
    res.end(
      JSON.stringify({
        method: req.method,
        url: req.url,
        headers: req.headers,
        bodyLength: body.length,
      })
    );
  });
}

/**
 * @param {Object} options
 * @param {string} options.bundleDirectory
 * @param {number} options.fixturePort
 * @returns {Promise<{origin: string, noCorsOrigin: string, close: Function}>}
 */
export async function startHarness({
  bundleDirectory,
  fixturePort,
}: {
  bundleDirectory: string;
  fixturePort: number;
}): Promise<Harness> {
  const harness = http.createServer((req, res) => {
    const url = new URL(req.url as string, 'http://harness');

    if (url.pathname === '/') {
      res.writeHead(200, {'content-type': 'text/html'});
      res.end(page(url.searchParams.get('bundle') || 'umd-pipeline', url.searchParams.get('host')));
    } else if (url.pathname.startsWith('/bundles/')) {
      const file = path.join(bundleDirectory, path.basename(url.pathname));

      if (!fs.existsSync(file)) {
        res.writeHead(404);
        res.end();

        return;
      }
      res.writeHead(200, {'content-type': 'text/javascript'});
      fs.createReadStream(file).pipe(res);
    } else if (url.pathname.startsWith('/fixtures/') || url.pathname === '/fixtures') {
      proxyToFixtures(req, res, fixturePort);
    } else if (url.pathname === '/harness/echo') {
      echo(req, res);
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  const noCors = http.createServer((req, res) => {
    res.writeHead(200, {'content-type': 'application/json'});
    res.end('{"cors":false}');
  });

  const [harnessPort, noCorsPort] = await Promise.all([listen(harness), listen(noCors)]);

  return {
    origin: `http://localhost:${harnessPort}`,
    noCorsOrigin: `http://localhost:${noCorsPort}`,
    close: () => Promise.all([close(harness), close(noCors)]),
  };
}
