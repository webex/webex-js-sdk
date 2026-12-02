/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Node half of the transport: cookie jars, agents, TLS, proxies, Buffers, and the SDK
 * `ProgressEvent`. The package `browser` field replaces this module with `platform.browser.ts`.
 */

import https from 'https';

import axios, {AxiosProgressEvent, AxiosRequestConfig} from 'axios';
import {HttpCookieAgent, HttpsCookieAgent} from 'http-cookie-agent/http';
import {isFunction, isObject, isString} from 'lodash';
import {CookieJar} from 'tough-cookie';
import {isBuffer} from '@webex/common';

import detect from '../lib/detect';
import ProgressEvent from '../progress-event';
import type {FormDataValue, HttpRequestOptions, TlsMaterial} from '../types';
import {findHeader} from './headers';
import type {Platform} from './platform-types';

/** Cookies of every `jar: true` / `withCredentials: true` request in this process, as with `request`. */
const sharedJar = new CookieJar();

/** Cookie agents per jar, so requests sharing a jar also share connections. */
const cookieAgents = new WeakMap<CookieJar, Pick<AxiosRequestConfig, 'httpAgent' | 'httpsAgent'>>();

/**
 * Connection settings of Node's global agent, which `request` used for jar requests: idle
 * connections stay open for reuse and close after 5 s. Without them every jar request would open a
 * new connection (W11 R6).
 */
const KEEP_ALIVE = {keepAlive: true, scheduling: 'lifo', timeout: 5000} as const;

type Jar = CookieJar;

/** Matches request URIs that Axios sends through a CONNECT tunnel when proxied. */
const HTTPS_URL = /^https:/i;

/** Port of a proxy URL without one, by protocol. */
const DEFAULT_PROXY_PORTS: Record<string, number> = {http: 80, https: 443};

/**
 * Guard for a tough-cookie jar, including one from another copy of tough-cookie 4 or 5. These are
 * the methods `http-cookie-agent` calls.
 * @param {any} value
 * @returns {boolean}
 */
function isCookieJar(value: unknown): value is Jar {
  const candidate = value as Partial<Jar> | undefined;

  return (
    isObject(candidate) &&
    isFunction(candidate.getCookiesSync) &&
    isFunction(candidate.setCookieSync)
  );
}

/**
 * @param {HttpRequestOptions} options
 * @returns {CookieJar|undefined} the jar this request reads and writes
 */
function jarFor(options: HttpRequestOptions): Jar | undefined {
  if (options.jar === true) {
    return sharedJar;
  }

  return isCookieJar(options.jar) ? options.jar : undefined;
}

/**
 * @param {HttpRequestOptions} options
 * @returns {Object} TLS options for an https agent
 */
function tlsOptions(options: HttpRequestOptions): https.AgentOptions {
  const tls: https.AgentOptions = {};
  const material: Array<'ca' | 'cert' | 'key'> = ['ca', 'cert', 'key'];

  material.forEach((name) => {
    const value: TlsMaterial | undefined = options[name];

    if (value) {
      // Node's typings say Buffer; its TLS layer takes any ArrayBufferView, which TlsMaterial is.
      tls[name] = value as string | Buffer | Array<string | Buffer>;
    }
  });

  if (options.rejectUnauthorized === false || options.strictSSL === false) {
    tls.rejectUnauthorized = false;
  }

  return tls;
}

/**
 * @param {HttpRequestOptions} options
 * @returns {Object} Axios agent settings
 */
function agentsFor(options: HttpRequestOptions): Partial<AxiosRequestConfig> {
  if (options.agent) {
    return {httpAgent: options.agent, httpsAgent: options.agent};
  }

  const tls = tlsOptions(options);
  const hasTls = Object.keys(tls).length > 0;
  const jar = jarFor(options);

  if (jar && hasTls) {
    return {
      httpAgent: new HttpCookieAgent({cookies: {jar}}),
      httpsAgent: new HttpsCookieAgent({cookies: {jar}, ...tls}),
    };
  }

  if (jar) {
    let agents = cookieAgents.get(jar);

    if (!agents) {
      agents = {
        httpAgent: new HttpCookieAgent({cookies: {jar}, ...KEEP_ALIVE}),
        httpsAgent: new HttpsCookieAgent({cookies: {jar}, ...KEEP_ALIVE}),
      };
      cookieAgents.set(jar, agents);
    }

    return agents;
  }

  return hasTls ? {httpsAgent: new https.Agent(tls)} : {};
}

/**
 * @param {string|false|undefined} proxy
 * @returns {Object|false|undefined} Axios proxy settings; `undefined` lets Axios read
 * HTTP_PROXY, HTTPS_PROXY, and NO_PROXY
 */
function proxyFor(proxy: HttpRequestOptions['proxy']): AxiosRequestConfig['proxy'] {
  if (proxy === false) {
    return false;
  }

  if (!proxy) {
    return undefined;
  }

  const url = new URL(proxy);
  const protocol = url.protocol.replace(':', '');

  return {
    protocol,
    host: url.hostname,
    port: url.port ? Number(url.port) : DEFAULT_PROXY_PORTS[protocol] ?? DEFAULT_PROXY_PORTS.http,
    ...(url.username
      ? {
          auth: {
            username: decodeURIComponent(url.username),
            password: decodeURIComponent(url.password),
          },
        }
      : {}),
  };
}

/**
 * Appends one multipart part, honoring `{value, options}` file metadata.
 * @param {FormData} form a `form-data` instance created by Axios
 * @param {string} key
 * @param {any} value
 * @returns {void}
 */
function appendPart(
  form: {append(key: string, value: unknown, options?: unknown): void},
  key: string,
  value: FormDataValue
): void {
  const file = value as {value?: unknown; options?: unknown};

  if (file && file.value !== undefined && file.options) {
    form.append(key, file.value, file.options);
  } else {
    form.append(key, value);
  }
}

const platform: Platform = {
  label: 'HTTP',
  timeoutCode: 'ESOCKETTIMEDOUT',

  prepare(options) {
    if (options.responseType === 'buffer' || options.responseType === 'blob') {
      // Kept from the `request` transport, which read it; nothing reads it now.
      options.encoding = null;
    }

    if (options.withCredentials) {
      options.jar = true;
    }

    if (options.jar && options.jar !== true && !isCookieJar(options.jar)) {
      throw new TypeError(
        '`jar` must be `true` or a tough-cookie CookieJar; `request.jar()` objects are no longer supported'
      );
    }

    // Axios applies its own agent in both cases below, so the cookie agent would be dropped and
    // the jar silently ignored. Proxies taken from HTTP(S)_PROXY cannot be detected here and are
    // a documented limitation.
    if (options.jar && options.agent) {
      throw new TypeError('`jar` cannot be combined with a custom `agent`');
    }

    if (options.jar && options.proxy && HTTPS_URL.test(options.uri || '')) {
      throw new TypeError('`jar` cannot be combined with `proxy` for an https URL');
    }
  },

  encodeBasicAuth(user, pass) {
    if (!isString(user) || (pass !== undefined && !isString(pass))) {
      throw new Error('auth() received invalid user or password');
    }

    return Buffer.from(`${user}:${pass || ''}`).toString('base64');
  },

  isBinaryBody(body) {
    return isBuffer(body);
  },

  toRequestData(body) {
    if (body instanceof ArrayBuffer) {
      return Buffer.from(body);
    }

    if (ArrayBuffer.isView(body) && !isBuffer(body)) {
      return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
    }

    return body;
  },

  buildFormData(fields) {
    // Axios builds a `form-data` instance from its own dependency; http-core does not import it.
    return axios.toFormData(fields, undefined, {
      visitor(this: {append(key: string, value: unknown, options?: unknown): void}, value, key) {
        const values = (Array.isArray(value) ? value : [value]) as FormDataValue[];

        values.forEach((item) => appendPart(this, String(key), item));

        return false;
      },
    });
  },

  defaultHeaders(options, headers) {
    const defaults: Record<string, unknown> = {};

    if (!findHeader(headers, 'user-agent')) {
      defaults['user-agent'] = false;
    }

    if (!findHeader(headers, 'accept-encoding')) {
      defaults['accept-encoding'] = options.gzip ? 'gzip, deflate' : false;
    }

    return defaults;
  },

  responseType() {
    return 'arraybuffer';
  },

  connection(options) {
    return {
      decompress: Boolean(options.gzip),
      proxy: proxyFor(options.proxy),
      ...agentsFor(options),
    };
  },

  tracksUploadProgress() {
    return true;
  },

  progress(event: AxiosProgressEvent) {
    return new ProgressEvent(event.loaded, event.total ?? NaN);
  },

  statusCode(status) {
    return status;
  },

  async decodeBody(data, options, decodeText) {
    const raw = isBuffer(data) ? (data as Buffer) : Buffer.from(data as ArrayBuffer);

    if (options.responseType === 'buffer' || options.responseType === 'blob') {
      const body = raw as Buffer & {type?: string};

      if (!body.type) {
        body.type = await detect(body);
      }

      return body;
    }

    return decodeText(raw.toString('utf8'), options);
  },

  responseExtras() {
    return {};
  },
};

export default platform;
