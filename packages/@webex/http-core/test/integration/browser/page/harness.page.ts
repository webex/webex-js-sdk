/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/* eslint-env browser */
/* eslint-disable func-names, prefer-arrow-callback */

/**
 * Functions in test/integration/browser/page/ run inside the browser page. Jest compiles this
 * directory with a transform that only removes TypeScript types and module syntax (jest.config.js
 * `stripTypesOnly`), so `fn.toString()` is the source as written without its types: each function
 * must be self-contained, take at most one JSON-serializable argument, and return JSON-serializable
 * data. Annotations, `as` casts, and `!` assertions are fine; TypeScript constructs that emit code
 * (enums, namespaces, parameter properties) are not, and runtime imports cannot reach the page. Write
 * each one as a named function expression (`name: async function name(arg) {}`), not method
 * shorthand: the Safari WebDriver runner revives the source with `eval('(' + source + ')')`, which
 * rejects `name(arg) {}`.
 */

export default {
  waitForHttpCore: function waitForHttpCore(): Promise<boolean> {
    return new Promise(function (resolve, reject) {
      const started = Date.now();
      const poll = function () {
        if (window.HttpCore) {
          resolve(true);
        } else if (Date.now() - started > 10000) {
          reject(new Error('http-core bundle did not load'));
        } else {
          setTimeout(poll, 50);
        }
      };

      poll();
    });
  },

  waitForMembraneHost: function waitForMembraneHost(): Promise<boolean> {
    return new Promise(function (resolve, reject) {
      const started = Date.now();
      const poll = function () {
        if (window.createVirtualEnvironment) {
          resolve(true);
        } else if (Date.now() - started > 10000) {
          reject(new Error('membrane host did not load'));
        } else {
          setTimeout(poll, 50);
        }
      };

      poll();
    });
  },
};
