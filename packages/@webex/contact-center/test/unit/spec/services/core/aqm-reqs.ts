import AqmReqs from '../../../../../src/services/core/aqm-reqs';
import WebexRequest from '../../../../../src/services/core/WebexRequest';

import LoggerProxy from '../../../../../src/logger-proxy';
import {IHttpResponse} from '../../../../../src/types';
import {AQM_REQS_FILE} from '../../../../../src/constants';
import {WebSocketManager} from '../../../../../src/services/core/websocket/WebSocketManager';

jest.mock('../../../../../src/services/core/WebexRequest');
jest.mock('../../../../../src/logger-proxy', () => ({
  __esModule: true,
  default: {
    log: jest.fn(),
      error: jest.fn(),
      info: jest.fn(),
    initialize: jest.fn(),
  },
}));
jest.mock('../../../../../src/services/core/websocket/WebSocketManager');

// Mock CustomEvent class
class MockCustomEvent<T> extends Event {
  detail: T;

  constructor(event: string, params: { detail: T }) {
    super(event);
    this.detail = params.detail;
  }
}

global.CustomEvent = MockCustomEvent as any;

global.window = {
  setTimeout: global.setTimeout,
} as any;

const mockWebexRequest = WebexRequest as jest.MockedClass<typeof WebexRequest>;
const mockWebSocketManager = WebSocketManager as jest.MockedClass<typeof WebSocketManager>;

describe('AqmReqs', () => {
  let webexRequestInstance: jest.Mocked<WebexRequest>;
  let webSocketManagerInstance: jest.Mocked<WebSocketManager>;
  const mockWebexRequestResolvedValue: IHttpResponse = {
    status: 202,
    data: { webSocketUrl: 'fake-url' },
    statusText: 'OK',
    headers: {},
    config: {},
  };
  let aqm: AqmReqs;

  beforeEach(() => {
    jest.clearAllMocks();
    webexRequestInstance = new WebexRequest() as jest.Mocked<WebexRequest>;
    mockWebexRequest.getInstance = jest.fn().mockReturnValue(webexRequestInstance);

    const mockWorker = {
      postMessage: jest.fn(),
      onmessage: jest.fn(),
    };

    global.Worker = jest.fn(() => mockWorker) as any;

    webSocketManagerInstance = new WebSocketManager({
      webex: {} as any,
    }) as jest.Mocked<WebSocketManager>;

    // Mock the on method to handle event listeners
    const eventListeners: { [key: string]: Function[] } = {};
    webSocketManagerInstance.on = jest.fn((event: string, listener: Function) => {
      if (!eventListeners[event]) {
        eventListeners[event] = [];
      }
      eventListeners[event].push(listener);
    });
  
    // Mock the emit method to directly call the registered listeners
    webSocketManagerInstance.emit = (event: string, ...args: any[]) => {
      if (eventListeners[event]) {
        eventListeners[event].forEach((listener) => listener(...args));
      }
    };


    aqm = new AqmReqs(webSocketManagerInstance);
    mockWebSocketManager.mockImplementation(() => webSocketManagerInstance);
  });

  it('AqmReqs should be defined', async () => {
    webexRequestInstance.request.mockResolvedValueOnce(mockWebexRequestResolvedValue);

    const req = aqm.req(() => ({
      url: '/url',
      timeout: 2000,
      notifSuccess: {
        bind: {
          type: 'RoutingMessage',
          data: { type: 'AgentConsultConferenced', interactionId: 'intrid' },
        },
        msg: {},
      },
      notifFail: {
        bind: {
          type: 'RoutingMessage',
          data: { type: 'AgentConsultConferenceFailed' },
        },
        errId: 'Service.aqm.contact.consult',
      },
    }));

    try {
      await req({});
    } catch (e) {
      expect(e).toBeDefined();
    }
  });

  describe('Aqm notifs', () => {
    it('AqmReqs notifcancel', async () => {
      webexRequestInstance.request.mockResolvedValueOnce(mockWebexRequestResolvedValue);
    
      const req = aqm.req(() => ({
        url: '/url',
        timeout: 4000,
        notifSuccess: {
          bind: {
            type: 'RoutingMessage',
            data: {
              type: 'AgentConsultCreated',
              interactionId: '6920dda3-337a-48b1-b82d-2333392f9905',
            },
          },
          msg: {},
        },
        notifFail: {
          bind: {
            type: 'RoutingMessage',
            data: { type: 'AgentConsultFailed' },
          },
          errId: 'Service.aqm.contact.consult',
        },
        notifCancel: {
          bind: {
            type: 'RoutingMessage',
            data: {
              type: 'AgentCtqCancelled',
              interactionId: '6920dda3-337a-48b1-b82d-2333392f9905',
            },
          },
          msg: {},
        },
      }));
    
      try {
        const p = await Promise.all([
          req({}),
          new Promise<void>((resolve) => {
            setTimeout(() => {
              webSocketManagerInstance.emit(
                'message',
                JSON.stringify({
                  type: 'RoutingMessage',
                  data: {
                    type: 'AgentCtqCancelled',
                    interactionId: '6920dda3-337a-48b1-b82d-2333392f9905',
                  },
                })
              );
              resolve();
            }, 1000);
          }),
        ]);
        expect(p).toBeDefined();
      } catch (e) {}
    });

    it('AqmReqs notif success', async () => {
      webexRequestInstance.request.mockResolvedValueOnce(mockWebexRequestResolvedValue);
    
      const req = aqm.req(() => ({
        url: '/url',
        timeout: 4000,
        notifSuccess: {
          bind: {
            type: 'RoutingMessage',
            data: {
              type: 'AgentConsultCreated',
              interactionId: '6920dda3-337a-48b1-b82d-2333392f9906',
            },
          },
          msg: {},
        },
        notifFail: {
          bind: {
            type: 'RoutingMessage',
            data: { type: 'AgentConsultFailed' },
          },
          errId: 'Service.aqm.contact.consult',
        },
        notifCancel: {
          bind: {
            type: 'RoutingMessage',
            data: {
              type: 'AgentCtqCancelled',
              interactionId: '6920dda3-337a-48b1-b82d-2333392f9906',
            },
          },
          msg: {},
        },
      }));
    
      try {
        const p = await Promise.all([
          req({}),
          new Promise<void>((resolve) => {
            setTimeout(() => {
              webSocketManagerInstance.emit(
                'message',
                JSON.stringify({
                  type: 'RoutingMessage',
                  data: {
                    type: 'AgentConsultCreated',
                    interactionId: '6920dda3-337a-48b1-b82d-2333392f9906',
                  },
                })
              );
              resolve();
            }, 1000);
          }),
        ]);
        expect(p).toBeDefined();
      } catch (e) {}
    });

    it('AqmReqs notif success with async error', async () => {
      webexRequestInstance.request.mockRejectedValueOnce(new Error('Async error'));

      const req = aqm.req(() => ({
        url: '/url',
        timeout: 4000,
        notifSuccess: {
          bind: {
            type: 'RoutingMessage',
            data: {
              type: 'AgentConsultCreated',
              interactionId: '6920dda3-337a-48b1-b82d-2333392f9906',
            },
          },
          msg: {},
        },
        notifFail: {
          bind: {
            type: 'RoutingMessage',
            data: { type: 'AgentConsultFailed' },
          },
          errId: 'Service.aqm.contact.consult',
        },
        notifCancel: {
          bind: {
            type: 'RoutingMessage',
            data: {
              type: 'AgentCtqCancelled',
              interactionId: '6920dda3-337a-48b1-b82d-2333392f9906',
            },
          },
          msg: {},
        },
      }));

      try {
        await req({});
      } catch (e) {
        expect(e).toBeDefined();
      }
    });

    it('AqmReqs notif fail', async () => {
      webexRequestInstance.request.mockResolvedValueOnce(mockWebexRequestResolvedValue);
    
      const req = aqm.req(() => ({
        url: '/url',
        timeout: 4000,
        notifSuccess: {
          bind: {
            type: 'RoutingMessage',
            data: {
              type: 'AgentConsultCreated',
              interactionId: '6920dda3-337a-48b1-b82d-2333392f9907',
            },
          },
          msg: {},
        },
        notifFail: {
          bind: {
            type: 'RoutingMessage',
            data: { type: 'AgentConsultFailed' },
          },
          errId: 'Service.aqm.contact.consult',
        },
        notifCancel: {
          bind: {
            type: 'RoutingMessage',
            data: {
              type: 'AgentCtqCancelled',
              interactionId: '6920dda3-337a-48b1-b82d-2333392f9907',
            },
          },
          msg: {},
        },
      }));
    
      try {
        const p = await Promise.all([
          req({}),
          new Promise<void>((resolve) => {
            setTimeout(() => {
              webSocketManagerInstance.emit(
                'message',
                JSON.stringify({
                  type: 'RoutingMessage',
                  data: {
                    type: 'AgentConsultFailed',
                    interactionId: '6920dda3-337a-48b1-b82d-2333392f9907',
                  },
                })
              );
              resolve();
            }, 1000);
          }),
        ]);
        expect(p).toBeDefined();
      } catch (e) {}
    });
  });

  describe('Event tests', () => {
    const participantDropConfig = (participantId: string, timeout?: number | 'disabled') => ({
      host: 'fake-host',
      url: `/v1/tasks/interaction/conference/participants/${participantId}/drop`,
      data: {},
      timeout,
      redactSensitiveLogs: true,
      err: (error: any) => error,
      notifSuccess: {
        bind: {
          type: 'RoutingMessage',
          data: {type: 'ParticipantLeftConference', interactionId: 'interaction'},
        },
      },
      notifFail: {
        bind: {
          type: 'RoutingMessage',
          data: {type: 'ParticipantDropConferenceFailed'},
        },
        errId: 'Service.aqm.task.dropConferenceParticipant' as const,
      },
    });

    it('should handle onMessage events', async () => {
      webexRequestInstance.request.mockResolvedValueOnce(mockWebexRequestResolvedValue);
    
      const req = aqm.req(() => ({
        url: '/url',
        timeout: 2000,
        notifSuccess: {
          bind: {
            type: 'RoutingMessage',
            data: { type: 'AgentConsultConferenced', interactionId: 'intrid' },
          },
          msg: {},
        },
        notifFail: {
          bind: {
            type: 'RoutingMessage',
            data: { type: 'AgentConsultConferenceFailed' },
          },
          errId: 'Service.aqm.contact.consult',
        },
      }));
    
      try {
        await req({});
      } catch (e) {
        expect(e).toBeDefined();
      }
    
      // Welcome event
      webSocketManagerInstance.emit(
        'message',
        JSON.stringify({
          type: 'Welcome',
          data: { type: 'WelcomeEvent' },
        })
      );
    
      expect(LoggerProxy.info).toHaveBeenCalledWith("Welcome message from Notifs Websocket", {"method": "onMessage", "module": AQM_REQS_FILE});
    
      // Keep-alive events
      webSocketManagerInstance.emit(
        'message',
        JSON.stringify({
          keepalive: 'true',
          data: { type: 'KeepaliveEvent' },
        })
      );
        
      // Unhandled event
      webSocketManagerInstance.emit(
        'message',
        JSON.stringify({
          type: 'UnhandledMessage',
          data: { type: 'UnhandledEvent' },
        })
      );
    
      expect(LoggerProxy.info).toHaveBeenCalledWith(
        'event=missingEventHandler | [AqmReqs] missing routing message handler', {"method": "onMessage", "module": AQM_REQS_FILE}
      );
    });

    it('should correctly print bind object', () => {
      const bind = {
        type: 'RoutingMessage',
        data: {
          type: 'AgentConsultCreated',
          interactionId: 'intrid',
        },
      };
      const result = aqm['bindPrint'](bind);
      expect(result).toBe(
        'type=RoutingMessage,data=(type=AgentConsultCreated,interactionId=intrid)'
      );
    });

    it('should correctly check bind object', () => {
      const bind = {
        type: 'RoutingMessage',
        data: {
          type: 'AgentConsultCreated',
          interactionId: 'intrid',
        },
      };
      const msg = {
        type: 'RoutingMessage',
        data: {
          type: 'AgentConsultCreated',
          interactionId: 'intrid',
        },
      };
      const result = aqm['bindCheck'](bind, msg);
      expect(result).toBe(true);
    });

    it('should return false when message value does not match any of the values in the array', () => {
      const bind = {
        type: 'RoutingMessage',
        data: {
          type: ['AgentConsultCreated', 'AgentConsultFailed'],
          interactionId: 'intrid',
        },
      };
      const msg = {
        type: 'RoutingMessage',
        data: {
          type: 'AgentConsultConferenced', // This value does not match any value in the bind array
          interactionId: 'intrid',
        },
      };
      const result = aqm['bindCheck'](bind, msg);
      expect(result).toBe(false);
    });

    it('should handle reqEmpty', async () => {
      webexRequestInstance.request.mockResolvedValueOnce(mockWebexRequestResolvedValue);

      const reqEmpty = aqm.reqEmpty(() => ({
        url: '/url',
        timeout: 2000,
        notifSuccess: {
          bind: {
            type: 'RoutingMessage',
            data: { type: 'AgentConsultConferenced', interactionId: 'intrid' },
          },
          msg: {},
        },
        notifFail: {
          bind: {
            type: 'RoutingMessage',
            data: { type: 'AgentConsultConferenceFailed' },
          },
          errId: 'Service.aqm.contact.consult',
        },
      }));

      try {
        await reqEmpty();
      } catch (e) {
        expect(e).toBeDefined();
      }
    });

    it('should handle failed request with err function', async () => {
      webexRequestInstance.request.mockResolvedValueOnce(mockWebexRequestResolvedValue);
    
      const conf = {
        host: 'fake-host',
        url: '/url',
        method: 'POST',
        data: {},
        notifSuccess: {
          bind: {
            type: 'RoutingMessage',
            data: { type: 'AgentConsultCreated', interactionId: 'intrid' },
          },
        },
        notifFail: {
          bind: {
            type: 'RoutingMessage',
            data: { type: 'AgentConsultFailed' },
          },
          err: (msg: any) => new Error('Custom error'),
        },
      };
    
      const promise = aqm['createPromise'](conf);
      global.setTimeout(() => {
        webSocketManagerInstance.emit(
          'message',
          JSON.stringify({
            type: 'RoutingMessage',
            data: {
              type: 'AgentConsultFailed',
              interactionId: 'intrid',
            },
          })
        );
      }, 0);
    
      await expect(promise).rejects.toThrow('Custom error');
    });

    it('should handle request with notifCancel', async () => {
      webexRequestInstance.request.mockResolvedValueOnce(mockWebexRequestResolvedValue);
    
      const conf = {
        host: 'fake-host',
        url: '/url',
        method: 'POST',
        data: {},
        notifSuccess: {
          bind: {
            type: 'RoutingMessage',
            data: { type: 'AgentConsultCreated', interactionId: 'intrid' },
          },
        },
        notifFail: {
          bind: {
            type: 'RoutingMessage',
            data: { type: 'AgentConsultFailed' },
          },
          errId: 'Service.aqm.contact.consult',
        },
        notifCancel: {
          bind: {
            type: 'RoutingMessage',
            data: { type: 'AgentCtqCancelled', interactionId: 'intrid' },
          },
        },
      };
    
      const promise = aqm['createPromise'](conf);
      const eventData = {
        type: 'RoutingMessage',
        data: {
          type: 'AgentCtqCancelled',
          interactionId: 'intrid',
        },
      };
      global.setTimeout(() => {
        webSocketManagerInstance.emit(
          'message',
          JSON.stringify(eventData)
        );
      }, 0);
    
      const result = await promise;
      expect(result).toEqual(eventData);
    });

    it('redacts sensitive routing failure payloads from logs', async () => {
      const participantId = '+1/failure-secret';
      webexRequestInstance.request.mockResolvedValueOnce(mockWebexRequestResolvedValue);
      const promise = aqm['createPromise'](participantDropConfig(participantId, 'disabled'));

      webSocketManagerInstance.emit(
        'message',
        JSON.stringify({
          type: 'RoutingMessage',
          data: {type: 'ParticipantDropConferenceFailed', participantId},
        })
      );

      await expect(promise).rejects.toBeDefined();
      expect(LoggerProxy.log).toHaveBeenCalledTimes(1);
      expect(LoggerProxy.log).toHaveBeenCalledWith(
        'Routing request failed (sensitive details redacted)',
        expect.objectContaining({module: AQM_REQS_FILE})
      );
      expect(JSON.stringify((LoggerProxy.log as jest.Mock).mock.calls)).not.toContain(participantId);
      expect(aqm['pendingRequests']).toEqual({});
    });

    it('never logs the raw routing-failure payload even when redactSensitiveLogs is not set', async () => {
      const participantId = '+1/plain-failure-secret';
      webexRequestInstance.request.mockResolvedValueOnce(mockWebexRequestResolvedValue);
      const conf = {
        ...participantDropConfig(participantId, 'disabled'),
        redactSensitiveLogs: false,
      };
      const promise = aqm['createPromise'](conf);

      webSocketManagerInstance.emit(
        'message',
        JSON.stringify({
          type: 'RoutingMessage',
          data: {type: 'ParticipantDropConferenceFailed', participantId},
        })
      );

      await expect(promise).rejects.toBeDefined();
      expect(LoggerProxy.log).toHaveBeenCalledWith(
        'Routing request failed (sensitive details redacted)',
        expect.objectContaining({module: AQM_REQS_FILE})
      );

      const loggedCalls = JSON.stringify((LoggerProxy.log as jest.Mock).mock.calls);
      expect(loggedCalls).not.toContain(participantId);
      expect(loggedCalls).not.toContain('ParticipantDropConferenceFailed');
      expect(aqm['pendingRequests']).toEqual({});
    });

    it('resolves a correlated participant-left event and clears its binds', async () => {
      jest.useFakeTimers();
      (global.window as any).setTimeout = global.setTimeout;

      try {
        const participantId = '+1/success-secret';
        webexRequestInstance.request.mockResolvedValueOnce(mockWebexRequestResolvedValue);
        const promise = aqm['createPromise'](participantDropConfig(participantId));
        const eventData = {
          type: 'RoutingMessage',
          data: {type: 'ParticipantLeftConference', interactionId: 'interaction'},
        };

        webSocketManagerInstance.emit('message', JSON.stringify(eventData));

        await expect(promise).resolves.toEqual(eventData);
        expect(aqm['pendingRequests']).toEqual({});
      } finally {
        jest.useRealTimers();
        (global.window as any).setTimeout = global.setTimeout;
      }
    });

    it('clears participant Drop binds after an HTTP failure without logging sensitive data', async () => {
      jest.useFakeTimers();
      (global.window as any).setTimeout = global.setTimeout;

      try {
        const participantId = '+1/http-secret';
        const httpFailure = {headers: {Authorization: 'Bearer secret'}};
        webexRequestInstance.request.mockRejectedValueOnce(httpFailure);
        const promise = aqm['createPromise'](participantDropConfig(participantId));

        await expect(promise).rejects.toBe(httpFailure);
        expect(aqm['pendingRequests']).toEqual({});
        expect(JSON.stringify([
          (LoggerProxy.log as jest.Mock).mock.calls,
          (LoggerProxy.error as jest.Mock).mock.calls,
        ])).not.toContain(participantId);
        expect(httpFailure.headers.Authorization).toBe('*');
      } finally {
        jest.useRealTimers();
        (global.window as any).setTimeout = global.setTimeout;
      }
    });

    it('uses the default timeout without logging a sensitive request URL', async () => {
      jest.useFakeTimers();
      (global.window as any).setTimeout = global.setTimeout;

      try {
        const participantId = '+1/timeout-secret';
        webexRequestInstance.request.mockResolvedValueOnce(mockWebexRequestResolvedValue);
        const promise = aqm['createPromise'](participantDropConfig(participantId));
        const rejection = expect(promise).rejects.toBeDefined();

        jest.advanceTimersByTime(20000);

        await rejection;
        expect(JSON.stringify((LoggerProxy.error as jest.Mock).mock.calls)).not.toContain(participantId);
        expect(aqm['pendingRequests']).toEqual({});
      } finally {
        jest.useRealTimers();
        (global.window as any).setTimeout = global.setTimeout;
      }
    });
  });

  describe('request isolation', () => {
    const sharedConfig = (overrides: Record<string, any> = {}) => ({
      host: 'fake-host',
      url: '/v1/shared',
      data: {},
      err: (error: any) => error,
      notifSuccess: {
        bind: {type: 'RoutingMessage', data: {type: 'SharedDone', interactionId: 'interaction'}},
      },
      notifFail: {
        bind: {type: 'RoutingMessage', data: {type: 'SharedFailed'}},
        errId: 'Service.aqm.contact.consult' as const,
      },
      ...overrides,
    });
    const cancelConfig = (overrides: Record<string, any> = {}) =>
      sharedConfig({
        timeout: 'disabled',
        notifCancel: {
          bind: {type: 'RoutingMessage', data: {type: 'SharedCancelled', interactionId: 'interaction'}},
        },
        ...overrides,
      });
    const doneEvent = {type: 'RoutingMessage', data: {type: 'SharedDone', interactionId: 'interaction'}};
    const cancelEvent = {
      type: 'RoutingMessage',
      data: {type: 'SharedCancelled', interactionId: 'interaction'},
    };
    const emit = (event: any) => webSocketManagerInstance.emit('message', JSON.stringify(event));
    const flushPromises = async () => {
      for (let i = 0; i < 5; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
      }
    };

    beforeEach(() => {
      webexRequestInstance.request.mockResolvedValue(mockWebexRequestResolvedValue);
    });

    it('keeps both disabled-timeout requests with the same bind pending and settles each independently', async () => {
      const first = aqm['createPromise'](sharedConfig({timeout: 'disabled'}));
      const second = aqm['createPromise'](sharedConfig({timeout: 'disabled'}));
      const settled: string[] = [];
      first.then(() => settled.push('first'));
      second.then(() => settled.push('second'));

      expect(Object.keys(aqm['pendingRequests'])).toHaveLength(4);

      emit(doneEvent);
      await flushPromises();
      expect(settled).toEqual(['first']);
      expect(Object.keys(aqm['pendingRequests'])).toHaveLength(2);

      emit(doneEvent);
      await flushPromises();
      expect(settled).toEqual(['first', 'second']);
      expect(aqm['pendingRequests']).toEqual({});
    });

    it('rejects a duplicate bind with Service.aqm.reqs.Pending when timeout is not disabled', async () => {
      const first = aqm['createPromise'](sharedConfig({timeout: 5000}));
      const duplicate = aqm['createPromise'](sharedConfig({timeout: 5000}));

      await expect(duplicate).rejects.toMatchObject({id: 'Service.aqm.reqs.Pending'});
      expect(webexRequestInstance.request).toHaveBeenCalledTimes(1);

      emit(doneEvent);
      await expect(first).resolves.toEqual(doneEvent);
      expect(aqm['pendingRequests']).toEqual({});
    });

    it.each([
      ['timeout', 'Service.aqm.reqs.Timeout'],
      ['HTTP failure', undefined],
    ])('clears only its own entries on %s', async (reason) => {
      jest.useFakeTimers();
      (global.window as any).setTimeout = global.setTimeout;

      try {
        if (reason === 'HTTP failure') {
          webexRequestInstance.request.mockRejectedValueOnce({headers: {}});
        }
        const first = aqm['createPromise'](sharedConfig({timeout: 1000}));
        const firstOutcome = first.catch((e) => e);
        const second = aqm['createPromise'](sharedConfig({timeout: 'disabled'}));

        if (reason === 'timeout') {
          jest.advanceTimersByTime(1000);
        }
        await flushPromises();
        await firstOutcome;

        expect(Object.keys(aqm['pendingRequests'])).toHaveLength(2);

        emit(doneEvent);
        await expect(second).resolves.toEqual(doneEvent);
        expect(aqm['pendingRequests']).toEqual({});
      } finally {
        jest.useRealTimers();
        (global.window as any).setTimeout = global.setTimeout;
      }
    });

    it('ignores a cancel notification for a request that was already cleared', async () => {
      const promise = aqm['createPromise'](cancelConfig());
      const cancelEntry = Object.values(aqm['pendingNotifCancelrequest'])[0];

      emit(doneEvent);
      await expect(promise).resolves.toEqual(doneEvent);

      expect(() => cancelEntry.handle(cancelEvent as any)).not.toThrow();
      await expect(promise).resolves.toEqual(doneEvent);
      expect(aqm['pendingRequests']).toEqual({});
      expect(aqm['pendingNotifCancelrequest']).toEqual({});
    });

    it('routes a cancel to its own request when two disabled-timeout requests share binds', async () => {
      const first = aqm['createPromise'](cancelConfig());
      const firstCancel = Object.values(aqm['pendingNotifCancelrequest'])[0];
      const second = aqm['createPromise'](cancelConfig());
      const settled: string[] = [];
      first.then(() => settled.push('first'));
      second.then(() => settled.push('second'));

      firstCancel.handle(cancelEvent as any);
      await flushPromises();

      expect(settled).toEqual(['first']);
      expect(Object.keys(aqm['pendingRequests'])).toHaveLength(2);
      expect(Object.keys(aqm['pendingNotifCancelrequest'])).toHaveLength(1);
    });

    it('does not throw when a handler clears entries later in the same onMessage pass', async () => {
      const first = aqm['createPromise'](cancelConfig());
      const second = aqm['createPromise'](cancelConfig());
      const settled: string[] = [];
      first.then(() => settled.push('first'));
      second.then(() => settled.push('second'));
      const unrelated = aqm['createPromise'](
        sharedConfig({
          timeout: 'disabled',
          notifSuccess: {bind: {type: 'RoutingMessage', data: {type: 'Other'}}},
          notifFail: undefined,
        })
      );
      let unrelatedSettled = false;
      unrelated.then(() => {
        unrelatedSettled = true;
      });

      expect(() => emit(cancelEvent)).not.toThrow();
      await flushPromises();

      expect(settled).toEqual(['first', 'second']);
      expect(unrelatedSettled).toBe(false);
      expect(Object.keys(aqm['pendingRequests'])).toHaveLength(1);
      expect(aqm['pendingNotifCancelrequest']).toEqual({});
    });

    it('settles a request only once when an event matches both its success and cancel binds', async () => {
      const bothEvent = {type: 'RoutingMessage', data: {type: 'SharedDone', interactionId: 'interaction'}};
      const promise = aqm['createPromise'](
        cancelConfig({
          notifCancel: {bind: {type: 'RoutingMessage', data: {type: 'SharedDone'}}},
        })
      );
      const onResolve = jest.fn();
      promise.then(onResolve);

      expect(() => emit(bothEvent)).not.toThrow();
      await flushPromises();

      expect(onResolve).toHaveBeenCalledTimes(1);
      expect(onResolve).toHaveBeenCalledWith(bothEvent);
      expect(aqm['pendingRequests']).toEqual({});
      expect(aqm['pendingNotifCancelrequest']).toEqual({});
    });
  });

  describe('typeMapCheck', () => {
    const typeMapCheck = (AqmReqs as any).typeMapCheck.bind(AqmReqs);

    it('rejects inherited prototype key', () => {
      const typeMap = {typeField: 'type', conditions: {}};
      const msg = {type: 'constructor'};

      expect(typeMapCheck(typeMap, msg)).toBe(false);
    });

    it('still matches valid own-key condition', () => {
      const typeMap = {typeField: 'type', conditions: {EventA: {field: 'value'}}};
      const msg = {type: 'EventA', field: 'value'};

      expect(typeMapCheck(typeMap, msg)).toBe(true);
    });
  });
});
