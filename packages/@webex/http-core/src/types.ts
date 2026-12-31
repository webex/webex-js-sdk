/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

// These types are published. They name no Node or DOM type, so they compile in a TypeScript
// project that has only `@types/node` or only the DOM library (W08 DT4).

import type {CookieJar} from 'tough-cookie';

import type Interceptor from './lib/interceptor';

/** A header value as callers pass it; `null` and `undefined` values are not sent. */
export type HttpHeaderValue = string | string[] | number | boolean | null | undefined;

/** Request headers keyed by name, in any letter case. */
export type HttpHeaders = Record<string, HttpHeaderValue>;

/** Response headers: lowercase names, plain object. */
export type HttpResponseHeaders = Record<string, string | string[]>;

/** Basic credentials; `user`/`pass` and `username`/`password` are equivalent spellings. */
export interface BasicAuth {
  user?: string;
  username?: string;
  pass?: string;
  password?: string;
  /** Accepted for compatibility. Credentials are always sent with the first request. */
  sendImmediately?: boolean;
}

/** A bearer token sent as `Authorization: Bearer <token>`. */
export interface BearerAuth {
  bearer: string;
}

export type HttpAuth = BasicAuth | BearerAuth;

/** The console-like logger http-core writes to. Missing optional levels are skipped. */
export interface HttpLogger {
  warn(...args: unknown[]): void;
  debug?(...args: unknown[]): void;
  info?(...args: unknown[]): void;
}

/** TLS material accepted by Node's `tls` module (Node only). A `Buffer` is a `Uint8Array`. */
export type TlsMaterial = string | Uint8Array | Array<string | Uint8Array>;

/** A Node readable stream, or anything else with `pipe()`, sent as a multipart part (Node). */
export interface PipeableStream {
  pipe(destination: unknown, ...rest: unknown[]): unknown;
}

/** What `progress` listeners receive: http-core's `ProgressEvent` in Node, the native event in browsers. */
export interface ProgressInfo {
  readonly loaded: number;
  readonly total: number;
  readonly lengthComputable: boolean;
}

/** A progress listener. */
export type ProgressListener = (progress: ProgressInfo) => void;

/**
 * `options.download` and `options.upload`: event emitters the pipeline creates for every request,
 * which emit `progress`. Subscribe after calling `request()`.
 */
export interface ProgressEmitter {
  on(event: 'progress', listener: ProgressListener): this;
  once(event: 'progress', listener: ProgressListener): this;
  off(event: 'progress', listener: ProgressListener): this;
  removeListener(event: 'progress', listener: ProgressListener): this;
  emit(event: 'progress', progress: ProgressInfo): boolean;
}

/** Explicit file metadata for a Node multipart part. */
export interface FormDataFileOptions {
  filename?: string;
  contentType?: string;
  knownLength?: number;
}

/** A multipart part with explicit metadata (Node). */
export interface FormDataFile {
  value: unknown;
  options: FormDataFileOptions | string;
}

/** One multipart field value. Arrays of these repeat the field. */
export type FormDataValue =
  | string
  | number
  | Blob
  | ArrayBuffer
  | ArrayBufferView
  | PipeableStream
  | FormDataFile;

/**
 * A transport that replaces the built-in one for a single request (`options.request`). It
 * receives the options after the request interceptors ran, plus whatever they resolved with.
 */
export type CustomTransport = (options: HttpRequestOptions, ...args: unknown[]) => Promise<unknown>;

/**
 * Request options accepted by `request()` and `defaults()`.
 *
 * `form`, `formData`, and `body` may be combined; the first present one in that order is sent.
 * SDK callers attach their own keys (for example `service`, `resource`, `$timings`), which
 * interceptors read and the transport never sends.
 */
export interface HttpRequestOptions {
  uri?: string;
  /** Normalized to `uri` by the pipeline, which then sets this to `null`. */
  url?: string | null;
  method?: string;
  headers?: HttpHeaders;
  /** `true` sends `body` as JSON and parses JSON responses; an object or array is sent as the body. */
  json?: boolean | Record<string, unknown> | unknown[];
  body?: unknown;
  form?: Record<string, unknown>;
  formData?: Record<string, FormDataValue | FormDataValue[]>;
  qs?: Record<string, unknown>;
  auth?: HttpAuth;
  /** Browser: send credentials. Node: same as `jar: true`. */
  withCredentials?: boolean;
  /** Browser: truthy sends credentials. Node: `true` uses the shared jar; a `CookieJar` is used as is. */
  jar?: boolean | CookieJar;
  responseType?: 'buffer' | 'blob';
  /** Milliseconds; `0` or unset means no timeout. */
  timeout?: number;
  /** Node: proxy URL, or `false` to ignore `HTTP_PROXY`/`HTTPS_PROXY`. */
  proxy?: string | false;
  /** Node: an `http.Agent` or `https.Agent` for the connection. */
  agent?: object;
  ca?: TlsMaterial;
  cert?: TlsMaterial;
  key?: TlsMaterial;
  rejectUnauthorized?: boolean;
  /** Same as `rejectUnauthorized` (the `request` library spelling). */
  strictSSL?: boolean;
  /** GET and HEAD only; other methods never follow redirects. */
  followRedirect?: boolean;
  maxRedirects?: number;
  /** Node: advertise and decode gzip/deflate. */
  gzip?: boolean;
  interceptors?: Interceptor[];
  logger?: HttpLogger;
  /** Created by the pipeline for every request. */
  download?: ProgressEmitter;
  /** Created by the pipeline for every request. */
  upload?: ProgressEmitter;
  request?: CustomTransport;
  [sdkKey: string]: unknown;
}

/**
 * What the built-in transport resolves with, for every HTTP status. A request that gets no HTTP
 * response (refused connection, DNS, TLS, CORS, timeout, too many redirects) resolves with
 * `statusCode: 0`, the request headers, and a plain `Error` as `body`.
 */
export interface HttpResponse<TBody = unknown> {
  statusCode: number;
  statusMessage?: string;
  headers: HttpResponseHeaders | HttpHeaders;
  body: TBody;
  options: HttpRequestOptions;
  url?: string;
  method?: string;
  /** Browser only: the `XMLHttpRequest` that carried the request (typed `unknown` so the types need no DOM library). */
  rawRequest?: unknown;
}

/**
 * A request function, called with options or with a URI and options, like the `request` library.
 * `TBody` types the response body; it defaults to `unknown`, so narrow it or pass a type argument.
 */
export interface HttpClient {
  <TBody = unknown>(options: HttpRequestOptions): Promise<HttpResponse<TBody>>;
  <TBody = unknown>(uri: string, options?: HttpRequestOptions): Promise<HttpResponse<TBody>>;
}

/**
 * `defaults(defaultOptions)` returns an `HttpClient` that fills every request's unset options from
 * `defaultOptions`. Given the request as well, it sends it at once.
 */
export interface HttpClientFactory {
  (defaultOptions: HttpRequestOptions): HttpClient;
  <TBody = unknown>(defaultOptions: HttpRequestOptions, options: HttpRequestOptions): Promise<
    HttpResponse<TBody>
  >;
  <TBody = unknown>(
    defaultOptions: HttpRequestOptions,
    uri: string,
    options?: HttpRequestOptions
  ): Promise<HttpResponse<TBody>>;
}

/** Runs the request interceptors and resolves with fetch-ready options, without sending. */
export type FetchOptionsPreparer = (options: HttpRequestOptions) => Promise<HttpRequestOptions>;

/** `protoprepareFetchOptions(defaultOptions)` returns a `FetchOptionsPreparer`; given the options as well, it prepares them at once. */
export interface FetchOptionsPreparerFactory {
  (defaultOptions: HttpRequestOptions): FetchOptionsPreparer;
  (defaultOptions: HttpRequestOptions, options: HttpRequestOptions): Promise<HttpRequestOptions>;
}
