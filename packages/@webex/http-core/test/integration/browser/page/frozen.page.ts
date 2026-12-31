/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/* eslint-env browser */

/**
 * In-page synthetic frozen-environment scenarios for test/integration/browser/frozen-environment.ts.
 * They approximate Salesforce Aura/Locker's object freezing; they are not evidence for those hosts.
 * See harness.page.ts for the rules these functions follow.
 */

import type {HttpRequestOptions} from '@webex/http-core';

export default {
  frozenRequests: async function frozenRequests({
    level,
    jsonUri,
    uploadUri,
    fileUri,
  }: {
    level: string;
    jsonUri: string;
    uploadUri: string;
    fileUri: string;
  }) {
    const Native = window.XMLHttpRequest;
    // Independent of strict mode: a frozen instance silently ignores (or, in strict code, rejects)
    // a new property, so check that the write did not stick.
    const newPropertiesBlocked = (() => {
      const probe = Object.freeze(new Native());

      try {
        (probe as unknown as {url: string}).url = 'blocked';
      } catch (error) {
        // Strict-mode engines throw here; either outcome leaves the instance unchanged.
      }

      return Object.isFrozen(probe) && !Object.prototype.hasOwnProperty.call(probe, 'url');
    })();

    function FrozenXMLHttpRequest(): XMLHttpRequest {
      const xhr = new Native();

      Object.freeze(xhr.upload);

      return Object.freeze(xhr);
    }
    FrozenXMLHttpRequest.prototype = Native.prototype;

    if (level === 'xhr-prototypes' || level === 'intrinsics') {
      (
        [Native.prototype, window.XMLHttpRequestEventTarget, window.XMLHttpRequestUpload] as Array<
          {prototype?: object} | undefined
        >
      )
        .map((value) => (value && value !== Native.prototype ? value.prototype : value))
        .filter(Boolean)
        .forEach((prototype) => Object.freeze(prototype));
    }
    if (level === 'intrinsics') {
      [
        Object.prototype,
        Array.prototype,
        Function.prototype,
        Promise.prototype,
        Object,
        Array,
      ].forEach((value) => Object.freeze(value));
    }

    window.XMLHttpRequest = FrozenXMLHttpRequest as unknown as typeof XMLHttpRequest;

    try {
      const get = await window.HttpCore.request({uri: jsonUri});
      const file = await (await fetch(fileUri)).blob();
      const options: HttpRequestOptions = {method: 'POST', uri: uploadUri, body: file, json: false};
      const pending = window.HttpCore.request(options);
      let uploads = 0;

      options.upload!.on('progress', () => {
        uploads += 1;
      });
      const post = await pending;

      return {
        newPropertiesBlocked,
        getStatus: get.statusCode,
        getBody: get.body,
        postStatus: post.statusCode,
        uploads,
      };
    } catch (error) {
      return {newPropertiesBlocked, error: String((error && (error as Error).message) || error)};
    } finally {
      window.XMLHttpRequest = Native;
    }
  },
};
