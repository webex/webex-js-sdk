/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/* eslint-env browser */

/**
 * In-page checks for test/integration/browser/http-error.ts and progress-event.ts. See
 * harness.page.ts for the rules these functions follow.
 */

/** `HttpError`'s subtype statics, keyed by name and by status code. */
type SubtypeStatics = Record<number | string, unknown>;

export default {
  httpErrorFacts: function httpErrorFacts({
    names,
    codes,
    selects,
  }: {
    names: string[];
    codes: Array<[number, string]>;
    selects: Array<[number | null, string]>;
  }) {
    const {HttpError} = window.HttpCore;
    const message = 'an error occurred';
    const parse = (body: unknown) => new HttpError({statusCode: 400, body}).message;

    return {
      hasSubtype: Object.fromEntries(names.map((name) => [name, name in HttpError])),
      mapsCode: Object.fromEntries(
        codes.map(([code, name]) => [
          code,
          (HttpError as unknown as SubtypeStatics)[code] ===
            (HttpError as unknown as SubtypeStatics)[name],
        ])
      ),
      selectsExpected: Object.fromEntries(
        selects.map(([code, name]) => [
          code,
          (code === null ? HttpError.select() : HttpError.select(code)) ===
            (name === 'HttpError' ? HttpError : (HttpError as unknown as SubtypeStatics)[name]),
        ])
      ),
      // Minifiers rename classes, so the runtime names in a production bundle are recorded as-is.
      runtimeNames: {
        base: HttpError.name,
        notFound: HttpError.NotFound.name,
        instance: new HttpError.NotFound({statusCode: 404}).name,
      },
      defaultMessage: parse(undefined),
      stringMessage: parse(message),
      jsonMessage: parse({data: 'an error'}),
      stringifiedJsonMessage: parse(JSON.stringify({data: 'an error'})),
      candidateMessage: parse({error: message}),
      recursiveCandidateMessage: parse({error: {errorString: message}}),
    };
  },

  progressEventFacts: function progressEventFacts({
    pairs,
  }: {
    pairs: Array<[number | null, number | null]>;
  }) {
    const {ProgressEvent} = window.HttpCore;
    const event = new ProgressEvent(100, 500);

    return {
      hasLoaded: 'loaded' in event,
      hasTotal: 'total' in event,
      hasLengthComputable: 'lengthComputable' in event,
      loaded: event.loaded,
      total: event.total,
      lengthComputable: event.lengthComputable,
      // JSON cannot carry undefined, so the caller sends null for it.
      cases: pairs.map(
        ([loaded, total]) =>
          new ProgressEvent(
            // @ts-expect-error: pins lengthComputable when `loaded` is missing, which the type forbids
            loaded === null ? undefined : loaded,
            total === null ? undefined : total
          ).lengthComputable
      ),
    };
  },
};
