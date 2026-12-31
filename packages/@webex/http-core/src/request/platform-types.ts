/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import type {AxiosProgressEvent, AxiosRequestConfig, AxiosResponse, ResponseType} from 'axios';

import type {HttpRequestOptions, ProgressInfo} from '../types';

/** Decodes a text body according to the request's `json` option. */
export type BodyTextDecoder = (text: string, options: HttpRequestOptions) => unknown;

/**
 * What differs between the Node and browser builds of the transport. `platform.ts` is the Node
 * implementation; the package `browser` field swaps in `platform.browser.ts`.
 */
export interface Platform {
  /** Names the transport in failure log lines. */
  label: string;
  /** Error code a timed-out request reports (P11). */
  timeoutCode: string;
  /** Validates and adjusts options before translation; throws for unsupported options. */
  prepare(options: HttpRequestOptions): void;
  /** Base64 for a Basic `Authorization` header; throws for credentials it cannot encode. */
  encodeBasicAuth(user: unknown, pass: unknown): string;
  /** Whether a body is sent raw and gets MIME detection. */
  isBinaryBody(body: unknown): boolean;
  /** Converts a raw body into data Axios accepts on this platform. */
  toRequestData(body: unknown): unknown;
  /** Builds a multipart body from `options.formData`. */
  buildFormData(fields: NonNullable<HttpRequestOptions['formData']>): unknown;
  /** Headers this platform suppresses or adds unless the caller set them. */
  defaultHeaders(
    options: HttpRequestOptions,
    headers: Record<string, unknown>
  ): Record<string, unknown>;
  /** Axios `responseType` used underneath. */
  responseType(options: HttpRequestOptions): ResponseType;
  /** Credentials, agents, proxy, and decompression settings. */
  connection(options: HttpRequestOptions): Partial<AxiosRequestConfig>;
  /** Whether upload progress listeners are registered for this request. */
  tracksUploadProgress(options: HttpRequestOptions): boolean;
  /** The payload SDK progress emitters receive (P1). */
  progress(event: AxiosProgressEvent): ProgressInfo;
  /** Normalizes a status code. */
  statusCode(status: number): number;
  /** Turns Axios's raw response data into the SDK body. */
  decodeBody(
    data: unknown,
    options: HttpRequestOptions,
    decodeText: BodyTextDecoder
  ): Promise<unknown>;
  /** Platform-only response fields. */
  responseExtras(res: AxiosResponse): {rawRequest?: XMLHttpRequest};
}
