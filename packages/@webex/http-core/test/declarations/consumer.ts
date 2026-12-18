/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * A strict TypeScript consumer of the published declarations (W09). `test:declarations` compiles
 * it against `dist/types` twice, without `skipLibCheck`: as a browser project (DOM library, no
 * `@types` packages) and as a Node project (`@types/node`, no DOM library). Run `build:src` first.
 *
 * Every `@ts-expect-error` below must be needed: if the declarations decayed to `any`, the unused
 * directive fails the compile.
 */

import {
  defaults,
  detect,
  HttpError,
  HttpStatusInterceptor,
  Interceptor,
  ProgressEvent,
  protoprepareFetchOptions,
  request,
} from '@webex/http-core';
import type {HttpClient, HttpRequestOptions, HttpResponse, ProgressInfo} from '@webex/http-core';

/** A downstream interceptor, as webex-core and the plugins write them. */
class MarkerInterceptor extends Interceptor {
  static create(): MarkerInterceptor {
    return new MarkerInterceptor({webex: {}});
  }

  onRequest(options: HttpRequestOptions): HttpRequestOptions {
    options.headers = {...options.headers, marker: 'set'};

    return options;
  }
}

const client: HttpClient = defaults({
  json: true,
  interceptors: [MarkerInterceptor.create(), HttpStatusInterceptor.create()],
});

interface Person {
  id: string;
}

export async function typedBody(): Promise<string | number | undefined> {
  const options: HttpRequestOptions = {uri: 'https://example.com/', auth: {bearer: 'token'}};
  const pending = client<Person>(options);

  options.upload?.on('progress', (progress: ProgressInfo) => progress.loaded);

  try {
    const res: HttpResponse<Person> = await pending;

    return res.body.id;
  } catch (error) {
    if (error instanceof HttpError.NotFound) {
      return error.statusCode;
    }
    throw error;
  }
}

// The runtime accepts a URI and options as separate arguments (test/integration/node/request.js).
export const uriAndOptions = request('https://example.com/', {method: 'POST'});
export const sentByDefaults = defaults({json: true}, 'https://example.com/', {method: 'PUT'});
export const prepared: Promise<HttpRequestOptions> = protoprepareFetchOptions({json: true})({
  uri: 'https://example.com/',
});
export const computable: boolean = new ProgressEvent(1, 2).lengthComputable;
export const mime: Promise<string> = detect(new Uint8Array([0x89, 0x50]));

export async function untypedBody(): Promise<void> {
  const res = await request({uri: 'https://example.com/'});

  // @ts-expect-error the body is unknown until narrowed or typed
  res.body.id;
}

// @ts-expect-error uri is a string
export const badUri = request({uri: 42});

// @ts-expect-error defaults are an options object
export const badDefaults = defaults(42);
