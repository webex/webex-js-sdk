/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * In-process fixtures for the W02 characterization baseline (identifiers in docs/adr/0003-axios-facade-replaces-request.md).
 *
 * The routes here are deliberately small and deterministic so the Node transport can be pinned at
 * its wire boundary without the shared fixture server or provisioned users.
 */

import {execFileSync} from 'child_process';
import fs from 'fs';
import http from 'http';
import https from 'https';
import type {AddressInfo, Socket} from 'net';
import os from 'os';
import path from 'path';
import type {TLSSocket} from 'tls';
import zlib from 'zlib';

/** A request as the fixture server received it. */
export interface RecordedRequest {
  method?: string;
  url?: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  remotePort?: number;
}

export interface FixtureServer {
  port: number;
  requests: RecordedRequest[];
  origin: string;
  ipOrigin: string;
  close: () => Promise<void>;
}

export interface ProxyStub {
  requests: Array<Omit<RecordedRequest, 'body' | 'remotePort'>>;
  origin: string;
  close: () => Promise<void>;
}

/** A complete 1x1 PNG signature header, enough for `file-type` to detect `image/png`. */
export const PNG_BYTES = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000',
  'hex'
);

export const PROXY_ENV_KEYS = [
  'HTTP_PROXY',
  'http_proxy',
  'HTTPS_PROXY',
  'https_proxy',
  'NO_PROXY',
  'no_proxy',
];

/**
 * Removes proxy variables from the environment and returns a function that restores them.
 * @returns {Function}
 */
export function isolateProxyEnv(): () => void {
  const saved: Record<string, string | undefined> = {};

  PROXY_ENV_KEYS.forEach((key) => {
    saved[key] = process.env[key];
    delete process.env[key];
  });

  return () => {
    PROXY_ENV_KEYS.forEach((key) => {
      if (saved[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = saved[key];
      }
    });
  };
}

/**
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 * @param {Buffer} body
 * @returns {undefined}
 */
function route(req: http.IncomingMessage, res: http.ServerResponse, body: Buffer): undefined {
  const url = new URL(req.url as string, 'http://fixture');
  const send = (status: number, contentType?: string, payload?: string | Buffer): undefined => {
    res.statusCode = status;
    if (contentType) {
      res.setHeader('content-type', contentType);
    }
    res.end(payload);

    return undefined;
  };

  switch (url.pathname) {
    case '/json':
      return send(200, 'application/json', '{"a":1}');
    case '/text':
      return send(200, 'text/plain', 'hello');
    case '/json-as-text':
      return send(200, 'text/plain', '{"a":1}');
    case '/invalid-json':
      return send(200, 'application/json', '{bad');
    case '/empty-204':
      return send(204);
    case '/empty-200':
      return send(200);
    case '/png':
      return send(200, 'image/png', PNG_BYTES);
    case '/status':
      return send(
        Number(url.searchParams.get('code')),
        'application/json',
        url.searchParams.get('body') || '{"message":"status body"}'
      );
    case '/echo':
      return send(
        200,
        'application/json',
        JSON.stringify({
          method: req.method,
          url: req.url,
          headers: req.headers,
          body: body.toString('latin1'),
          clientCertificate: (req.socket as TLSSocket).getPeerCertificate
            ? Boolean((req.socket as TLSSocket).getPeerCertificate().subject)
            : undefined,
        })
      );
    case '/gzip':
      res.setHeader('content-encoding', 'gzip');

      return send(200, 'text/plain', zlib.gzipSync('zipped'));
    case '/chunked':
      res.setHeader('content-type', 'text/plain');
      res.write('ab');
      setTimeout(() => res.end('cd'), 5);

      return undefined;
    case '/redirect':
      res.setHeader('location', url.searchParams.get('to') as string);

      return send(302);
    case '/loop':
      res.setHeader('location', '/loop');

      return send(302);
    case '/set-cookie':
      res.setHeader('set-cookie', `${url.searchParams.get('name')}=1; Path=/`);

      return send(200, 'text/plain', 'ok');
    case '/hang':
      return undefined;
    default:
      return send(404, 'text/plain', 'not found');
  }
}

/**
 * Starts the fixture server on an ephemeral port.
 * @param {Object} [tls] `{key, cert, ca, requestCert}` to serve HTTPS
 * @returns {Promise<{origin: string, ipOrigin: string, port: number, requests: Array, close: Function}>}
 */
export function startFixtureServer(tls?: https.ServerOptions): Promise<FixtureServer> {
  const requests: RecordedRequest[] = [];
  const sockets = new Set<Socket>();
  const handler = (req: http.IncomingMessage, res: http.ServerResponse) => {
    const chunks: Buffer[] = [];

    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);

      // remotePort identifies the client connection, so tests can tell reused connections apart.
      requests.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
        remotePort: req.socket.remotePort,
      });
      route(req, res, body);
    });
  };
  const server = tls
    ? https.createServer({...tls, rejectUnauthorized: false}, handler)
    : http.createServer(handler);

  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.on('secureConnection', (socket: TLSSocket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const {port} = server.address() as AddressInfo;
      const scheme = tls ? 'https' : 'http';

      resolve({
        port,
        requests,
        origin: `${scheme}://localhost:${port}`,
        ipOrigin: `${scheme}://127.0.0.1:${port}`,
        close: () =>
          new Promise<void>((done) => {
            sockets.forEach((socket) => socket.destroy());
            server.close(() => done());
          }),
      });
    });
  });
}

/**
 * Starts a forward proxy stub that answers every request itself and records what it received.
 * @returns {Promise<{origin: string, requests: Array, close: Function}>}
 */
export function startProxyStub(): Promise<ProxyStub> {
  const requests: ProxyStub['requests'] = [];
  const server = http.createServer((req, res) => {
    requests.push({method: req.method, url: req.url, headers: req.headers});
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({proxied: true, url: req.url}));
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        requests,
        origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

/**
 * Creates a throwaway self-signed certificate for localhost with the system `openssl`.
 * @returns {{key: Buffer, cert: Buffer}|null} null when `openssl` is unavailable
 */
export function createSelfSignedCertificate(): {key: Buffer; cert: Buffer} | null {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'http-core-char-'));
  const keyPath = path.join(dir, 'key.pem');
  const certPath = path.join(dir, 'cert.pem');

  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=DNS:localhost,IP:127.0.0.1',
      ],
      {stdio: 'ignore'}
    );

    return {key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath)};
  } catch (error) {
    return null;
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
}
