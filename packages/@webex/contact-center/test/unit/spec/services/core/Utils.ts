import * as Utils from '../../../../../src/services/core/Utils';
import LoggerProxy from '../../../../../src/logger-proxy';
import WebexRequest from '../../../../../src/services/core/WebexRequest';
import {LoginOption, WebexRequestPayload} from '../../../../../src/types';
import {Failure} from '../../../../../src/services/core/GlobalTypes';
import {REGION_RECOVERY_ERROR_CODES} from '../../../../../src/services/core/constants';

// Mock dependencies
jest.mock('../../../../../src/logger-proxy', () => ({
  __esModule: true,
  default: {
    log: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    initialize: jest.fn(),
  },
}));

jest.mock('../../../../../src/services/core/WebexRequest', () => ({
  __esModule: true,
  default: {
    getInstance: jest.fn().mockReturnValue({
      uploadLogs: jest.fn(),
    }),
  },
}));

// Mock Err module
jest.mock('../../../../../src/services/core/Err', () => {
  return {
    __esModule: true,
    Details: class Details {
      code: string;
      data: any;
      constructor(code: string, data: any) {
        this.code = code;
        this.data = data;
      }
    },
  };
});

describe('Utils', () => {
  it.each([
    [' LOADus2 ', 'loadus2'], ['produs2', 'produs2'], ['', undefined],
    ['devus1', 'devus1'], ['new-region9', 'new-region9'], ['bad.region', undefined], ['-bad', undefined], ['bad-', undefined], ['https://api.loadus2.ciscoccservice.com', undefined],
  ])('reads effective-region header %s', (value, expected) => {
    expect(Utils.getSubscriptionEffectiveRegion({response: {headers: {'X-WxCC-Effective-Region': value}}}))
      .toBe(expected);
    expect(Utils.getSubscriptionEffectiveRegion({body: {error: {region: {effective: 'loadus2'}}}}))
      .toBeUndefined();
  });

  it.each([
    ['https://api-mr.loadus1.ciscoccservice.com/v1', 'https://api-mr.loadus2.ciscoccservice.com/v1'],
    ['https://api.loadus1.ciscoccservice.com', 'https://api.loadus2.ciscoccservice.com'],
    ['https://api-ai-assistant.loadus1.ciscoccservice.com', 'https://api-ai-assistant.loadus2.ciscoccservice.com'],
    ['https://api-mr.loadus2.ciscoccservice.com/', 'https://api-mr.loadus2.ciscoccservice.com/'],
    ['https://api.wxcc-us1.cisco.com', 'https://api.wxcc-us1.cisco.com'],
    ['https://api.loadus1.ciscoccservice.com.evil.test', 'https://api.loadus1.ciscoccservice.com.evil.test'],
    ['http://localhost:3000', 'http://localhost:3000'],
    ['https://api.loadus1.ciscoccservice.com:8443', 'https://api.loadus1.ciscoccservice.com:8443'],
    ['https://user:pass@api.loadus1.ciscoccservice.com', 'https://user:pass@api.loadus1.ciscoccservice.com'],
    ['invalid', 'invalid'],
  ])('rewrites only the regional service host in %s', (url, expected) => {
    expect(Utils.getRegionalServiceUrl(url, 'loadus2')).toBe(expected);
  });

  it('prefers the service host advertised by U2C and preserves the base path', () => {
    expect(Utils.getRegionalServiceUrl('https://api-mr.loadus1.ciscoccservice.com/v1', 'loadus2', [
      'api.loadus2.ciscoccservice.com',
    ])).toBe('https://api.loadus2.ciscoccservice.com/v1');
    expect(Utils.getRegionalServiceUrl('https://api-mr.loadus1.ciscoccservice.com/v1', 'loadus2', [
      'api.loadus2.ciscoccservice.com', 'api-mr.loadus2.ciscoccservice.com',
    ])).toBe('https://api-mr.loadus2.ciscoccservice.com/v1');
    expect(Utils.getRegionalServiceUrl('https://api-mr.devus1.ciscoccservice.com', 'newdc9'))
      .toBe('https://api-mr.newdc9.ciscoccservice.com');
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([
    ['missing org ID', {trackingId: 'switch-1'}],
    ['missing tracking ID', {orgId: 'org-1'}],
    ['blank org ID', {orgId: ' ', trackingId: 'switch-1'}],
    ['blank tracking ID', {orgId: 'org-1', trackingId: ' '}],
  ])('ignores a regional switch with a %s', (_label, message) => {
    expect(Utils.normalizeRegionSwitch(message)).toBeUndefined();
  });

  it.each([
    [undefined, {}],
    [{operation: 'UNKNOWN', scope: 'UNKNOWN'}, {}],
    [{operation: 'FAILBACK', scope: 'REGION'}, {operation: 'FAILBACK', scope: 'REGION'}],
  ])('keeps supported region-switch metadata %#', (data, expected) => {
    expect(Utils.normalizeRegionSwitch({orgId: ' org-1 ', trackingId: ' switch-1 ', data})).toEqual({
      type: 'SYSTEM_REGION_SWITCH',
      orgId: 'org-1',
      trackingId: 'switch-1',
      data: expected,
    });
  });

  describe('lifecycle recovery errors', () => {
    it.each(Object.values(REGION_RECOVERY_ERROR_CODES))(
      'preserves the %s error and its data during error translation',
      (reason) => {
        const error = Utils.createRegionRecoveryError(reason);
        const data = Object.assign(error.data, {loginOption: 'BROWSER', fieldName: 'safe'});
        expect(Object.getPrototypeOf(error)).toBe(Error.prototype);
        expect(error.message).toBe(reason);
        expect(Utils.isRegionRecoveryError(error)).toBe(true);
        expect(Utils.getErrorDetails(error, 'stationLogin', 'test')).toEqual({error, reason});
        expect(Utils.getErrorDetails(error, 'silentRelogin', 'test').error).toBe(error);
        expect(error.data).toBe(data);
        expect(data).toEqual({reason, loginOption: 'BROWSER', fieldName: 'safe'});
        expect(LoggerProxy.error).not.toHaveBeenCalled();
        expect(WebexRequest.getInstance).not.toHaveBeenCalled();
      }
    );

    it.each([
      null, new Error('STALE_TASK'),
      Object.assign(new Error('UNKNOWN'), {data: {reason: 'UNKNOWN'}}),
      Object.assign(new Error('STALE_TASK'), {data: 'STALE_TASK'}),
      {name: 'Error', message: 'STALE_TASK', data: {reason: 'STALE_TASK'}},
    ])(
      'rejects non-lifecycle shape %#',
      (candidate) => expect(Utils.isRegionRecoveryError(candidate)).toBe(false)
    );

    it('keeps plain Error backend translation and never derives HTTP status from its message', () => {
      const error = new Error('API call failed with 503');
      expect(Utils.normalizeRecoveryFailure(error)).toEqual({});
      const result = Utils.getErrorDetails(error, 'reload', 'test');
      expect(result.error).not.toBe(error);
      expect(result.reason).toBe('Error while performing reload');
      expect(LoggerProxy.error).toHaveBeenCalledTimes(1);
      expect(WebexRequest.getInstance).toHaveBeenCalledTimes(1);
    });
  });

  describe('station recovery failures', () => {
    it.each([
      [{reasonCode: 9999, status: 429}, 'transient'],
      [{reasonCode: 9999, status: 502}, 'transient'],
      [{reasonCode: 9999, status: 503}, 'transient'],
      [{reasonCode: 9999, reason: 'AGENT_NOT_FOUND'}, 'fallback'],
      [{reasonCode: 9999, reason: 'AGENT_DN_NOT_REGISTERED'}, 'fallback'],
      [{reasonCode: 9999, reason: 'AGENT_SESSION_ALREADY_EXISTS'}, 'exists'],
      [{reasonCode: 9999, reason: 'INTERNAL_ERROR'}, 'transient'],
      [{id: 'Service.aqm.reqs.Timeout'}, 'transient'],
      [{id: 'Service.aqm.reqs.TimeoutEvent'}, 'transient'],
      [{reasonCode: 1038, reason: 'INTERNAL_ERROR', status: 503}, 'fallback'],
      [{reasonCode: 1041}, 'fallback'],
      [{reasonCode: 9999, status: 400}, 'other'],
      [{reasonCode: 1037, reason: 'AGENT_NOT_FOUND'}, 'transient'],
      [{reasonCode: 1035, reason: 'AGENT_NOT_FOUND'}, 'exists'],
      [{reasonCode: 1037, status: 401}, 'auth'],
      [{reasonCode: 1035, status: 403}, 'auth'],
    ])('classifies a recovery failure using the matching priority: %j', (failure, category) => {
      expect(Utils.getStationRecoveryFailureCategory(failure)).toBe(category);
    });
  });

  describe('recovery failure normalization', () => {
    it('ignores a missing or malformed response', () => {
      expect(Utils.normalizeRecoveryFailure(null)).toEqual({});
      expect(Utils.getSubscriptionMismatchReason(null)).toBeUndefined();
    });

    it.each([
      [{statusCode: 429}, 429],
      [{status: 502}, 502],
      [{response: {statusCode: 503}}, 503],
      [{response: {status: 408}}, 408],
      [{details: {status: 403}}, 403],
      [{statusCode: NaN, status: 401, response: {statusCode: 503}}, 401],
      [{statusCode: '503', response: {status: 502}}, 502],
      [Object.assign(new Error('503'), {statusCode: 429}), 429],
    ])('retains structured Webex status %#', (error, status) => {
      expect(Utils.normalizeRecoveryFailure(error)).toEqual({status});
    });

    it.each([
      [9999, 'AGENT_NOT_FOUND', 'Service.aqm.reqs.Timeout', 429],
      ['1035', 'AGENT_SESSION_ALREADY_EXISTS', 'Service.aqm.reqs.TimeoutEvent', 503],
    ])('preserves status, reason codes and timeout identifiers together %#', (reasonCode, reason, id, status) => {
      const failure = {statusCode: status, id, details: {data: {reasonCode, reason, trackingId: 'nested-id'}}};
      expect(Utils.normalizeRecoveryFailure(failure)).toEqual({status, id, reasonCode: Number(reasonCode), reason, trackingId: 'nested-id'});
      expect(failure.details.data.reasonCode).toBe(reasonCode);
    });

    it.each([
      [{body: {data: {reason: 'body-data', reasonCode: '1037'}}}, 'body-data', 1037],
      [{response: {body: {error: {reason: 'body-error', reasonCode: 1038}}}}, 'body-error', 1038],
      [{response: {data: {reason: 'response-data', reasonCode: 1041}}}, 'response-data', 1041],
      [{details: {msg: {reason: 'details-msg', reasonCode: 1035}}}, 'details-msg', 1035],
      [{details: {reason: 'details', reasonCode: 1037}}, 'details', 1037],
      [{data: {reason: 'safe-data', reasonCode: '1038'}}, 'safe-data', 1038],
    ])('reads only known structured envelopes %#', (error, reason, reasonCode) => {
      expect(Utils.normalizeRecoveryFailure(error)).toEqual({reason, reasonCode});
    });

    it.each([NaN, 1.5, '-1037', '1037oops', {}])(
      'rejects invalid reason codes %#',
      (reasonCode) => expect(Utils.normalizeRecoveryFailure({data: {reasonCode}})).toEqual({})
    );

    it('keeps envelope precedence, scalar fields and sanitized bounded tracking', () => {
      expect(Utils.normalizeRecoveryFailure({
        statusCode: 409, status: 500, response: {status: 401, body: {reason: 'ignored'}},
        body: {data: {reason: 'ignored-body', reasonCode: 1041}},
        details: {data: {reason: ' chosen ', reasonCode: '1037', trackingId: 'nested\r\nid'}, reason: 'ignored-details'},
        data: {reason: 'ignored-safe', reasonCode: 1035},
        id: 'Service.aqm.reqs.Timeout', options: {headers: {authorization: 'secret'}},
      })).toEqual({status: 409, reason: 'chosen', reasonCode: 1037, trackingId: 'nestedid', id: 'Service.aqm.reqs.Timeout'});
      expect(Utils.normalizeRecoveryFailure({headers: {TrAcKiNgId: 'x'.repeat(250)}})).toEqual({trackingId: 'x'.repeat(200)});
      expect(Utils.normalizeRecoveryFailure({response: {headers: {TRACKINGID: 'response-id'}}})).toEqual({trackingId: 'response-id'});
      expect(Utils.normalizeRecoveryFailure({cause: {statusCode: 503}, message: '401', body: {arbitrary: {reason: 'hidden'}}})).toEqual({});
    });
  });

  describe('subscription mismatch precedence', () => {
    const reasons = ['REGION_MISMATCH_REGION_FAILOVER', 'REGION_MISMATCH_ORG_OVERRIDE', 'REGION_MISMATCH_ORG_OVERRIDE_SUPERSEDED', 'REGION_MISMATCH_NO_OVERRIDE'];

    it('uses body errors only when a higher-priority reason is absent', () => {
      const reason = reasons[0];
      expect(Utils.getSubscriptionMismatchReason({statusCode: 409, headers: {'x-wxcc-region-reason': 'UNKNOWN'}, body: {reason}})).toBeUndefined();
      expect(Utils.getSubscriptionMismatchReason({statusCode: 409, body: {reason: ' ', error: {reason: ` ${reason} `}}})).toBe(reason);
      expect(Utils.getSubscriptionMismatchReason({statusCode: 409, body: {reason: 'UNKNOWN', error: {reason}}})).toBeUndefined();
    });

    it('requires an exact mismatch reason even when the body contains a recognized reason', () => {
      const reason = reasons[0];
      expect(Utils.getSubscriptionMismatchReason({response: {status: 409,
        headers: {'X-WxCC-Region-Reason': reason.replace('REGION', 'Region')},
        body: {error: {reason}}}})).toBeUndefined();
    });

    it.each(reasons)('recognizes the exact 409 reason %s', (reason) => {
      expect(Utils.getSubscriptionMismatchReason({statusCode: 409, headers: {'X-WxCC-Region-Reason': ` ${reason} `}})).toBe(reason);
      expect(Utils.getSubscriptionMismatchReason({response: {status: 409, body: {error: {reason}}}})).toBe(reason);
    });

    it.each([
      [{statusCode: 503, body: {reason: reasons[0]}}],
      [{statusCode: 409, body: {reason: 'region_mismatch_region_failover'}}],
      [{statusCode: 409, body: {reason: 'REGION_MISMATCH_ORG_NOT_ELIGIBLE'}}],
      [{statusCode: 409}],
      [new Error('409 REGION_MISMATCH_REGION_FAILOVER')],
    ])('does not promote a non-mismatch %#', (error) => {
      expect(Utils.getSubscriptionMismatchReason(error)).toBeUndefined();
    });

    it('skips blank headers and prefers response headers over the body', () => {
      expect(Utils.getSubscriptionMismatchReason({status: 409, headers: {'x-wxcc-region-reason': ' '}, body: {reason: reasons[1], error: {reason: reasons[0]}}})).toBe(reasons[1]);
      expect(Utils.getSubscriptionMismatchReason({response: {status: 409, headers: {'X-WXCC-REGION-REASON': reasons[2]}, body: {reason: reasons[0]}}})).toBe(reasons[2]);
    });
  });

  // Skip getCommonErrorDetails tests as it's a private function
  // and we'll test its behavior through createErrDetailsObject instead

  describe('getErrorDetails', () => {
    const methodName = 'testMethod';
    const moduleName = 'testModule';

    it('should extract reason from error details', () => {
      const error = {
        details: {
          data: {
            reason: 'Test reason',
          },
          trackingId: 'test-tracking-id',
        },
      };

      const result = Utils.getErrorDetails(error, methodName, moduleName);

      expect(result).toEqual({
        error: new Error('Test reason'),
        reason: 'Test reason',
      });
      expect(LoggerProxy.error).toHaveBeenCalledWith(
        `${methodName} failed with reason: ${error.details.data.reason}`,
        {module: moduleName, method: methodName, trackingId: 'test-tracking-id'}
      );
    });

    it('should use default reason when reason is not provided', () => {
      const error = {
        details: {
          data: {},
          trackingId: 'test-tracking-id',
        },
      };

      const result = Utils.getErrorDetails(error, methodName, moduleName);

      expect(result).toEqual({
        error: new Error(`Error while performing ${methodName}`),
        reason: `Error while performing ${methodName}`,
      });
    });

    it('should not upload logs when reason is AGENT_NOT_FOUND and method is silentReLogin', () => {
      const error = {
        details: {
          data: {
            reason: 'AGENT_NOT_FOUND',
            trackingId: 'test-tracking-id',
          },
        },
      };

      Utils.getErrorDetails(error, 'silentRelogin', moduleName);

      expect(LoggerProxy.error).not.toHaveBeenCalled();
      expect(WebexRequest.getInstance().uploadLogs).not.toHaveBeenCalled();
    });

    it('should upload logs for normal error scenarios', () => {
      const trackingId = 'normal-error-tracking-id';
      const error = {
        details: {
          data: {
            reason: 'SOME_OTHER_ERROR',
            trackingId: trackingId,
          },
          trackingId: trackingId,
        },
      };

      Utils.getErrorDetails(error, 'someMethod', moduleName);

      expect(LoggerProxy.error).toHaveBeenCalledWith(
        `someMethod failed with reason: ${error.details.data.reason}`,
        {module: moduleName, method: 'someMethod', trackingId: trackingId}
      );
      expect(WebexRequest.getInstance().uploadLogs).toHaveBeenCalledWith({
        correlationId: trackingId,
      });
    });

    it('should handle null or undefined error object gracefully', () => {
      // This should throw an error because the function tries to access error.details
      expect(() => {
        Utils.getErrorDetails(null, methodName, moduleName);
      }).toThrow(TypeError);

      expect(() => {
        Utils.getErrorDetails(undefined, methodName, moduleName);
      }).toThrow(TypeError);
    });

    it('should handle error objects with unexpected structure', () => {
      const unexpectedError = {
        // No details property
        message: 'Unexpected error structure',
        code: 500,
      };

      const result = Utils.getErrorDetails(unexpectedError, methodName, moduleName);

      // Should use default error message when structure is unexpected
      expect(result).toEqual({
        error: new Error(`Error while performing ${methodName}`),
        reason: `Error while performing ${methodName}`,
      });

      // Should not throw when accessing properties with optional chaining
      expect(LoggerProxy.error).toHaveBeenCalledWith(
        `${methodName} failed with reason: Error while performing ${methodName}`,
        {module: moduleName, method: methodName, trackingId: undefined}
      );
    });

    it('should prioritize trackingId from the correct location when present in multiple places', () => {
      const detailsTrackingId = 'details-level-tracking-id';
      const dataTrackingId = 'data-level-tracking-id';

      const error = {
        details: {
          data: {
            reason: 'TEST_REASON',
            trackingId: dataTrackingId, // This should be used for uploadLogs
          },
          trackingId: detailsTrackingId, // This should be used for error logging
        },
      };

      Utils.getErrorDetails(error, methodName, moduleName);

      // Check if error logging uses the trackingId from the details level
      expect(LoggerProxy.error).toHaveBeenCalledWith(
        `${methodName} failed with reason: ${error.details.data.reason}`,
        {module: moduleName, method: methodName, trackingId: detailsTrackingId}
      );

      // Check if uploadLogs uses the trackingId from the details level
      expect(WebexRequest.getInstance().uploadLogs).toHaveBeenCalledWith({
        correlationId: detailsTrackingId,
      });
    });
  });

  describe('createErrDetailsObject', () => {
    it('preserves HTTP status and reads recovery codes from the original backend body', () => {
      const body = {error: {reason: 'INTERNAL_ERROR', reasonCode: '1037'}};
      const result = Utils.createErrDetailsObject({statusCode: 503, headers: {trackingid: 'request-id'}, body});
      expect(result.data).toEqual({status: 503, trackingId: 'request-id', msg: body});
      expect(result.data.msg).toBe(body);
      expect(Utils.normalizeRecoveryFailure({details: result.data})).toEqual({
        status: 503,
        reason: 'INTERNAL_ERROR',
        reasonCode: 1037,
        trackingId: 'request-id',
      });
    });
    it('should create error details object with correct parameters', () => {
      const errObj: WebexRequestPayload = {
        headers: {trackingid: 'test-tracking-id'},
        body: {message: 'Error message'},
      };

      const result = Utils.createErrDetailsObject(errObj);

      expect(result.code).toBe('Service.reqs.generic.failure');
      expect(result.data).toEqual({
        trackingId: 'test-tracking-id',
        msg: {message: 'Error message'},
      });
    });

    it('should handle missing data in error payload', () => {
      const errObj: WebexRequestPayload = {};

      const result = Utils.createErrDetailsObject(errObj);

      expect(result.code).toBe('Service.reqs.generic.failure');
      expect(result.data).toEqual({
        trackingId: undefined,
        msg: undefined,
      });
    });
  });

  describe('getStationLoginErrorData', () => {
    it('should return DUPLICATE_LOCATION message and fieldName for extension', () => {
      const failure = {data: {reason: 'DUPLICATE_LOCATION'}} as Failure;
      const result = Utils.getStationLoginErrorData(failure, LoginOption.EXTENSION);
      expect(result).toEqual({
        message: 'This extension is already in use',
        fieldName: LoginOption.EXTENSION,
      });
    });

    it('should return DUPLICATE_LOCATION message and fieldName for dial number', () => {
      const failure = {data: {reason: 'DUPLICATE_LOCATION'}} as Failure;
      const result = Utils.getStationLoginErrorData(failure, LoginOption.AGENT_DN);
      expect(result).toEqual({
        message:
          'Dial number is in use. Try a different one. For help, reach out to your administrator or support team.',
        fieldName: LoginOption.AGENT_DN,
      });
    });

    it('should return INVALID_DIAL_NUMBER message and fieldName', () => {
      const failure = {data: {reason: 'INVALID_DIAL_NUMBER'}} as Failure;
      const result = Utils.getStationLoginErrorData(failure, LoginOption.AGENT_DN);
      expect(result).toEqual({
        message:
          'Enter a valid dial number. For help, reach out to your administrator or support team.',
        fieldName: LoginOption.AGENT_DN,
      });
    });

    it('should return default message and fieldName for empty reason', () => {
      const failure = {data: {reason: ''}} as Failure;
      const result = Utils.getStationLoginErrorData(failure, LoginOption.EXTENSION);
      expect(result).toEqual({
        message: 'An error occurred while logging in to the station',
        fieldName: 'generic',
      });
    });

    it('should return default message and fieldName for missing reason', () => {
      const failure = {data: {}} as Failure;
      const result = Utils.getStationLoginErrorData(failure, LoginOption.EXTENSION);
      expect(result).toEqual({
        message: 'An error occurred while logging in to the station',
        fieldName: 'generic',
      });
    });

    it('should return default message and fieldName for unknown reason', () => {
      const failure = {data: {reason: 'UNKNOWN_REASON'}} as Failure;
      const result = Utils.getStationLoginErrorData(failure, LoginOption.EXTENSION);
      expect(result).toEqual({
        message: 'An error occurred while logging in to the station',
        fieldName: 'generic',
      });
    });
  });

  describe('getConsultedAgentId', () => {
    const currentAgentId = 'agent-123';

    it('should return consulted agent ID from consult media', () => {
      const media: any = {
        mainCall: {
          mType: 'mainCall',
          participants: [currentAgentId, 'customer-1'],
        },
        consultCall: {
          mType: 'consult',
          participants: [currentAgentId, 'agent-456'],
        },
      };

      const result = Utils.getConsultedAgentId(media, currentAgentId);
      expect(result).toBe('agent-456');
    });

    it('should return empty string when no consult media exists', () => {
      const media: any = {
        mainCall: {
          mType: 'mainCall',
          participants: [currentAgentId, 'customer-1'],
        },
      };

      const result = Utils.getConsultedAgentId(media, currentAgentId);
      expect(result).toBe('');
    });

    it('should return empty string when current agent is not in consult participants', () => {
      const media: any = {
        consultCall: {
          mType: 'consult',
          participants: ['other-agent-1', 'other-agent-2'],
        },
      };

      const result = Utils.getConsultedAgentId(media, currentAgentId);
      expect(result).toBe('');
    });

    it('should handle empty media object', () => {
      const result = Utils.getConsultedAgentId({}, currentAgentId);
      expect(result).toBe('');
    });

    it('should handle multiple media entries and find consult', () => {
      const media: any = {
        media1: {mType: 'mainCall', participants: [currentAgentId]},
        media2: {mType: 'hold', participants: []},
        media3: {mType: 'consult', participants: [currentAgentId, 'consulted-agent']},
      };

      const result = Utils.getConsultedAgentId(media, currentAgentId);
      expect(result).toBe('consulted-agent');
    });
  });

  describe('getDestAgentIdForCBT', () => {
    it('should return destination agent ID for CBT scenario', () => {
      const interaction: any = {
        participants: {
          'agent-uuid-123': {
            type: 'Agent',
            pType: 'dn',
            dn: '5551234567',
            id: 'agent-uuid-123',
          },
          'customer-1': {
            type: 'Customer',
            pType: 'Customer',
            id: 'customer-1',
          },
        },
      };
      const consultingAgent = '5551234567'; // Phone number, not in participants as key

      const result = Utils.getDestAgentIdForCBT(interaction, consultingAgent);
      expect(result).toBe('agent-uuid-123');
    });

    it('should return empty string when consultingAgent is in participants (non-CBT)', () => {
      const interaction: any = {
        participants: {
          'agent-123': {
            type: 'Agent',
            pType: 'Agent',
            id: 'agent-123',
          },
        },
      };
      const consultingAgent = 'agent-123'; // Exists as key in participants

      const result = Utils.getDestAgentIdForCBT(interaction, consultingAgent);
      expect(result).toBe('');
    });

    it('should return empty string when no matching dial number found', () => {
      const interaction: any = {
        participants: {
          'agent-uuid-123': {
            type: 'Agent',
            pType: 'dn',
            dn: '5559999999',
            id: 'agent-uuid-123',
          },
        },
      };
      const consultingAgent = '5551234567'; // Different number

      const result = Utils.getDestAgentIdForCBT(interaction, consultingAgent);
      expect(result).toBe('');
    });

    it('should return empty string when consultingAgent is empty', () => {
      const interaction: any = {
        participants: {
          'agent-uuid-123': {
            type: 'Agent',
            pType: 'dn',
            dn: '5551234567',
          },
        },
      };

      const result = Utils.getDestAgentIdForCBT(interaction, '');
      expect(result).toBe('');
    });

    it('should match only when participant type is dial number and type is Agent', () => {
      const interaction: any = {
        participants: {
          'participant-1': {
            type: 'Customer',
            pType: 'dn',
            dn: '5551234567',
          },
          'participant-2': {
            type: 'Agent',
            pType: 'Agent',
            dn: '5551234567',
          },
          'participant-3': {
            type: 'Agent',
            pType: 'dn',
            dn: '5551234567',
            id: 'correct-agent',
          },
        },
      };

      const result = Utils.getDestAgentIdForCBT(interaction, '5551234567');
      expect(result).toBe('participant-3');
    });

    it('should handle case-insensitive participant type comparison', () => {
      const interaction: any = {
        participants: {
          'agent-uuid': {
            type: 'Agent',
            pType: 'DN', // Uppercase (dial number)
            dn: '5551234567',
          },
        },
      };

      const result = Utils.getDestAgentIdForCBT(interaction, '5551234567');
      expect(result).toBe('agent-uuid');
    });
  });

  describe('calculateDestAgentId', () => {
    const currentAgentId = 'agent-123';

    it('should return destAgentIdCBT when found', () => {
      const interaction: any = {
        media: {
          consult: {
            mType: 'consult',
            participants: [currentAgentId, '5551234567'],
          },
        },
        participants: {
          'agent-uuid-456': {
            type: 'Agent',
            pType: 'dn',
            dn: '5551234567',
            id: 'agent-uuid-456',
          },
        },
      };

      const result = Utils.calculateDestAgentId(interaction, currentAgentId);
      expect(result).toBe('agent-uuid-456');
    });

    it('should return participant id for regular agent when not CBT', () => {
      const consultedAgentId = 'agent-456';
      const interaction: any = {
        media: {
          consult: {
            mType: 'consult',
            participants: [currentAgentId, consultedAgentId],
          },
        },
        participants: {
          [consultedAgentId]: {
            type: 'Agent',
            id: consultedAgentId,
          },
        },
      };

      const result = Utils.calculateDestAgentId(interaction, currentAgentId);
      expect(result).toBe(consultedAgentId);
    });

    it('should return epId for EpDn type participants', () => {
      const consultedAgentId = 'epdn-456';
      const interaction: any = {
        media: {
          consult: {
            mType: 'consult',
            participants: [currentAgentId, consultedAgentId],
          },
        },
        participants: {
          [consultedAgentId]: {
            type: 'EpDn',
            id: consultedAgentId,
            epId: 'entry-point-id-789',
          },
        },
      };

      const result = Utils.calculateDestAgentId(interaction, currentAgentId);
      expect(result).toBe('entry-point-id-789');
    });

    it('should return undefined when no consulting agent found', () => {
      const interaction: any = {
        media: {
          mainCall: {
            mType: 'mainCall',
            participants: [currentAgentId],
          },
        },
        participants: {},
      };

      const result = Utils.calculateDestAgentId(interaction, currentAgentId);
      expect(result).toBe('');
    });

    it('should handle CBT scenario when phone number is not a direct participant key', () => {
      const interaction: any = {
        media: {
          consult: {
            mType: 'consult',
            participants: [currentAgentId, '5551234567'], // Phone number in media
          },
        },
        participants: {
          // Note: '5551234567' is NOT a key - this is CBT
          'agent-uuid-cbt': {
            type: 'Agent',
            pType: 'dn',
            dn: '5551234567', // Found by matching DN
            id: 'agent-uuid-cbt',
          },
        },
      };

      const result = Utils.calculateDestAgentId(interaction, currentAgentId);
      expect(result).toBe('agent-uuid-cbt'); // Returns the CBT agent
    });
  });

  describe('calculateDestType', () => {
    const currentAgentId = 'current-agent-123';

    it('should return DIALNUMBER when pType is DN', () => {
      const interaction: any = {
        media: {
          consult: {
            mType: 'consult',
            participants: [currentAgentId, 'dest-agent-456'],
          },
        },
        participants: {
          [currentAgentId]: {type: 'Agent', pType: 'Agent'},
          'dest-agent-456': {type: 'Agent', pType: 'DN', id: 'dest-agent-456'},
        },
      };

      const result = Utils.calculateDestType(interaction, currentAgentId);
      expect(result).toBe('dialNumber');
    });

    it('should return ENTRYPOINT when pType is EP-DN', () => {
      const interaction: any = {
        media: {
          consult: {
            mType: 'consult',
            participants: [currentAgentId, 'dest-agent-456'],
          },
        },
        participants: {
          [currentAgentId]: {type: 'Agent', pType: 'Agent'},
          'dest-agent-456': {type: 'Agent', pType: 'EP-DN', id: 'dest-agent-456'},
        },
      };

      const result = Utils.calculateDestType(interaction, currentAgentId);
      expect(result).toBe('entryPoint');
    });

    it('should return lowercase pType for other types', () => {
      const interaction: any = {
        media: {
          consult: {
            mType: 'consult',
            participants: [currentAgentId, 'dest-agent-456'],
          },
        },
        participants: {
          [currentAgentId]: {type: 'Agent', pType: 'Agent'},
          'dest-agent-456': {type: 'Agent', pType: 'Agent', id: 'dest-agent-456'},
        },
      };

      const result = Utils.calculateDestType(interaction, currentAgentId);
      expect(result).toBe('agent');
    });

    it('should return agent when no destination agent found', () => {
      const interaction: any = {
        media: {},
        participants: {
          [currentAgentId]: {type: 'Agent', pType: 'Agent'},
        },
      };

      const result = Utils.calculateDestType(interaction, currentAgentId);
      expect(result).toBe('agent');
    });
  });

  describe('buildConsultConferenceParamData', () => {
    it('maps entryPoint destinationType correctly', () => {
      const result = Utils.buildConsultConferenceParamData(
        {
          agentId: 'agent1',
          destinationType: 'entryPoint',
          destAgentId: 'ep123',
        },
        'interaction123'
      );

      expect(result).toEqual({
        interactionId: 'interaction123',
        data: {
          agentId: 'agent1',
          to: 'ep123',
          destinationType: 'entryPoint',
        },
      });
    });

    it('maps EP-DN/EP_DN destinationType variants to entryPoint', () => {
      const hyphenResult = Utils.buildConsultConferenceParamData(
        {
          agentId: 'agent1',
          destinationType: 'EP-DN',
          destAgentId: 'ep123',
        },
        'interaction123'
      );
      const underscoreResult = Utils.buildConsultConferenceParamData(
        {
          agentId: 'agent1',
          destinationType: 'EP_DN',
          destAgentId: 'ep123',
        },
        'interaction123'
      );

      expect(hyphenResult.data.destinationType).toBe('entryPoint');
      expect(underscoreResult.data.destinationType).toBe('entryPoint');
    });
  });

  describe('getDestAgentIdForCBT', () => {
    it('should return destination agent ID for CBT scenario', () => {
      const interaction: any = {
        participants: {
          'agent-uuid-123': {
            type: 'Agent',
            pType: 'dn',
            dn: '5551234567',
            id: 'agent-uuid-123',
          },
          'customer-1': {
            type: 'Customer',
            pType: 'Customer',
            id: 'customer-1',
          },
        },
      };
      const consultingAgent = '5551234567'; // Phone number, not in participants as key

      const result = Utils.getDestAgentIdForCBT(interaction, consultingAgent);
      expect(result).toBe('agent-uuid-123');
    });

    it('should return empty string when consultingAgent is in participants (non-CBT)', () => {
      const interaction: any = {
        participants: {
          'agent-123': {
            type: 'Agent',
            pType: 'Agent',
            id: 'agent-123',
          },
        },
      };
      const consultingAgent = 'agent-123'; // Exists as key in participants

      const result = Utils.getDestAgentIdForCBT(interaction, consultingAgent);
      expect(result).toBe('');
    });

    it('should return empty string when no matching dial number found', () => {
      const interaction: any = {
        participants: {
          'agent-uuid-123': {
            type: 'Agent',
            pType: 'dn',
            dn: '5559999999',
            id: 'agent-uuid-123',
          },
        },
      };
      const consultingAgent = '5551234567'; // Different number

      const result = Utils.getDestAgentIdForCBT(interaction, consultingAgent);
      expect(result).toBe('');
    });

    it('should return empty string when consultingAgent is empty', () => {
      const interaction: any = {
        participants: {
          'agent-uuid-123': {
            type: 'Agent',
            pType: 'dn',
            dn: '5551234567',
          },
        },
      };

      const result = Utils.getDestAgentIdForCBT(interaction, '');
      expect(result).toBe('');
    });

    it('should match only when participant type is dial number and type is Agent', () => {
      const interaction: any = {
        participants: {
          'participant-1': {
            type: 'Customer',
            pType: 'dn',
            dn: '5551234567',
          },
          'participant-2': {
            type: 'Agent',
            pType: 'Agent',
            dn: '5551234567',
          },
          'participant-3': {
            type: 'Agent',
            pType: 'dn',
            dn: '5551234567',
            id: 'correct-agent',
          },
        },
      };

      const result = Utils.getDestAgentIdForCBT(interaction, '5551234567');
      expect(result).toBe('participant-3');
    });

    it('should handle case-insensitive participant type comparison', () => {
      const interaction: any = {
        participants: {
          'agent-uuid': {
            type: 'Agent',
            pType: 'DN', // Uppercase (dial number)
            dn: '5551234567',
          },
        },
      };

      const result = Utils.getDestAgentIdForCBT(interaction, '5551234567');
      expect(result).toBe('agent-uuid');
    });
  });

  describe('calculateDestAgentId', () => {
    const currentAgentId = 'agent-123';

    it('should return destAgentIdCBT when found', () => {
      const interaction: any = {
        media: {
          consult: {
            mType: 'consult',
            participants: [currentAgentId, '5551234567'],
          },
        },
        participants: {
          'agent-uuid-456': {
            type: 'Agent',
            pType: 'dn',
            dn: '5551234567',
            id: 'agent-uuid-456',
          },
        },
      };

      const result = Utils.calculateDestAgentId(interaction, currentAgentId);
      expect(result).toBe('agent-uuid-456');
    });

    it('should return participant id for regular agent when not CBT', () => {
      const consultedAgentId = 'agent-456';
      const interaction: any = {
        media: {
          consult: {
            mType: 'consult',
            participants: [currentAgentId, consultedAgentId],
          },
        },
        participants: {
          [consultedAgentId]: {
            type: 'Agent',
            id: consultedAgentId,
          },
        },
      };

      const result = Utils.calculateDestAgentId(interaction, currentAgentId);
      expect(result).toBe(consultedAgentId);
    });

    it('should return epId for EpDn type participants', () => {
      const consultedAgentId = 'epdn-456';
      const interaction: any = {
        media: {
          consult: {
            mType: 'consult',
            participants: [currentAgentId, consultedAgentId],
          },
        },
        participants: {
          [consultedAgentId]: {
            type: 'EpDn',
            id: consultedAgentId,
            epId: 'entry-point-id-789',
          },
        },
      };

      const result = Utils.calculateDestAgentId(interaction, currentAgentId);
      expect(result).toBe('entry-point-id-789');
    });

    it('should return undefined when no consulting agent found', () => {
      const interaction: any = {
        media: {
          mainCall: {
            mType: 'mainCall',
            participants: [currentAgentId],
          },
        },
        participants: {},
      };

      const result = Utils.calculateDestAgentId(interaction, currentAgentId);
      expect(result).toBe('');
    });

    it('should handle CBT scenario when phone number is not a direct participant key', () => {
      const interaction: any = {
        media: {
          consult: {
            mType: 'consult',
            participants: [currentAgentId, '5551234567'], // Phone number in media
          },
        },
        participants: {
          // Note: '5551234567' is NOT a key - this is CBT
          'agent-uuid-cbt': {
            type: 'Agent',
            pType: 'dn',
            dn: '5551234567', // Found by matching DN
            id: 'agent-uuid-cbt',
          },
        },
      };

      const result = Utils.calculateDestAgentId(interaction, currentAgentId);
      expect(result).toBe('agent-uuid-cbt'); // Returns the CBT agent
    });
  });

  describe('isValidDialNumber', () => {
    const anyFormatEntry = {
      name: 'Any Format',
      prefix: '',
      regex: '([0-9a-zA-Z]+[-._])*[0-9a-zA-Z]+',
      strippedChars: '( )-',
    };

    const usOnlyEntry = {
      name: 'US',
      prefix: '1',
      regex: '1[0-9]{3}[2-9][0-9]{6}([,]{1,10}[0-9]+){0,1}',
      strippedChars: '( )-',
    };

    describe('with multiple dial plan entries (Any Format + US)', () => {
      const dialPlanEntries = [anyFormatEntry, usOnlyEntry];

      it('should return true for a valid US phone number', () => {
        const result = Utils.isValidDialNumber('12223334567', dialPlanEntries);
        expect(result).toBe(true);
      });

      it('should return true for a UK phone number', () => {
        const result = Utils.isValidDialNumber('+442030484377', dialPlanEntries);
        expect(result).toBe(true);
      });

      it('should return true for a European number', () => {
        const result = Utils.isValidDialNumber('6955577166', dialPlanEntries);
        expect(result).toBe(true);
      });
    });

    describe('with US-only dial plan entry', () => {
      const dialPlanEntries = [usOnlyEntry];

      it('should return true for a valid US phone number', () => {
        const result = Utils.isValidDialNumber('12223334567', dialPlanEntries);
        expect(result).toBe(true);
      });

      it('should return false for a UK phone number', () => {
        const result = Utils.isValidDialNumber('+442030484377', dialPlanEntries);
        expect(result).toBe(false);
      });

      it('should return false for an invalid US number format', () => {
        const result = Utils.isValidDialNumber('1234567890', dialPlanEntries);
        expect(result).toBe(false);
      });
    });

    describe('with empty dial plan entries (defers to server)', () => {
      it('should return true for any dial number', () => {
        expect(Utils.isValidDialNumber('12223334567', [])).toBe(true);
      });

      it('should return true for a UK phone number', () => {
        expect(Utils.isValidDialNumber('+442030484377', [])).toBe(true);
      });

      it('should return true for a European number', () => {
        expect(Utils.isValidDialNumber('6955577166', [])).toBe(true);
      });
    });

    describe('strippedChars handling', () => {
      it('should strip characters before regex matching', () => {
        const strictEntry = {
          name: 'Digits Only',
          prefix: '',
          regex: '^[0-9]{10,15}$',
          strippedChars: '( )-+',
        };
        const result = Utils.isValidDialNumber('+44 (203) 048-4377', [strictEntry]);
        expect(result).toBe(true);
      });

      it('should handle entries with no strippedChars', () => {
        const noStripEntry = {
          name: 'No Strip',
          prefix: '',
          regex: '^[0-9]+$',
          strippedChars: '',
        };
        expect(Utils.isValidDialNumber('12345', [noStripEntry])).toBe(true);
        expect(Utils.isValidDialNumber('+12345', [noStripEntry])).toBe(false);
      });
    });

    describe('empty or undefined dial number', () => {
      it('should return false and log warning for undefined dial number', () => {
        const result = Utils.isValidDialNumber(undefined as any, [anyFormatEntry]);
        expect(result).toBe(false);
        expect(LoggerProxy.warn).toHaveBeenCalledWith(
          'Dial number is empty or undefined.',
          expect.objectContaining({module: 'Utils', method: 'isValidDialNumber'})
        );
      });

      it('should return false and log warning for empty string dial number', () => {
        const result = Utils.isValidDialNumber('', [anyFormatEntry]);
        expect(result).toBe(false);
        expect(LoggerProxy.warn).toHaveBeenCalledWith(
          'Dial number is empty or undefined.',
          expect.objectContaining({module: 'Utils', method: 'isValidDialNumber'})
        );
      });
    });

    describe('invalid regex handling', () => {
      it('should return false and log warning for invalid regex pattern', () => {
        const badEntry = {
          name: 'Bad Regex',
          prefix: '',
          regex: '[invalid(',
          strippedChars: '',
        };
        const result = Utils.isValidDialNumber('12345', [badEntry]);
        expect(result).toBe(false);
        expect(LoggerProxy.warn).toHaveBeenCalledWith(
          expect.stringContaining('Failed to validate dial number against entry "Bad Regex"'),
          expect.objectContaining({module: 'Utils', method: 'isValidDialNumber'})
        );
      });
    });
  });

  describe('stripDialPlanChars', () => {
    it('should remove specified characters from input', () => {
      expect(Utils.stripDialPlanChars('+44 (203) 048-4377', '( )-+')).toBe('442030484377');
    });

    it('should return input unchanged when strippedChars is empty', () => {
      expect(Utils.stripDialPlanChars('+442030484377', '')).toBe('+442030484377');
    });

    it('should return input unchanged when strippedChars is null/undefined', () => {
      expect(Utils.stripDialPlanChars('12345', null as any)).toBe('12345');
      expect(Utils.stripDialPlanChars('12345', undefined as any)).toBe('12345');
    });
  });

  describe('isTypedFrame', () => {
    it('returns true for an object with a string type field', () => {
      expect(Utils.isTypedFrame({type: 'Welcome'})).toBe(true);
    });

    it('returns false for null', () => {
      expect(Utils.isTypedFrame(null)).toBe(false);
    });

    it('returns false for a non-object primitive', () => {
      expect(Utils.isTypedFrame('string')).toBe(false);
    });

    it('returns false for an object without a type field', () => {
      expect(Utils.isTypedFrame({keepalive: 'true'})).toBe(false);
    });

    it('returns false for an object with a non-string type field', () => {
      expect(Utils.isTypedFrame({type: 123})).toBe(false);
    });

    it('returns false for an array (which isRecord accepts but isTypedFrame rejects)', () => {
      expect(Utils.isTypedFrame(['x'])).toBe(false);
    });

    it('returns false for an object with an empty-string type field', () => {
      expect(Utils.isTypedFrame({type: ''})).toBe(false);
    });
  });

  describe('isAllowedUrlHost', () => {
    it('returns true when the hostname exactly matches an allowed domain', () => {
      expect(Utils.isAllowedUrlHost('wss://cisco.com', ['cisco.com'])).toBe(true);
    });

    it('returns true when the hostname is a subdomain of an allowed domain', () => {
      expect(Utils.isAllowedUrlHost('wss://notifs.wxcc-us1.cisco.com', ['cisco.com'])).toBe(true);
    });

    it('returns false when the hostname is not in the allowed domains list', () => {
      expect(Utils.isAllowedUrlHost('wss://evil.attacker.com', ['cisco.com'])).toBe(false);
    });

    it('returns false for an unparsable url', () => {
      expect(Utils.isAllowedUrlHost('not-a-url', ['cisco.com'])).toBe(false);
    });

    it('returns false for a null/undefined url', () => {
      expect(Utils.isAllowedUrlHost(null as any, ['cisco.com'])).toBe(false);
      expect(Utils.isAllowedUrlHost(undefined as any, ['cisco.com'])).toBe(false);
    });
  });

  describe('sanitizeForObservability', () => {
    it('returns an empty string for non-string input', () => {
      expect(Utils.sanitizeForObservability(undefined)).toBe('');
      expect(Utils.sanitizeForObservability(null)).toBe('');
      expect(Utils.sanitizeForObservability(42)).toBe('');
      expect(Utils.sanitizeForObservability({})).toBe('');
    });

    it('leaves a legitimate value effectively unchanged', () => {
      expect(Utils.sanitizeForObservability('AGENT_LOGOUT')).toBe('AGENT_LOGOUT');
    });

    it('strips CR/LF to block log-line injection', () => {
      expect(Utils.sanitizeForObservability('ok\r\nINJECTED fake log line')).toBe(
        'okINJECTED fake log line'
      );
    });

    it('strips other control characters', () => {
      expect(Utils.sanitizeForObservability('a\x00b\x1f\x7fc')).toBe('abc');
    });

    it('caps the length at 200 characters', () => {
      expect(Utils.sanitizeForObservability('x'.repeat(500))).toHaveLength(200);
    });
  });
});
