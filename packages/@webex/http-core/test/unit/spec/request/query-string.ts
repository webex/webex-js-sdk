/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import {describe, expect, it} from '@jest/globals';
import stringifyQuery from '@webex/http-core/src/request/query-string';

/**
 * The expected strings are what `qs` 6.17.1 `stringify()` returns with its default options for
 * the same input: the serializer replaced that package in W10 and must keep its output (MOD-027).
 * A 20,000-case randomized comparison against `qs` 6.15.0 and 6.17.1 matched as well (W10).
 */
describe('request/query-string', () => {
  describe('stringifyQuery()', () => {
    it.each([
      ['a flat object', {a: 1, b: 'two'}, 'a=1&b=two'],
      [
        'spaces and reserved characters',
        {'a b': 'c&d=e?f#g+h%i'},
        'a%20b=c%26d%3De%3Ff%23g%2Bh%25i',
      ],
      ['RFC 3986 reserved punctuation', {a: "!'()*"}, 'a=%21%27%28%29%2A'],
      ['unreserved characters', {a: '-._~'}, 'a=-._~'],
      ['non-ASCII text', {a: 'é中😀'}, 'a=%C3%A9%E4%B8%AD%F0%9F%98%80'],
      ['a lone surrogate', {a: '\ud800x'}, 'a=%EF%BF%BDx'],
      ['array items by index', {a: [1, 2]}, 'a%5B0%5D=1&a%5B1%5D=2'],
      ['nested objects in brackets', {a: {b: {c: 'd'}}}, 'a%5Bb%5D%5Bc%5D=d'],
      [
        'objects inside arrays',
        {a: [{b: 1}, {c: [2, 3]}]},
        'a%5B0%5D%5Bb%5D=1&a%5B1%5D%5Bc%5D%5B0%5D=2&a%5B1%5D%5Bc%5D%5B1%5D=3',
      ],
      ['null as an empty value', {a: null, b: ''}, 'a=&b='],
      ['undefined skipped', {a: undefined, b: 2}, 'b=2'],
      ['empty arrays and objects skipped', {a: [], b: {}, c: 1}, 'c=1'],
      ['dates as ISO strings', {a: new Date(0)}, 'a=1970-01-01T00%3A00%3A00.000Z'],
      ['booleans and numbers', {a: true, b: false, c: 0, d: -1.5}, 'a=true&b=false&c=0&d=-1.5'],
      ['brackets inside keys', {a: {'b]c': 'd'}}, 'a%5Bb%5Dc%5D=d'],
      ['a non-object', 'a=b', ''],
    ])('serializes %s as qs does', (name, input, expected) => {
      expect(stringifyQuery(input)).toBe(expected);
    });

    it('serializes a Buffer as its text', () => {
      expect(stringifyQuery({a: Buffer.from('b c')})).toBe('a=b%20c');
    });

    it('treats a non-function constructor.isBuffer as an ordinary object instead of throwing', () => {
      // qs 6.15.0 called it and threw a TypeError (GHSA-4mjr-xmp4-gh2g); qs 6.16 and later do not.
      expect(stringifyQuery({a: {constructor: {isBuffer: 1}}})).toBe(
        'a%5Bconstructor%5D%5BisBuffer%5D=1'
      );
    });

    it('throws a RangeError for a cyclic value', () => {
      const cyclic: {a: number; self?: unknown} = {a: 1};

      cyclic.self = cyclic;

      expect(() => stringifyQuery(cyclic)).toThrow(RangeError);
    });
  });
});
