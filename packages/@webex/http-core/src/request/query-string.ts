/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Serializes the `qs` and `form` options exactly as the `qs` library's `stringify()` does with
 * its default options, which callers have relied on since the `request` library (MOD-027):
 *
 * - nested object keys in brackets (`a[b]=1`) and array items by index (`a[0]=x`), recursively;
 * - keys, brackets included, and values percent-encoded by RFC 3986 (only `A-Z a-z 0-9 - . _ ~`
 *   stay as they are);
 * - `null` as an empty value (`a=`), `undefined` skipped, dates as `toISOString()`;
 * - strings, numbers, booleans, symbols, bigints, and Buffers as values; empty arrays and objects
 *   produce nothing; a cycle throws `RangeError`.
 *
 * It replaced the `qs` package in W10 and matches `qs` 6.17.1 output exactly, including a lone
 * UTF-16 surrogate sent as U+FFFD (`qs` 6.15.0 and earlier emitted malformed bytes there).
 */

/** Characters `encodeURIComponent` leaves alone that RFC 3986 reserves. */
const RFC3986_RESERVED = /[!'()*]/g;

/**
 * Replaces each lone UTF-16 surrogate with U+FFFD, which `encodeURIComponent` would reject.
 * (A plain loop rather than a lookbehind regex, which older engines cannot even parse.)
 * @param {string} text
 * @returns {string}
 */
function toWellFormed(text: string): string {
  let out = '';

  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    const next = text.charCodeAt(i + 1);

    if (code >= 0xd800 && code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
      out += text[i] + text[i + 1];
      i += 1;
    } else {
      out += code >= 0xd800 && code <= 0xdfff ? '�' : text[i];
    }
  }

  return out;
}

/**
 * @param {string} text
 * @returns {string} `text` percent-encoded by RFC 3986
 */
function encode(text: string): string {
  let encoded: string;

  try {
    encoded = encodeURIComponent(text);
  } catch (error) {
    encoded = encodeURIComponent(toWellFormed(text));
  }

  return encoded.replace(
    RFC3986_RESERVED,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

/**
 * The Buffer test `qs` applies: a constructor whose `isBuffer` is a function and says yes.
 * @param {object} value
 * @returns {boolean}
 */
function isBuffer(value: object): boolean {
  const {constructor} = value as {constructor?: {isBuffer?: unknown}};

  return (
    typeof constructor?.isBuffer === 'function' &&
    Boolean((constructor.isBuffer as (candidate: unknown) => unknown)(value))
  );
}

/**
 * @param {unknown} value
 * @param {string} key the bracketed key so far
 * @param {Array<object>} ancestors objects being serialized above this one
 * @param {Array<string>} pairs output
 * @returns {void}
 */
function serialize(value: unknown, key: string, ancestors: object[], pairs: string[]): void {
  let current = value instanceof Date ? value.toISOString() : value;

  if (current === null) {
    current = '';
  }

  if (current === undefined) {
    return;
  }

  if (typeof current !== 'object' && typeof current !== 'function') {
    pairs.push(`${encode(key)}=${encode(String(current))}`);

    return;
  }

  const nested = current as Record<string, unknown>;

  if (isBuffer(nested)) {
    pairs.push(`${encode(key)}=${encode(String(nested))}`);

    return;
  }

  if (ancestors.includes(nested)) {
    throw new RangeError('Cyclic object value');
  }

  ancestors.push(nested);
  Object.keys(nested).forEach((name) =>
    serialize(nested[name], `${key}[${name}]`, ancestors, pairs)
  );
  ancestors.pop();
}

/**
 * @param {unknown} params the `qs` or `form` option
 * @returns {string} the query string, without a leading `?`; empty for a non-object
 */
export default function stringifyQuery(params: unknown): string {
  if (typeof params !== 'object' || params === null) {
    return '';
  }

  const pairs: string[] = [];
  const root = params as Record<string, unknown>;

  Object.keys(root).forEach((name) => serialize(root[name], name, [root], pairs));

  return pairs.join('&');
}
