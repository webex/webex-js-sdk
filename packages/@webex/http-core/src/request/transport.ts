/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import axios, {AxiosError, AxiosRequestConfig, AxiosResponse} from 'axios';
import {isFunction} from 'lodash';

import detect from '../lib/detect';
import type {
  BasicAuth,
  HttpHeaders,
  HttpLogger,
  HttpRequestOptions,
  HttpResponse,
  HttpResponseHeaders,
} from '../types';
import {findHeader} from './headers';
import stringifyQuery from './query-string';
import platform from './platform';

/** Status code of a request that got no HTTP response. */
const NO_RESPONSE = 0;

/** Redirects followed for GET and HEAD unless `maxRedirects` says otherwise (`request` default). */
const DEFAULT_MAX_REDIRECTS = 10;

/** Content type used when MIME detection of a binary body fails (D09). */
const FALLBACK_CONTENT_TYPE = 'application/octet-stream';

/** `qs` and `form` use the `qs` library's indexed-bracket format on both platforms (MOD-027). */
const PARAMS_SERIALIZER = {serialize: (params: Record<string, unknown>) => stringifyQuery(params)};

/**
 * The private Axios instance. It never rejects on an HTTP status, decodes nothing itself, and
 * adds none of Axios's default request headers; the façade decides every header and decodes every
 * body. No interceptors or global defaults are registered, and the adapter is left to Axios (D05).
 */
const client = axios.create({
  validateStatus: () => true,
  transformRequest: [(data) => data],
  transformResponse: [(data) => data],
  transitional: {clarifyTimeoutError: true},
  withXSRFToken: false,
});

Reflect.deleteProperty(client.defaults.headers.common, 'Accept');

/**
 * Writes to an optional logger level, skipping levels the caller's logger lacks.
 * @param {HttpLogger} logger
 * @param {string} level
 * @param {...any} args
 * @returns {void}
 */
function log(logger: HttpLogger | undefined, level: keyof HttpLogger, ...args: unknown[]): void {
  const write = logger && logger[level];

  if (isFunction(write)) {
    write.apply(logger, args);
  }
}

/**
 * @param {HttpRequestOptions} options
 * @returns {string} the method as callers see it in log lines
 */
function logMethod(options: HttpRequestOptions): string {
  return options.method ? options.method : 'request';
}

/**
 * @param {BasicAuth} auth
 * @returns {string} the `Authorization` header value
 */
function basicAuthorization(auth: BasicAuth): string {
  const user = auth.user || auth.username;
  const pass = auth.pass || auth.password;

  return `Basic ${platform.encodeBasicAuth(user, pass)}`;
}

/**
 * Detects a binary body's MIME type before dispatch. A failure falls back to
 * application/octet-stream instead of surfacing as an unhandled rejection (D09).
 *
 * @param {any} body
 * @returns {Promise<string>} an empty string when the body carries no type (untyped Blob)
 */
async function detectContentType(body: unknown): Promise<string> {
  try {
    return await detect(body as Blob | ArrayBuffer | Uint8Array);
  } catch (error) {
    return FALLBACK_CONTENT_TYPE;
  }
}

/**
 * @param {number} timeout
 * @returns {string} the message Axios uses for this request's timeout, so it can be recognized
 */
function timeoutMessage(timeout: number): string {
  return timeout ? `timeout of ${timeout}ms exceeded` : 'timeout exceeded';
}

/**
 * Forwards Axios progress to the SDK emitters as the platform's payload (P1, P2).
 * @param {HttpRequestOptions} options
 * @returns {Object}
 */
function progressHandlers(options: HttpRequestOptions): Partial<AxiosRequestConfig> {
  const handlers: Partial<AxiosRequestConfig> = {
    onDownloadProgress: (event) => options.download?.emit('progress', platform.progress(event)),
  };

  if (platform.tracksUploadProgress(options)) {
    handlers.onUploadProgress = (event) =>
      options.upload?.emit('progress', platform.progress(event));
  }

  return handlers;
}

/**
 * Builds the request headers and body from the SDK options without mutating `options.headers`,
 * except to record a detected binary content type (CB-01, D09).
 *
 * @param {HttpRequestOptions} options
 * @returns {Promise<{headers: Object, data: any}>}
 */
async function translateBody(
  options: HttpRequestOptions
): Promise<{headers: Record<string, unknown>; data: unknown}> {
  const headers: Record<string, unknown> = {...options.headers};
  const has = (name: string) => findHeader(headers, name) !== undefined;
  let data: unknown;
  let contentType: string | undefined;

  if (options.json && !has('accept')) {
    headers.accept = 'application/json';
  }

  if (options.form) {
    data = stringifyQuery(options.form);
    contentType = 'application/x-www-form-urlencoded';
  } else if (options.formData) {
    // The platform's FormData sets its own multipart content type and boundary.
    return {headers, data: platform.buildFormData(options.formData)};
  } else if (options.json && options.json !== true) {
    data = JSON.stringify(options.json);
    contentType = 'application/json';
  } else if (options.body !== undefined && platform.isBinaryBody(options.body)) {
    data = platform.toRequestData(options.body);

    if (!has('content-type')) {
      contentType = await detectContentType(options.body);

      if (contentType) {
        options.headers = options.headers || {};
        options.headers['content-type'] = contentType;
      }
    }
  } else if (options.json && options.body !== undefined) {
    data = JSON.stringify(options.body);
    contentType = 'application/json';
  } else {
    data = platform.toRequestData(options.body);
  }

  if (!has('content-type')) {
    // `false` stops Axios from adding its own content type to POST, PUT, and PATCH requests.
    headers['content-type'] = contentType || false;
  }

  return {headers, data};
}

/**
 * @param {HttpRequestOptions} options
 * @param {Object} headers mutated: the auth option replaces any caller Authorization header (CB-06)
 * @returns {void}
 */
function applyAuth(options: HttpRequestOptions, headers: Record<string, unknown>): void {
  const {auth} = options;

  if (!auth) {
    return;
  }

  Object.keys(headers)
    .filter((key) => key.toLowerCase() === 'authorization')
    .forEach((key) => Reflect.deleteProperty(headers, key));

  headers.authorization =
    'bearer' in auth && auth.bearer
      ? `Bearer ${auth.bearer}`
      : basicAuthorization(auth as BasicAuth);
}

/**
 * @param {HttpRequestOptions} options
 * @returns {number} redirects to follow; other methods than GET and HEAD never follow
 */
function maxRedirects(options: HttpRequestOptions): number {
  const method = (options.method || 'GET').toUpperCase();

  if (options.followRedirect === false || (method !== 'GET' && method !== 'HEAD')) {
    return 0;
  }

  return options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
}

/**
 * @param {HttpRequestOptions} options
 * @returns {Promise<AxiosRequestConfig>}
 */
async function toAxiosConfig(options: HttpRequestOptions): Promise<AxiosRequestConfig> {
  const {headers, data} = await translateBody(options);

  applyAuth(options, headers);

  const timeout = options.timeout || 0;

  return {
    url: options.uri,
    method: options.method || 'GET',
    headers: {...headers, ...platform.defaultHeaders(options, headers)},
    data,
    params: options.qs,
    paramsSerializer: PARAMS_SERIALIZER,
    responseType: platform.responseType(options),
    maxRedirects: maxRedirects(options),
    timeout,
    timeoutErrorMessage: timeoutMessage(timeout),
    ...platform.connection(options),
    ...progressHandlers(options),
  } as AxiosRequestConfig;
}

/**
 * Decodes a text response the way `request` did with and without `json` (P5, P6).
 * @param {string} text
 * @param {HttpRequestOptions} options
 * @returns {any}
 */
export function decodeText(text: string, options: HttpRequestOptions): unknown {
  if (!options.json) {
    return text;
  }

  if (text === '') {
    return undefined;
  }

  try {
    return JSON.parse(text);
  } catch (error) {
    return text;
  }
}

/**
 * @param {AxiosResponse} res
 * @param {HttpRequestOptions} options
 * @param {string} url
 * @returns {Promise<HttpResponse>}
 */
async function toResponse(
  res: AxiosResponse,
  options: HttpRequestOptions,
  url: string
): Promise<HttpResponse> {
  const headers: HttpResponseHeaders = {
    ...(res.headers as {toJSON(): HttpResponseHeaders}).toJSON(),
  };

  return {
    statusCode: platform.statusCode(res.status),
    statusMessage: res.statusText,
    headers,
    body: await platform.decodeBody(res.data, options, decodeText),
    options,
    url,
    method: options.method || 'GET',
    ...platform.responseExtras(res),
  };
}

/**
 * Turns anything thrown while sending into the plain `Error` a `statusCode: 0` response carries.
 * An `AxiosError` never leaves the façade: its enumerable `config` holds the request headers.
 *
 * @param {any} error
 * @param {number} timeout
 * @param {string} url
 * @returns {Error}
 */
function toNetworkError(error: unknown, timeout: number, url: string): unknown {
  if (!axios.isAxiosError(error)) {
    return error;
  }

  const axiosError = error as AxiosError;
  let {message} = axiosError;
  let {code} = axiosError;

  if (code === AxiosError.ETIMEDOUT && message === timeoutMessage(timeout)) {
    // P11: the codes `request` (Node) and the XHR fork (browser) reported.
    code = platform.timeoutCode;
  } else if (code === 'ERR_FR_TOO_MANY_REDIRECTS') {
    message = `Exceeded maxRedirects. Probably stuck in a redirect loop ${url}`;
  }

  const plain = new Error(message) as Error & {code?: string};

  plain.code = code;

  return plain;
}

/**
 * Sends one request through Axios and resolves with the SDK response shape for every outcome
 * that reached the network layer. Option errors (an unsupported `jar`) reject instead.
 *
 * @param {HttpRequestOptions} options
 * @param {any} [interceptorResult] what the request interceptors resolved with; not used
 * @returns {Promise<HttpResponse>}
 */
export default async function transport(
  options: HttpRequestOptions,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interceptorResult?: unknown
): Promise<HttpResponse> {
  platform.prepare(options);

  const {logger} = options;
  const timeout = options.timeout || 0;
  const url = options.qs
    ? client.getUri({url: options.uri, params: options.qs, paramsSerializer: PARAMS_SERIALIZER})
    : (options.uri as string);

  log(logger, 'debug', `start http ${logMethod(options)} to ${options.uri}`);

  try {
    const res = await client.request(await toAxiosConfig(options));
    const response = await toResponse(res, options, url);

    if (response.statusCode >= 400) {
      log(
        logger,
        'warn',
        `http ${logMethod(options)} to ${options.uri} result: ${response.statusCode} body:`,
        response.body
      );
    } else {
      log(
        logger,
        'debug',
        `http ${logMethod(options)} to ${options.uri} result: ${response.statusCode}`
      );
    }

    return response;
  } catch (error) {
    const body = toNetworkError(error, timeout, url);

    log(
      logger,
      'warn',
      `${platform.label} error for ${logMethod(options)} to ${options.uri} :`,
      body
    );

    return {
      statusCode: NO_RESPONSE,
      options,
      headers: options.headers as HttpHeaders,
      method: options.method,
      url,
      body,
    };
  }
}
