import {assert} from '@webex/test-helper-chai';
import {getRegistrationFailure} from '@webex/internal-plugin-llm/src/llm-recovery';
import sinon from 'sinon';

// The Babel runtime shim captures Date.now before Sinon installs the clock.
jest.mock('@babel/runtime-corejs2/core-js/date/now', () => () => new Date().getTime());

describe('LLM recovery Retry-After', () => {
  const now = Date.UTC(2026, 11, 8);
  let clock;

  beforeEach(() => {
    clock = sinon.useFakeTimers(now);
  });

  afterEach(() => {
    clock.restore();
  });

  [
    ['delta seconds', ' 86400 ', now + 86_400_000],
    ['HTTP date', 'Fri, 01 Jan 2100 00:00:00 GMT', Date.UTC(2100, 0, 1)],
    ['RFC 850 date', 'Thursday, 01-Jan-71 00:00:00 GMT', Date.UTC(2071, 0, 1)],
    ['asctime date', 'Tue Dec  8 02:00:00 2026', now + 7_200_000],
  ].forEach(([format, header, retryAt]) => {
    it(`honors a long delay expressed as ${format}`, () => {
      assert.deepEqual(
        getRegistrationFailure({statusCode: 429, headers: {'Retry-After': header}}),
        {suspended: false, retryAt}
      );
    });
  });

  [
    ['a negative number', '-40'],
    ['a signed positive number', '+45'],
    ['a decimal', '40.5'],
    ['an unrepresentable delta', '9'.repeat(310)],
    ['an incomplete date', 'January 2040'],
    ['an impossible date', 'Wed, 30 Feb 2028 10:00:00 GMT'],
    ['a past date', 'Mon, 07 Dec 2026 00:00:00 GMT'],
    ['an empty value', '  '],
  ].forEach(([description, header]) => {
    it(`ignores ${description}`, () => {
      assert.deepEqual(
        getRegistrationFailure({statusCode: 503, headers: {'Retry-After': header}}),
        {suspended: false, retryAt: 0}
      );
    });
  });

  it('reads a case-insensitive header from a wrapped registration error', () => {
    const original = {statusCode: 503, headers: {'rEtRy-AfTeR': ['86400', '10']}};

    assert.deepEqual(getRegistrationFailure({original}), {
      suspended: false,
      retryAt: now + 86_400_000,
    });
  });

  it('prefers the outer Retry-After header regardless of casing', () => {
    const original = {statusCode: 503, headers: {'Retry-After': '15'}};
    const reason = {statusCode: 429, headers: {'retry-after': '86400'}, original};

    assert.deepEqual(getRegistrationFailure(reason), {
      suspended: false,
      retryAt: now + 86_400_000,
    });
  });
});
