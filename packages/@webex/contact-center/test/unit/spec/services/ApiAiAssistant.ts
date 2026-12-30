import ApiAIAssistant from '../../../../src/services/ApiAiAssistant';
import MetricsManager from '../../../../src/metrics/MetricsManager';
import {METRIC_EVENT_NAMES} from '../../../../src/metrics/constants';
import LoggerProxy from '../../../../src/logger-proxy';
import WebexRequest from '../../../../src/services/core/WebexRequest';
import {
  HTTP_METHODS,
  RealTimeAssistanceUserActionId,
  WELLNESS_BREAK_USER_ACTIONS,
  WebexSDK,
} from '../../../../src/types';

jest.mock('../../../../src/metrics/MetricsManager', () => ({
  __esModule: true,
  default: {
    getInstance: jest.fn(),
  },
}));
jest.mock('../../../../src/logger-proxy', () => ({
  __esModule: true,
  default: {
    log: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    trace: jest.fn(),
    debug: jest.fn(),
  },
}));
jest.mock('../../../../src/services/core/WebexRequest', () => ({
  __esModule: true,
  default: {
    getInstance: jest.fn(),
  },
}));
jest.mock('../../../../src/services/core/Utils', () => ({
  __esModule: true,
  getErrorDetails: jest.fn((error: any, methodName: string, moduleName: string) => {
    const LoggerProxyMock = require('../../../../src/logger-proxy').default;
    const reason = error?.details?.data?.reason ?? `Error while performing ${methodName}`;
    const detailedError = new Error(reason) as Error & {data?: Record<string, unknown>};

    detailedError.data = {};
    LoggerProxyMock.error(`${methodName} failed with reason: ${reason}`, {
      module: moduleName,
      method: methodName,
    });

    return {error: detailedError, reason};
  }),
}));

describe('ApiAIAssistant', () => {
  let apiAIAssistant: ApiAIAssistant;
  let mockWebex: WebexSDK;
  let mockMetricsManager: jest.Mocked<MetricsManager>;
  let mockUploadLogs: jest.Mock;
  let wellnessContext: {
    isWellnessBreakEnabled: boolean;
    agentId?: string;
    agentSessionId?: string;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockUploadLogs = jest.fn();

    mockWebex = {
      credentials: {
        getOrgId: jest.fn().mockReturnValue('test-org-id'),
      },
      request: jest.fn(),
      internal: {
        services: {
          get: jest.fn((name) => name === 'wcc-api-gateway' ? 'https://api.wxcc-us1.cisco.com' : undefined),
        },
        newMetrics: {
          submitBehavioralEvent: jest.fn(),
          submitOperationalEvent: jest.fn(),
          submitBusinessEvent: jest.fn(),
        },
      },
      ready: true,
      once: jest.fn(),
    } as unknown as WebexSDK;

    jest.spyOn(WebexRequest, 'getInstance').mockReturnValue({
      request: mockWebex.request,
      uploadLogs: mockUploadLogs,
    } as any);

    mockMetricsManager = {
      trackEvent: jest.fn(),
      timeEvent: jest.fn(),
    } as unknown as jest.Mocked<MetricsManager>;
    (MetricsManager.getInstance as jest.Mock).mockReturnValue(mockMetricsManager);

    wellnessContext = {isWellnessBreakEnabled: false, agentId: 'test-agent-id'};
    apiAIAssistant = new ApiAIAssistant(mockWebex, () => wellnessContext);
  });

  it('sends a summary request and resolves it from the matching RTD event', async () => {
    (mockWebex.request as jest.Mock).mockResolvedValue({body: {accepted: true}});

    const request = apiAIAssistant.requestAndWaitForRtd({
      correlationId: 'conversation-1',
      rtdEventType: 'POST_CALL_SUMMARY',
      timeoutMs: 15000,
      createTimeoutError: () => new Error('TIMEOUT'),
      agentId: 'agent-1',
      interactionId: 'interaction-1',
      eventType: 'CTI_EVENT' as any,
      eventName: 'GET_POST_CALL_SUMMARY' as any,
      eventMetaData: {conversationId: 'conversation-1'},
      timeout: 15000,
    });

    await Promise.resolve();
    expect(apiAIAssistant.resolveFromRtdEvent('POST_CALL_SUMMARY', 'conversation-1', {summary: 'ready'})).toBe(
      'resolved'
    );
    await expect(request).resolves.toEqual({summary: 'ready'});
    expect(mockWebex.request).toHaveBeenCalledTimes(1);
    const requestBody = (mockWebex.request as jest.Mock).mock.calls[0][0].body;

    expect(requestBody.publishTimestamp).toEqual(expect.any(Number));
    expect(requestBody.eventDetails.data).toMatchObject({
      conversationId: 'conversation-1',
      interactionId: 'interaction-1',
      actionTimeStamp: expect.any(String),
    });
  });

  it('rejects an RTD request when its timeout expires', async () => {
    jest.useFakeTimers();
    (mockWebex.request as jest.Mock).mockResolvedValue({body: {accepted: true}});
    const request = apiAIAssistant.requestAndWaitForRtd({
      correlationId: 'conversation-1',
      rtdEventType: 'POST_CALL_SUMMARY',
      timeoutMs: 15000,
      createTimeoutError: () => new Error('TIMEOUT'),
      agentId: 'agent-1',
      interactionId: 'interaction-1',
      eventType: 'CTI_EVENT' as any,
      eventName: 'GET_POST_CALL_SUMMARY' as any,
    });

    jest.advanceTimersByTime(15000);
    await expect(request).rejects.toThrow('TIMEOUT');
    jest.useRealTimers();
  });

  it('removes the pending RTD request when the HTTP request fails', async () => {
    const error = new Error('HTTP_FAILED');
    (mockWebex.request as jest.Mock).mockRejectedValue(error);

    const request = apiAIAssistant.requestAndWaitForRtd({
      correlationId: 'conversation-1',
      rtdEventType: 'POST_CALL_SUMMARY',
      timeoutMs: 15000,
      createTimeoutError: () => new Error('TIMEOUT'),
      agentId: 'agent-1',
      interactionId: 'interaction-1',
      eventType: 'CTI_EVENT' as any,
      eventName: 'GET_POST_CALL_SUMMARY' as any,
    });

    await expect(request).rejects.toBeInstanceOf(Error);
    expect(apiAIAssistant.resolveFromRtdEvent('POST_CALL_SUMMARY', 'conversation-1', {})).toBe(
      'not-found'
    );
  });

  it('keeps a new RTD request when the previous session request fails late', async () => {
    let rejectOldRequest: (error: Error) => void;
    (mockWebex.request as jest.Mock)
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectOldRequest = reject;
          })
      )
      .mockResolvedValueOnce({body: {accepted: true}});
    const options = {
      correlationId: 'conversation-1',
      rtdEventType: 'POST_CALL_SUMMARY',
      timeoutMs: 15000,
      createTimeoutError: () => new Error('TIMEOUT'),
      agentId: 'agent-1',
      interactionId: 'interaction-1',
      eventType: 'CTI_EVENT' as any,
      eventName: 'GET_POST_CALL_SUMMARY' as any,
    };
    const oldRequest = apiAIAssistant.requestAndWaitForRtd(options);
    await Promise.resolve();
    apiAIAssistant.clearAllRtdRequests();
    await expect(oldRequest).rejects.toThrow('RTD request cleared');

    const newRequest = apiAIAssistant.requestAndWaitForRtd(options);
    rejectOldRequest(new Error('HTTP_FAILED'));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(apiAIAssistant.resolveFromRtdEvent('POST_CALL_SUMMARY', 'conversation-1', {})).toBe(
      'resolved'
    );
    await expect(newRequest).resolves.toEqual({});
  });


  it('sendEvent does not include eventMetaData in the INFO log to avoid leaking sensitive context', async () => {
    (mockWebex.request as jest.Mock).mockResolvedValue({body: {ok: true}});

    await apiAIAssistant.sendEvent(
      'test-agent-id',
      'interaction-1',
      'CUSTOM_EVENT' as any,
      'GET_SUGGESTIONS' as any,
      {context: 'sensitive patient information'}
    );

    const infoCalls = (LoggerProxy.info as jest.Mock).mock.calls;
    const sendEventLog = infoCalls.find(([msg]: [string]) => msg === 'Sending event');
    expect(sendEventLog).toBeDefined();
    const loggedData = sendEventLog![1].data;
    expect(loggedData).not.toHaveProperty('eventMetaData');
  });

  it('getRealTimeAssistance truncates context to 500 characters before forwarding to the AI backend', async () => {
    apiAIAssistant.setAIFeatureFlags({suggestedResponses: {enable: true}} as any);
    const sendEventSpy = jest.spyOn(apiAIAssistant, 'sendEvent').mockResolvedValue({ok: true});
    const longContext = 'x'.repeat(600);

    await apiAIAssistant.getRealTimeAssistance({
      agentId: 'test-agent-id',
      interactionId: 'interaction-1',
      context: longContext,
    });

    const eventMetaData = sendEventSpy.mock.calls[0][4] as {context: string} | undefined;
    expect(eventMetaData).toBeDefined();
    expect(eventMetaData!.context).toHaveLength(500);
  });

  it('should send transcript start event successfully', async () => {
    (mockWebex.request as jest.Mock).mockResolvedValue({body: {ok: true}});

    const result = await apiAIAssistant.sendEvent(
      'test-agent-id',
      'interaction-1',
      'CUSTOM_EVENT',
      'GET_TRANSCRIPTS',
      {action: 'START', actionTimeStamp: 'caller-supplied'}
    );

    expect(mockWebex.request).toHaveBeenCalledTimes(1);
    const requestArgs = (mockWebex.request as jest.Mock).mock.calls[0][0];

    expect(requestArgs.uri).toBe('https://api-ai-assistant.produs1.ciscoccservice.com/event');
    expect(requestArgs.method).toBe(HTTP_METHODS.POST);
    expect(requestArgs.addAuthHeader).toBe(true);
    expect(requestArgs.body.agentId).toBe('test-agent-id');
    expect(requestArgs.body.orgId).toBe('test-org-id');
    expect(requestArgs.body.eventType).toBe('CUSTOM_EVENT');
    expect(requestArgs.body.eventName).toBe('GET_TRANSCRIPTS');
    expect(requestArgs.body.eventDetails.data.interactionId).toBe('interaction-1');
    expect(requestArgs.body.eventDetails.data.action).toBe('START');
    expect(requestArgs.body.eventDetails.data.actionTimeStamp).toEqual(expect.any(String));
    expect(requestArgs.body.eventDetails.data.actionTimeStamp).not.toBe('caller-supplied');
    expect(result).toEqual({ok: true});
  });

  it('should fetch historic transcripts with mapped base URL', async () => {
    const responseBody = {interactionId: 'interaction-1', data: []};
    (mockWebex.request as jest.Mock).mockResolvedValue({body: responseBody});
    apiAIAssistant.setAIFeatureFlags({realtimeTranscripts: {enable: true}} as any);

    const result = await apiAIAssistant.fetchHistoricTranscripts('test-agent-id', 'interaction-1');

    expect(mockWebex.request).toHaveBeenCalledWith({
      uri: 'https://api-ai-assistant.produs1.ciscoccservice.com/transcripts/list',
      method: HTTP_METHODS.POST,
      addAuthHeader: true,
      body: {
        agentId: 'test-agent-id',
        orgId: 'test-org-id',
        interactionId: 'interaction-1',
      },
    });
    expect(result).toEqual(responseBody as any);
  });

  it('rejects an invalid agentId/interactionId and does not call webex.request', async () => {
    apiAIAssistant.setAIFeatureFlags({realtimeTranscripts: {enable: true}} as any);

    await expect(
      apiAIAssistant.fetchHistoricTranscripts('', 'interaction-1')
    ).rejects.toBeDefined();
    await expect(
      apiAIAssistant.fetchHistoricTranscripts('test-agent-id', 'bad id!')
    ).rejects.toBeDefined();

    expect(mockWebex.request).not.toHaveBeenCalled();
  });

  it('should request real-time assistance without extra context using sendEvent', async () => {
    const sendEventSpy = jest.spyOn(apiAIAssistant, 'sendEvent').mockResolvedValue({ok: true});
    apiAIAssistant.setAIFeatureFlags({suggestedResponses: {enable: true}} as any);

    const result = await apiAIAssistant.getRealTimeAssistance({
      agentId: 'test-agent-id',
      interactionId: 'interaction-1',
    });

    expect(sendEventSpy).toHaveBeenCalledTimes(1);
    const [agentId, interactionId, eventType, eventName, metadata, languageCode, trackingId] =
      sendEventSpy.mock.calls[0];

    expect(agentId).toBe('test-agent-id');
    expect(interactionId).toBe('interaction-1');
    expect(eventType).toBe('CUSTOM_EVENT');
    expect(eventName).toBe('GET_SUGGESTIONS');
    expect(metadata).toBeUndefined();
    expect(languageCode).toBe('en');
    expect(typeof trackingId).toBe('string');
    expect(trackingId.startsWith('WX_CC_SDK_')).toBe(true);
    expect(result).toEqual({ok: true});
  });

  it('should request real-time assistance with extra context using sendEvent', async () => {
    const sendEventSpy = jest.spyOn(apiAIAssistant, 'sendEvent').mockResolvedValue({ok: true});
    apiAIAssistant.setAIFeatureFlags({suggestedResponses: {enable: true}} as any);

    const result = await apiAIAssistant.getRealTimeAssistance({
      agentId: 'test-agent-id',
      interactionId: 'interaction-1',
      context: 'Need assistance with credit card payment due date',
    });

    expect(sendEventSpy).toHaveBeenCalledTimes(1);
    const [agentId, interactionId, eventType, eventName, metadata, languageCode, trackingId] =
      sendEventSpy.mock.calls[0];

    expect(agentId).toBe('test-agent-id');
    expect(interactionId).toBe('interaction-1');
    expect(eventType).toBe('CUSTOM_EVENT');
    expect(eventName).toBe('ADD_SUGGESTIONS_EXTRA_CONTEXT');
    expect(metadata).toEqual({context: 'Need assistance with credit card payment due date'});
    expect(languageCode).toBe('en');
    expect(typeof trackingId).toBe('string');
    expect(trackingId.startsWith('WX_CC_SDK_')).toBe(true);
    expect(result).toEqual({ok: true});
  });

  it('should not include free-text context in the real-time assistance success metric', async () => {
    const context = 'Need assistance with credit card payment due date';
    const sendEventSpy = jest.spyOn(apiAIAssistant, 'sendEvent').mockResolvedValue({ok: true});
    apiAIAssistant.setAIFeatureFlags({suggestedResponses: {enable: true}} as any);

    await apiAIAssistant.getRealTimeAssistance({
      agentId: 'test-agent-id',
      interactionId: 'interaction-1',
      context,
    });

    expect(mockMetricsManager.trackEvent).toHaveBeenCalledWith(
      METRIC_EVENT_NAMES.AI_ASSISTANT_GET_REAL_TIME_ASSISTANCE_SUCCESS,
      {
        agentId: 'test-agent-id',
        orgId: 'test-org-id',
        interactionId: 'interaction-1',
        eventName: 'ADD_SUGGESTIONS_EXTRA_CONTEXT',
        trackingId: expect.stringMatching(/^WX_CC_SDK_/),
      },
      ['operational']
    );
    expect(JSON.stringify(mockMetricsManager.trackEvent.mock.calls)).not.toContain('credit card');
    expect(sendEventSpy.mock.calls[0][4]).toEqual({context});
  });

  it('should treat whitespace-only context as GET_SUGGESTIONS', async () => {
    const sendEventSpy = jest.spyOn(apiAIAssistant, 'sendEvent').mockResolvedValue({ok: true});
    apiAIAssistant.setAIFeatureFlags({suggestedResponses: {enable: true}} as any);

    const result = await apiAIAssistant.getRealTimeAssistance({
      agentId: 'test-agent-id',
      interactionId: 'interaction-1',
      context: '   ',
    });

    expect(sendEventSpy).toHaveBeenCalledTimes(1);
    const [agentId, interactionId, eventType, eventName, metadata, languageCode, trackingId] =
      sendEventSpy.mock.calls[0];

    expect(agentId).toBe('test-agent-id');
    expect(interactionId).toBe('interaction-1');
    expect(eventType).toBe('CUSTOM_EVENT');
    expect(eventName).toBe('GET_SUGGESTIONS');
    expect(metadata).toEqual({context: ''});
    expect(languageCode).toBe('en');
    expect(typeof trackingId).toBe('string');
    expect(trackingId.startsWith('WX_CC_SDK_')).toBe(true);
    expect(result).toEqual({ok: true});
  });

  [
    RealTimeAssistanceUserActionId.LIKE,
    RealTimeAssistanceUserActionId.DISLIKE,
    RealTimeAssistanceUserActionId.COPY,
  ].forEach((actionId) => {
    it(`should send real-time assistance user action for ${actionId}`, async () => {
      (mockWebex.request as jest.Mock).mockResolvedValue({body: {ok: true}});
      apiAIAssistant.setAIFeatureFlags({suggestedResponses: {enable: true}} as any);

      const result = await apiAIAssistant.sendRealTimeAssistanceUserAction({
        agentId: 'test-agent-id',
        interactionId: 'interaction-1',
        adaptiveCardId: 'adaptive-card-1',
        actionId,
      });

      expect(mockWebex.request).toHaveBeenCalledTimes(1);
      const requestArgs = (mockWebex.request as jest.Mock).mock.calls[0][0];
      const eventData = requestArgs.body.eventDetails.data;

      expect(requestArgs.uri).toBe('https://api-ai-assistant.produs1.ciscoccservice.com/event');
      expect(requestArgs.method).toBe(HTTP_METHODS.POST);
      expect(requestArgs.addAuthHeader).toBe(true);
      expect(requestArgs.body.agentId).toBe('test-agent-id');
      expect(requestArgs.body.orgId).toBe('test-org-id');
      expect(requestArgs.body.eventType).toBe('CUSTOM_EVENT');
      expect(requestArgs.body.eventName).toBe('SUGGESTED_RESPONSES_USER_ACTION');
      expect(eventData.interactionId).toBe('interaction-1');
      expect(eventData.adaptiveCardId).toBe('adaptive-card-1');
      expect(eventData.userAction.actionType).toBe('Action.Submit');
      expect(eventData.userAction.actionId).toBe(actionId);
      expect(eventData.languageCode).toBe('en');
      expect(typeof eventData.actionTimeStamp).toBe('string');
      expect(eventData.trackingId.startsWith('WX_CC_SDK_')).toBe(true);
      expect(result).toEqual({ok: true});
    });
  });

  it.each(['', '/'])('reads the discovered AI service ending in "%s" after routing changes', (suffix) => {
    let region = 'loadus1';
    (mockWebex.internal.services.get as jest.Mock).mockImplementation((name) =>
      name === 'api-ai-assistant' ? `https://api-ai-assistant.${region}.ciscoccservice.com${suffix}` : undefined
    );
    expect(apiAIAssistant['getBaseUrl']()).toBe('https://api-ai-assistant.loadus1.ciscoccservice.com');
    region = 'loadus2';
    expect(apiAIAssistant['getBaseUrl']()).toBe('https://api-ai-assistant.loadus2.ciscoccservice.com');
  });

  it('should fail when base URL mapping is not available', async () => {
    (mockWebex.internal.services.get as jest.Mock).mockImplementation((name) =>
      name === 'wcc-api-gateway' ? 'https://unknown-host.invalid' : undefined
    );

    let failed = false;
    try {
      await apiAIAssistant.sendEvent(
        'test-agent-id',
        'interaction-1',
        'CUSTOM_EVENT',
        'GET_TRANSCRIPTS',
        {action: 'STOP'}
      );
    } catch (_error) {
      failed = true;
    }

    expect(failed).toBe(true);
    expect(LoggerProxy.error).toHaveBeenCalled();
  });

  it('should fail when realtime transcripts feature is disabled', async () => {
    apiAIAssistant.setAIFeatureFlags({realtimeTranscripts: {enable: false}} as any);
    let errorMessage = '';

    try {
      await apiAIAssistant.fetchHistoricTranscripts('test-agent-id', 'interaction-1');
    } catch (error) {
      errorMessage = (error as Error)?.message || '';
    }

    expect(errorMessage).toBe('Error while performing fetchHistoricTranscripts');
  });

  it('should fail when real-time assistance feature is disabled', async () => {
    apiAIAssistant.setAIFeatureFlags({suggestedResponses: {enable: false}} as any);
    let errorMessage = '';

    try {
      await apiAIAssistant.getRealTimeAssistance({
        agentId: 'test-agent-id',
        interactionId: 'interaction-1',
      });
    } catch (error) {
      errorMessage = (error as Error)?.message || '';
    }

    expect(errorMessage).toBe('Error while performing getRealTimeAssistance');
  });

  it('should fail to send real-time assistance user action when feature is disabled', async () => {
    apiAIAssistant.setAIFeatureFlags({suggestedResponses: {enable: false}} as any);
    let errorMessage = '';

    try {
      await apiAIAssistant.sendRealTimeAssistanceUserAction({
        agentId: 'test-agent-id',
        interactionId: 'interaction-1',
        adaptiveCardId: 'adaptive-card-1',
        actionId: RealTimeAssistanceUserActionId.LIKE,
      });
    } catch (error) {
      errorMessage = (error as Error)?.message || '';
    }

    expect(errorMessage).toBe('Error while performing sendRealTimeAssistanceUserAction');
  });

  describe('authenticated agent identity enforcement', () => {
    it('getRealTimeAssistance rejects mismatched agentId', async () => {
      wellnessContext = {...wellnessContext, agentId: 'authenticated-agent'};
      apiAIAssistant.setAIFeatureFlags({suggestedResponses: {enable: true}} as any);
      const sendEventSpy = jest.spyOn(apiAIAssistant, 'sendEvent').mockResolvedValue({ok: true});

      await expect(
        apiAIAssistant.getRealTimeAssistance({agentId: 'other-agent', interactionId: 'interaction-1'})
      ).rejects.toBeDefined();
      expect(sendEventSpy).not.toHaveBeenCalled();
    });

    it('sendRealTimeAssistanceUserAction rejects mismatched agentId', async () => {
      wellnessContext = {...wellnessContext, agentId: 'authenticated-agent'};
      apiAIAssistant.setAIFeatureFlags({suggestedResponses: {enable: true}} as any);
      const sendEventSpy = jest.spyOn(apiAIAssistant, 'sendEvent').mockResolvedValue({ok: true});

      await expect(
        apiAIAssistant.sendRealTimeAssistanceUserAction({
          agentId: 'other-agent',
          interactionId: 'interaction-1',
          adaptiveCardId: 'card-1',
          actionId: RealTimeAssistanceUserActionId.LIKE,
        })
      ).rejects.toBeDefined();
      expect(sendEventSpy).not.toHaveBeenCalled();
    });

    it.each([
      {desc: 'valid-format mismatched agentId', agentId: 'other-agent', interactionId: 'interaction-1'},
      {desc: 'malformed interactionId with authenticated agentId', agentId: 'test-agent-id', interactionId: 'bad id!'},
    ])('fetchHistoricTranscripts rejects $desc', async ({agentId: callerAgentId, interactionId: callerInteractionId}) => {
      wellnessContext = {...wellnessContext, agentId: 'test-agent-id'};
      apiAIAssistant.setAIFeatureFlags({realtimeTranscripts: {enable: true}} as any);

      await expect(
        apiAIAssistant.fetchHistoricTranscripts(callerAgentId, callerInteractionId)
      ).rejects.toBeDefined();
      expect(mockWebex.request).not.toHaveBeenCalled();
    });
  });

  describe('Agent Wellness Break actions', () => {
    beforeEach(() => {
      wellnessContext = {
        isWellnessBreakEnabled: true,
        agentId: 'test-agent-id',
        agentSessionId: 'session-1',
      };
    });

    it('does not expose wellness context mutation on the public assistant instance', () => {
      expect(apiAIAssistant).not.toHaveProperty('setWellnessContext');
    });

    it('sends the exact REQUESTED body and resolves only for HTTP 202', async () => {
      jest.spyOn(Date, 'now').mockReturnValue(1787640000000);
      (mockWebex.request as jest.Mock).mockResolvedValue({statusCode: 202});

      await expect(apiAIAssistant.requestWellnessBreak()).resolves.toBeUndefined();

      expect(mockWebex.request).toHaveBeenCalledWith({
        uri: 'https://api-ai-assistant.produs1.ciscoccservice.com/event',
        method: HTTP_METHODS.POST,
        addAuthHeader: true,
        body: {
          agentId: 'test-agent-id',
          orgId: 'test-org-id',
          eventType: 'CUSTOM_EVENT',
          eventName: 'WellnessBreakAction',
          eventDetails: {
            data: {
              action: 'REQUESTED',
              agentSessionId: 'session-1',
              actionTimeStamp: 1787640000000,
            },
          },
        },
      });
    });

    it.each([
      WELLNESS_BREAK_USER_ACTIONS.ACCEPTED,
      WELLNESS_BREAK_USER_ACTIONS.REJECTED,
      WELLNESS_BREAK_USER_ACTIONS.NO_RESPONSE,
    ] as const)(
      'sends the %s offer action',
      async (action) => {
        (mockWebex.request as jest.Mock).mockResolvedValue({statusCode: 202});

        await apiAIAssistant.respondToWellnessBreak({action});

        expect(
          (mockWebex.request as jest.Mock).mock.calls[0][0].body.eventDetails.data.action
        ).toBe(action);
      }
    );

    it('rejects disabled or incomplete internal session context before HTTP', async () => {
      wellnessContext = {
        isWellnessBreakEnabled: false,
        agentId: 'test-agent-id',
        agentSessionId: 'session-1',
      };
      await expect(apiAIAssistant.requestWellnessBreak()).rejects.toThrow(
        'WELLNESS_BREAK_NOT_ENABLED'
      );

      wellnessContext = {
        isWellnessBreakEnabled: true,
      };
      await expect(apiAIAssistant.requestWellnessBreak()).rejects.toThrow(
        'WELLNESS_BREAK_AGENT_ID_REQUIRED'
      );

      wellnessContext = {
        isWellnessBreakEnabled: true,
        agentId: 'test-agent-id',
      };
      await expect(apiAIAssistant.requestWellnessBreak()).rejects.toThrow(
        'WELLNESS_BREAK_AGENT_SESSION_REQUIRED'
      );
      expect(mockWebex.request).not.toHaveBeenCalled();
    });

    it('rejects a missing organization before HTTP', async () => {
      (mockWebex.credentials.getOrgId as jest.Mock).mockReturnValue('   ');

      await expect(apiAIAssistant.requestWellnessBreak()).rejects.toThrow(
        'WELLNESS_BREAK_ORG_ID_REQUIRED'
      );
      expect(mockWebex.request).not.toHaveBeenCalled();
    });

    it.each([200, 204, 400, 401, 403, 404, 409, 429, 500])(
      'rejects the non-202 HTTP status %i',
      async (statusCode) => {
        (mockWebex.request as jest.Mock).mockResolvedValue({statusCode});

        await expect(apiAIAssistant.requestWellnessBreak()).rejects.toThrow(
          `WELLNESS_BREAK_ACTION_UNEXPECTED_STATUS_${statusCode}`
        );
      }
    );

    it('rejects network failures through the structured error path', async () => {
      (mockWebex.request as jest.Mock).mockRejectedValue(new Error('Network unavailable'));

      await expect(apiAIAssistant.requestWellnessBreak()).rejects.toThrow(
        'Error while performing requestWellnessBreak'
      );
    });

    it('rejects unsupported offer actions before HTTP', async () => {
      await expect(
        apiAIAssistant.respondToWellnessBreak({
          action: 'REQUESTED',
        } as unknown as Parameters<ApiAIAssistant['respondToWellnessBreak']>[0])
      ).rejects.toThrow('WELLNESS_BREAK_ACTION_INVALID');
      expect(mockWebex.request).not.toHaveBeenCalled();
    });
  });
});
