/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/* eslint-env browser */
/* eslint-disable func-names, prefer-arrow-callback, no-eval */

/**
 * In-page scenarios for test/integration/browser/membrane-environment.ts (W07). They run on a
 * membrane-hosted page, which loads only the near-membrane sandbox factory. See harness.page.ts for
 * the rules these functions follow.
 */

export default {
  membraneRequests: async function membraneRequests({
    bundle,
    jsonUri,
    fileUri,
    uploadUri,
    missingUri,
  }: {
    bundle: string;
    jsonUri: string;
    fileUri: string;
    uploadUri: string;
    missingUri: string;
  }) {
    const source = await (await fetch('/bundles/' + bundle + '.js')).text();
    const env = window.createVirtualEnvironment!(window, {});

    try {
      env.evaluate(source);
    } catch (error) {
      return {loadError: String((error && (error as Error).message) || error)};
    }

    // Runs inside the sandbox's own realm; only a JSON string crosses back.
    const scenario =
      '(async function scenario(args) {' +
      '  var H = window.HttpCore; var out = {};' +
      '  try { var r = await H.request({uri: args.jsonUri}); out.getStatus = r.statusCode; out.getBody = r.body; }' +
      '  catch (e) { out.getError = String(e && e.message); }' +
      '  try {' +
      '    var file = await (await fetch(args.fileUri)).blob();' +
      '    var options = {method: "POST", uri: args.uploadUri, body: file, json: false};' +
      '    var pending = H.request(options); var uploads = 0;' +
      '    options.upload.on("progress", function () { uploads += 1; });' +
      '    var post = await pending; out.postStatus = post.statusCode; out.uploads = uploads;' +
      '  } catch (e) { out.postError = String(e && e.message); }' +
      '  try { await H.request({uri: args.missingUri}); out.missing = "resolved"; }' +
      '  catch (e) { out.missing = {name: e.name, statusCode: e.statusCode, isNotFound: e instanceof H.HttpError.NotFound}; }' +
      '  try { await H.request({uri: "http://localhost:1/not-a-route"}); out.network = "resolved"; }' +
      '  catch (e) { out.network = {statusCode: e.statusCode, isNetworkOrCORSError: e instanceof H.HttpError.NetworkOrCORSError}; }' +
      '  return JSON.stringify(out);' +
      '})(' +
      JSON.stringify({jsonUri, fileUri, uploadUri, missingUri}) +
      ')';

    const result = JSON.parse(await env.evaluate(scenario));

    result.pageHasHttpCore = Boolean(window.HttpCore);

    return result;
  },

  frozenBeforeLoad: async function frozenBeforeLoad({bundle}: {bundle: string}) {
    const source = await (await fetch('/bundles/' + bundle + '.js')).text();

    [
      Object.prototype,
      Array.prototype,
      Function.prototype,
      Promise.prototype,
      Object,
      Array,
    ].forEach(function (value) {
      Object.freeze(value);
    });

    try {
      (0, eval)(source);

      return {loaded: true};
    } catch (error) {
      return {loaded: false, error: String((error && (error as Error).message) || error)};
    }
  },
};
