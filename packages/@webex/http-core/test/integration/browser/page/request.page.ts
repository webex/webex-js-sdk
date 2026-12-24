/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/* eslint-env browser */

/**
 * In-page request scenarios for test/integration/browser/request.ts. See harness.page.ts for the
 * rules these functions follow.
 */

import type {CustomTransport, HttpRequestOptions} from '@webex/http-core';

/** A scenario either passes full options or calls the `(uri)` form. */
interface RequestArgs {
  options?: HttpRequestOptions;
  uriOnly?: string;
}

export default {
  requestSummary: async function requestSummary({options, uriOnly}: RequestArgs) {
    const res = uriOnly
      ? await window.HttpCore.request(uriOnly)
      : await window.HttpCore.request(options as HttpRequestOptions);
    const {body} = res;
    let bodyType: string = typeof body;

    if (body === null) {
      bodyType = 'null';
    } else if (body instanceof ArrayBuffer) {
      bodyType = 'ArrayBuffer';
    } else if (body instanceof Blob) {
      bodyType = 'Blob';
    }

    return {
      statusCode: res.statusCode,
      bodyType,
      body: bodyType === 'object' || bodyType === 'string' ? body : null,
      hasOptions: 'options' in res,
      optionsUri: res.options ? res.options.uri : null,
    };
  },

  downloadProgressCount: async function downloadProgressCount({uri}: {uri: string}) {
    const options: HttpRequestOptions = {uri};
    const promise = window.HttpCore.request(options);
    let count = 0;

    options.download!.on('progress', () => {
      count += 1;
    });
    await promise;

    return count;
  },

  rejection: async function rejection({options, uriOnly}: RequestArgs) {
    try {
      await (uriOnly
        ? window.HttpCore.request(uriOnly)
        : window.HttpCore.request(options as HttpRequestOptions));
    } catch (error: any) {
      const {HttpError} = window.HttpCore;

      return {
        rejected: true,
        name: error.name,
        statusCode: error.statusCode,
        isHttpError: error instanceof HttpError,
        isBadRequest: error instanceof HttpError.BadRequest,
        isNetworkOrCORSError: error instanceof HttpError.NetworkOrCORSError,
      };
    }

    return {rejected: false};
  },

  cookieRoundTrip: async function cookieRoundTrip({
    setUri,
    expectUri,
    flag,
  }: {
    setUri: string;
    expectUri: string;
    flag: 'jar' | 'withCredentials';
  }) {
    await window.HttpCore.request({uri: setUri, [flag]: true});
    const res = await window.HttpCore.request({uri: expectUri, [flag]: true});

    return res.statusCode;
  },

  multipartUpload: async function multipartUpload({
    fileUri,
    uploadUri,
    name,
  }: {
    fileUri: string;
    uploadUri: string;
    name: string;
  }) {
    const blob = await (await fetch(fileUri)).blob();
    const file = new File([blob], name, {type: blob.type});
    const res = await window.HttpCore.request<Array<{originalname: string}>>({
      method: 'POST',
      uri: uploadUri,
      formData: {files: [file]},
      json: true,
    });

    return res.body[0].originalname;
  },

  submitFile: async function submitFile({
    method,
    fileUri,
    uploadUri,
  }: {
    method: string;
    fileUri: string;
    uploadUri: string;
  }) {
    const file = await (await fetch(fileUri)).blob();
    const res = await window.HttpCore.request<Blob>({
      method,
      uri: uploadUri,
      body: file,
      json: false,
      responseType: 'blob',
    });
    const sent = new Uint8Array(await file.arrayBuffer());
    const received = new Uint8Array(await res.body.arrayBuffer());

    return {
      sentType: file.type,
      receivedType: res.body.type,
      sameBytes: sent.length === received.length && sent.every((byte, i) => byte === received[i]),
    };
  },

  uploadProgressCount: async function uploadProgressCount({
    method,
    fileUri,
    uploadUri,
  }: {
    method: string;
    fileUri: string;
    uploadUri: string;
  }) {
    const file = await (await fetch(fileUri)).blob();
    const options: HttpRequestOptions = {method, uri: uploadUri, body: file, json: false};
    const promise = window.HttpCore.request(options);
    let count = 0;

    options.upload!.on('progress', () => {
      count += 1;
    });
    await promise;

    return count;
  },

  detectKinds: async function detectKinds({fileUri}: {fileUri: string}) {
    const blob = await (await fetch(fileUri)).blob();
    const buffer = await blob.arrayBuffer();
    const run = async (value: Blob | ArrayBuffer | Uint8Array) => {
      try {
        return {ok: true, value: await window.HttpCore.detect(value)};
      } catch (error) {
        return {ok: false, error: String((error && (error as Error).message) || error)};
      }
    };

    return {
      blob: await run(blob),
      arrayBuffer: await run(buffer),
      uint8Array: await run(new Uint8Array(buffer)),
    };
  },

  customTransport: async function customTransport({uri}: {uri: string}) {
    let called = 0;
    let markerSeen: unknown = null;
    const {HttpError, HttpStatusInterceptor, Interceptor} = window.HttpCore;
    const marker = Object.assign(Object.create(Interceptor.prototype), {
      logOptions: function logOptions() {},
      onRequest: function onRequest(options: HttpRequestOptions) {
        options.headers!.marker = 'set-by-interceptor';

        return options;
      },
    });
    const transport: CustomTransport = async function transport(options) {
      called += 1;
      markerSeen = options.headers!.marker || null;
      const res = await fetch(options.uri as string);
      const text = await res.text();
      let body: unknown = text;

      try {
        body = JSON.parse(text);
      } catch (error) {
        // Not JSON; keep the text.
      }

      return {statusCode: res.status, headers: {}, body, options};
    };

    try {
      const res = await window.HttpCore.request({
        uri,
        request: transport,
        interceptors: [marker, HttpStatusInterceptor.create()],
      });

      return {rejected: false, called, markerSeen, statusCode: res.statusCode, body: res.body};
    } catch (error: any) {
      return {
        rejected: true,
        called,
        markerSeen,
        statusCode: error.statusCode,
        isNotFound: error instanceof HttpError.NotFound,
      };
    }
  },

  sentContentType: async function sentContentType({
    method,
    kind,
    fileUri,
    echoUri,
  }: {
    method: string;
    kind: 'blob' | 'arraybuffer';
    fileUri: string;
    echoUri: string;
  }) {
    const blob = await (await fetch(fileUri)).blob();
    const body = kind === 'blob' ? blob : await blob.arrayBuffer();
    const options: HttpRequestOptions = {method, uri: echoUri, body, json: false};
    const res = await window.HttpCore.request(options);

    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });

    // json: false leaves the echo as text (P6).
    const echo = typeof res.body === 'string' ? JSON.parse(res.body) : (res.body as any);

    return {
      sent: echo.headers['content-type'] || null,
      writtenAfterwards: options.headers!['content-type'] || null,
    };
  },
};
