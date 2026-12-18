import {describe, expect, it} from '@jest/globals';
import platform from '@webex/http-core/src/request/platform.browser';
import type {HttpRequestOptions} from '@webex/http-core';

describe('browser platform', () => {
  describe('#encodeBasicAuth()', () => {
    it('encodes user and password with btoa', () => {
      expect(platform.encodeBasicAuth('test', 'pw')).toBe('dGVzdDpwdw==');
    });

    it('throws for credentials outside Latin-1, as the XHR fork did', () => {
      expect(() => platform.encodeBasicAuth('test', '€')).toThrow(
        expect.objectContaining({name: 'InvalidCharacterError'})
      );
    });
  });

  describe('#responseType()', () => {
    it.each<[HttpRequestOptions['responseType'], string]>([
      ['buffer', 'arraybuffer'],
      ['blob', 'blob'],
      [undefined, 'json'],
    ])('maps %p to the Axios responseType %p', (responseType, expected) => {
      expect(platform.responseType({responseType})).toBe(expected);
    });
  });
});
