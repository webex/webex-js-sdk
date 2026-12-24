import {assert} from '@webex/test-helper-chai';
import {
  NewMetrics,
  CallDiagnosticLatencies,
  AutomatedUserUtils,
  Utils,
} from '@webex/internal-plugin-metrics';
import MockWebex from '@webex/test-helper-mock-webex';
import sinon from 'sinon';

import SourceNewMetrics from '@webex/internal-plugin-metrics/src/new-metrics';
import * as Telemetry from '@webex/internal-plugin-metrics/src/unhandled-exception-telemetry';

describe('internal-plugin-metrics', () => {
  const mockWebex = (NewMetricsPlugin = NewMetrics) =>
    new MockWebex({
      children: {
        newMetrics: NewMetricsPlugin,
      },
      meetings: {
        getBasicMeetingInformation: sinon.stub().callsFake((meetingId) => ({
          id: meetingId,
          correlationId: `correlation-${meetingId}`,
        })),
      },
      request: sinon.stub().resolves({}),
      logger: {
        log: sinon.stub(),
        error: sinon.stub(),
      },
    });

  describe('check submitClientEvent, submitFeatureEvent when webex is not ready', () => {
    let webex;
    //@ts-ignore
    webex = mockWebex();

    it('checks the log', () => {
      webex.internal.newMetrics.submitClientEvent({
        name: 'client.alert.displayed',
        options: {
          meetingId: '123',
        },
      });
      assert.calledWith(
        webex.logger.log,
        'NewMetrics: @submitClientEvent. Attempted to submit before webex.ready. Event name: client.alert.displayed'
      );
    });

    it('checks the log', () => {
      webex.internal.newMetrics.submitFeatureEvent({
        name: 'client.feature.meeting.summary',
        options: {
          meetingId: '123',
        },
        payload: {
          meetingSummaryInfo: {
            featureName: 'syncSystemMuteStatus',
            featureActions: [
              {
                actionName: 'syncMeetingMicUnmuteStatusToSystem',
                actionId: '14200',
                isInitialValue: false,
                clickCount: '1',
              },
            ],
          },
        },
      });
      assert.calledWith(
        webex.logger.log,
        'NewMetrics: @submitFeatureEvent. Attempted to submit before webex.ready. Event name: client.feature.meeting.summary'
      );
    });
  });

  describe('submitAuthClientEvent', () => {
    const name = 'client.u2c.limited-catalog.response' as const;
    const authContext = {
      correlationId: '9d2afc19-e975-4c27-a459-6d90fe12982a',
      loginInfo: {loginType: 'web-client'},
    } as const;
    let webex;
    let metrics: SourceNewMetrics;

    beforeEach(() => {
      webex = mockWebex(SourceNewMetrics);
      webex.logger.warn = sinon.stub();
      metrics = webex.internal.newMetrics;
    });

    afterEach(() => {
      sinon.restore();
    });

    it('uses attempt metadata and keeps event-specific fields', async () => {
      const submitClientEvent = sinon.stub(metrics, 'submitClientEvent').resolves();
      const triggeredTime = '2026-01-15T10:15:30.000Z';
      const errors = [
        {
          category: 'signaling',
          name: 'service-api-error',
          fatal: false,
          shownToUser: false,
          httpCode: 503,
        } as const,
      ];
      const attempt = {
        ...authContext,
        preLoginId: 'test-prelogin-id',
        loginInfo: {...authContext.loginInfo, signInSignUpType: 'sign-in', method: 'social'},
        oauthProvider: 'google',
        telemetryOptOut: 'manual',
        markAsTestEvent: true,
      } as const;

      await metrics.submitAuthClientEvent({
        name,
        authContext: attempt,
        triggeredTime,
        payload: {
          canProceed: false,
          errors,
          loginInfo: {
            loginType: 'native-client',
            signInSignUpType: 'sign-up',
            method: 'enterprise',
            userFound: true,
          },
          oauthProvider: 'apple',
          telemetryOptOut: 'automatic',
          eventData: {triggerDetail: 'catalog lookup', markAsTestEvent: false},
        },
      });

      assert.calledOnceWithExactly(submitClientEvent, {
        name,
        options: {
          diagnosticType: 'auth',
          correlationId: authContext.correlationId,
          preLoginId: attempt.preLoginId,
          triggeredTime,
        },
        payload: {
          canProceed: false,
          errors,
          loginInfo: {...attempt.loginInfo, userFound: true},
          oauthProvider: attempt.oauthProvider,
          telemetryOptOut: attempt.telemetryOptOut,
          eventData: {triggerDetail: 'catalog lookup', markAsTestEvent: true},
        },
      });
    });

    it('submits only the supplied fields when the caller provides minimal context', async () => {
      const submitClientEvent = sinon.stub(metrics, 'submitClientEvent').resolves();

      await metrics.submitAuthClientEvent({name, authContext});

      assert.calledOnceWithExactly(submitClientEvent, {
        name,
        options: {diagnosticType: 'auth', correlationId: authContext.correlationId},
        payload: {loginInfo: authContext.loginInfo},
      });
    });

    describe('failure formatting', () => {
      const defaultError = {name: 'other', category: 'other', fatal: true, shownToUser: false};

      it('uses the SDK defaults when the caller supplies an empty failure', async () => {
        const submitClientEvent = sinon.stub(metrics, 'submitClientEvent').resolves();

        await metrics.submitAuthClientEvent({name, authContext, failure: {}});

        assert.calledOnceWithExactly(submitClientEvent, {
          name,
          options: {diagnosticType: 'auth', correlationId: authContext.correlationId},
          payload: {loginInfo: authContext.loginInfo, errors: [defaultError]},
        });
      });

      [
        {description: 'a valid HTTP status', statusCode: 503, expected: {httpCode: 503}},
        {description: 'the lower HTTP limit', statusCode: 100, expected: {httpCode: 100}},
        {description: 'the upper HTTP limit', statusCode: 599, expected: {httpCode: 599}},
        {description: 'network status 0', statusCode: 0, expected: {category: 'network'}},
        {description: 'no status'},
        {description: 'a fractional status', statusCode: 502.5, expected: {httpCode: 502.5}},
        {description: 'a status below the HTTP range', statusCode: 99, expected: {httpCode: 99}},
        {description: 'a status above the HTTP range', statusCode: 600, expected: {httpCode: 600}},
      ].forEach(({description, statusCode, expected}) => {
        it(`formats a catalog failure with ${description}`, async () => {
          const submitClientEvent = sinon.stub(metrics, 'submitClientEvent').resolves();
          const catalogFailure = {fatal: false, errorDescription: 'Limited catalog lookup failed'};

          await metrics.submitAuthClientEvent({
            name,
            authContext,
            failure: {...catalogFailure, statusCode},
          });

          assert.calledOnceWithExactly(submitClientEvent, {
            name,
            options: {diagnosticType: 'auth', correlationId: authContext.correlationId},
            payload: {
              loginInfo: authContext.loginInfo,
              errors: [{...defaultError, ...expected, ...catalogFailure}],
            },
          });
        });
      });

      it('applies caller overrides and keeps the existing errors', async () => {
        const submitClientEvent = sinon.stub(metrics, 'submitClientEvent').resolves();
        const existingError = {
          name: 'other',
          category: 'expected',
          fatal: false,
          shownToUser: false,
        } as const;
        const errors = [existingError];
        const override = {
          name: 'service-api-error',
          category: 'signaling',
          fatal: false,
          shownToUser: true,
          errorDescription: 'Authorization failed',
        } as const;

        await metrics.submitAuthClientEvent({
          name,
          authContext,
          payload: {errors, canProceed: false},
          failure: {statusCode: 0, ...override},
        });

        assert.calledOnceWithExactly(submitClientEvent, {
          name,
          options: {diagnosticType: 'auth', correlationId: authContext.correlationId},
          payload: {
            loginInfo: authContext.loginInfo,
            canProceed: false,
            errors: [existingError, override],
          },
        });
        assert.deepEqual(errors, [existingError]);
      });
    });

    it('skips submission when the caller omits the auth context', async () => {
      const submitClientEvent = sinon.stub(metrics, 'submitClientEvent').resolves();

      assert.isUndefined(
        await metrics.submitAuthClientEvent({name, payload: {loginInfo: authContext.loginInfo}})
      );
      assert.notCalled(submitClientEvent);
    });

    [
      {
        description: 'throws',
        stubSubmission: (submit: sinon.SinonStub, error: Error) => submit.throws(error),
      },
      {
        description: 'rejects',
        stubSubmission: (submit: sinon.SinonStub, error: Error) => submit.rejects(error),
      },
    ].forEach(({description, stubSubmission}) => {
      it(`resolves when client event submission ${description}`, async () => {
        const submitClientEvent = sinon.stub(metrics, 'submitClientEvent');
        const error = new Error('Metrics service unavailable');

        stubSubmission(submitClientEvent, error);

        assert.isUndefined(await metrics.submitAuthClientEvent({name, authContext}));
        assert.calledOnce(submitClientEvent);
        assert.calledOnceWithExactly(
          webex.logger.warn,
          'NewMetrics: Could not submit auth diagnostic',
          name
        );
      });
    });

    it('uses the existing readiness check before sending an auth event', async () => {
      const sendToDiagnostics = sinon
        .stub(metrics.callDiagnosticMetrics, 'submitClientEvent')
        .resolves();

      await metrics.submitAuthClientEvent({name, authContext});

      assert.notCalled(sendToDiagnostics);
      assert.calledWith(
        webex.logger.log,
        `NewMetrics: @submitClientEvent. Attempted to submit before webex.ready. Event name: ${name}`
      );
    });
  });

  describe('new-metrics contstructor', () => {
    afterEach(() => {
      sinon.restore();
    });

    it('checks callDiagnosticLatencies is defined before ready emit', () => {
      const webex = mockWebex();

      assert.instanceOf(webex.internal.newMetrics.callDiagnosticLatencies, CallDiagnosticLatencies);
    });

    it('checks callDiagnosticMetrics is defined before ready emit', () => {
      const webex = mockWebex();

      assert.isDefined(webex.internal.newMetrics.callDiagnosticMetrics);
    });

    it('can call buildClientEventFetchRequestOptions before ready', async () => {
      const webex = mockWebex();
      const stub = sinon
        .stub(
          webex.internal.newMetrics.callDiagnosticMetrics,
          'buildClientEventFetchRequestOptions'
        )
        .resolves({url: 'https://metrics.example.com'});

      const result = await webex.internal.newMetrics.buildClientEventFetchRequestOptions({
        name: 'client.alert.displayed',
        options: {correlationId: 'test-id'},
      });

      assert.calledOnceWithExactly(stub, {
        name: 'client.alert.displayed',
        payload: undefined,
        options: {correlationId: 'test-id'},
      });
      assert.deepEqual(result, {url: 'https://metrics.example.com'});
    });

    it('starts unhandled exception telemetry when webex is ready', () => {
      const start = sinon.stub(Telemetry, 'startUnhandledExceptionTelemetry');
      const webex = mockWebex(SourceNewMetrics);

      assert.notCalled(start);

      webex.emit('ready');

      assert.calledOnceWithExactly(start, webex);
    });
  });

  describe('new-metrics', () => {
    let webex;

    beforeEach(() => {
      //@ts-ignore
      webex = mockWebex();

      webex.emit('ready');

      webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp = sinon.stub();
      webex.internal.newMetrics.callDiagnosticLatencies.clearTimestamps = sinon.stub();
      webex.internal.newMetrics.callDiagnosticMetrics.submitClientEvent = sinon.stub();
      webex.internal.newMetrics.callDiagnosticMetrics.submitDelayedClientEvents = sinon.stub();
      webex.internal.newMetrics.callDiagnosticMetrics.submitMQE = sinon.stub();
      webex.internal.newMetrics.callDiagnosticMetrics.clientMetricsAliasUser = sinon.stub();
      webex.internal.newMetrics.callDiagnosticMetrics.buildClientEventFetchRequestOptions =
        sinon.stub();
      webex.setTimingsAndFetch = sinon.stub();
      webex.internal.newMetrics.callDiagnosticMetrics.submitFeatureEvent = sinon.stub();
    });

    afterEach(() => {
      sinon.restore();
    });

    it('lazy metrics backend initialization when checking if backend ready', () => {
      assert.isUndefined(webex.internal.newMetrics.behavioralMetrics);
      webex.internal.newMetrics.isReadyToSubmitBehavioralEvents();
      assert.isDefined(webex.internal.newMetrics.behavioralMetrics);

      assert.isUndefined(webex.internal.newMetrics.operationalMetrics);
      webex.internal.newMetrics.isReadyToSubmitOperationalEvents();
      assert.isDefined(webex.internal.newMetrics.operationalMetrics);

      assert.isUndefined(webex.internal.newMetrics.businessMetrics);
      webex.internal.newMetrics.isReadyToSubmitBusinessEvents();
      assert.isDefined(webex.internal.newMetrics.businessMetrics);
    });

    it('returns the automated user classification', () => {
      assert.strictEqual(
        webex.internal.newMetrics.isAutomatedUser(),
        AutomatedUserUtils.isAutomatedUser()
      );
    });

    it('passes the table through to the business metrics', () => {
      assert.isUndefined(webex.internal.newMetrics.businessMetrics);
      webex.internal.newMetrics.isReadyToSubmitBusinessEvents();
      assert.isDefined(webex.internal.newMetrics.businessMetrics);
      webex.internal.newMetrics.businessMetrics.submitBusinessEvent = sinon.stub();
      webex.internal.newMetrics.submitBusinessEvent({
        name: 'foobar',
        payload: {},
        table: 'test',
        metadata: {foo: 'bar'},
      });

      assert.calledWith(webex.internal.newMetrics.businessMetrics.submitBusinessEvent, {
        name: 'foobar',
        payload: {},
        table: 'test',
        metadata: {foo: 'bar'},
      });
    });

    it('submits Client Event successfully', () => {
      webex.internal.newMetrics.submitClientEvent({
        name: 'client.alert.displayed',
        options: {
          meetingId: '123',
        },
      });

      assert.calledWith(webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp, {
        key: 'client.alert.displayed',
        options: {meetingId: '123'},
      });
      assert.calledWith(webex.internal.newMetrics.callDiagnosticMetrics.submitClientEvent, {
        name: 'client.alert.displayed',
        payload: undefined,
        options: {meetingId: '123'},
        delaySubmitEvent: false,
      });
    });

    describe('privacy and security permission enrichment', () => {
      const permission = {
        camera: {status: 'GRANTED' as const},
        microphone: {status: 'DENIED' as const, reason: 'DENIED_BY_USER' as const},
        contentShare: {status: 'REQUESTING' as const},
      };

      it('enriches an eligible client event through the public metrics API', () => {
        webex.internal.newMetrics.setPrivacyAndSecurityPermission(permission);
        webex.internal.newMetrics.submitClientEvent({name: 'client.call.initiated'});

        const submittedPayload =
          webex.internal.newMetrics.callDiagnosticMetrics.submitClientEvent.firstCall.args[0]
            .payload;

        assert.deepEqual(submittedPayload.privacyAndSecurityPermission, {
          camera: permission.camera,
          microphone: permission.microphone,
        });
      });

      it('uses the meeting correlation id to preserve history across identifier transitions', () => {
        webex.meetings.getBasicMeetingInformation
          .withArgs('meeting-1')
          .returns({id: 'meeting-1', correlationId: 'correlation-1'});
        webex.internal.newMetrics.setPrivacyAndSecurityPermission(permission);

        webex.internal.newMetrics.submitClientEvent({
          name: 'client.call.initiated',
          options: {correlationId: 'correlation-1'},
        });
        webex.internal.newMetrics.submitClientEvent({
          name: 'client.ice.end',
          payload: {},
          options: {meetingId: 'meeting-1'},
        });

        const submissions = webex.internal.newMetrics.callDiagnosticMetrics.submitClientEvent.args;

        assert.property(submissions[0][0].payload, 'privacyAndSecurityPermission');
        assert.notProperty(submissions[1][0].payload, 'privacyAndSecurityPermission');
      });

      it('uses the default scope when no correlation id can be resolved', () => {
        webex.internal.newMetrics.setPrivacyAndSecurityPermission(permission);

        webex.internal.newMetrics.submitClientEvent({
          name: 'client.call.initiated',
          options: {sessionCorrelationId: 'session-1'},
        });
        webex.internal.newMetrics.submitClientEvent({
          name: 'client.ice.end',
          payload: {},
          options: {sessionCorrelationId: 'session-2'},
        });

        const submissions = webex.internal.newMetrics.callDiagnosticMetrics.submitClientEvent.args;

        assert.property(submissions[0][0].payload, 'privacyAndSecurityPermission');
        assert.notProperty(submissions[1][0].payload, 'privacyAndSecurityPermission');
      });

      it('captures the permission snapshot before a delayed event is queued', () => {
        webex.internal.newMetrics.setPrivacyAndSecurityPermission(permission);
        webex.internal.newMetrics.setDelaySubmitClientEvents({shouldDelay: true});
        webex.internal.newMetrics.submitClientEvent({name: 'client.call.initiated'});
        webex.internal.newMetrics.setPrivacyAndSecurityPermission({
          camera: {status: 'DENIED' as const},
        });

        const submission =
          webex.internal.newMetrics.callDiagnosticMetrics.submitClientEvent.firstCall.args[0];

        assert.isTrue(submission.delaySubmitEvent);
        assert.deepEqual(submission.payload.privacyAndSecurityPermission, {
          camera: permission.camera,
          microphone: permission.microphone,
        });
      });
    });

    it('submits feature Event successfully', () => {
      webex.internal.newMetrics.submitFeatureEvent({
        name: 'client.feature.meeting.summary',
        options: {
          meetingId: '123',
        },
        payload: {
          meetingSummaryInfo: {
            featureName: 'syncSystemMuteStatus',
            featureActions: [
              {
                actionName: 'syncMeetingMicUnmuteStatusToSystem',
                actionId: '14200',
                isInitialValue: false,
                clickCount: '1',
              },
            ],
          },
        },
      });

      assert.calledWith(webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp, {
        key: 'client.feature.meeting.summary',
        options: {meetingId: '123'},
      });
      assert.calledWith(webex.internal.newMetrics.callDiagnosticMetrics.submitFeatureEvent, {
        name: 'client.feature.meeting.summary',
        payload: {
          meetingSummaryInfo: {
            featureName: 'syncSystemMuteStatus',
            featureActions: [
              {
                actionName: 'syncMeetingMicUnmuteStatusToSystem',
                actionId: '14200',
                isInitialValue: false,
                clickCount: '1',
              },
            ],
          },
        },
        options: {meetingId: '123'},
        delaySubmitEvent: false,
      });
    });

    it('submits MQE successfully', () => {
      webex.internal.newMetrics.submitMQE({
        name: 'client.mediaquality.event',
        //@ts-ignore
        payload: {intervals: [{}]},
        options: {
          meetingId: '123',
          networkType: 'wifi',
        },
      });

      assert.calledWith(webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp, {
        key: 'client.mediaquality.event',
      });
      assert.calledWith(webex.internal.newMetrics.callDiagnosticMetrics.submitMQE, {
        name: 'client.mediaquality.event',
        //@ts-ignore
        payload: {intervals: [{}]},
        options: {
          meetingId: '123',
          networkType: 'wifi',
        },
      });
    });

    it('submits Internal Event successfully', () => {
      webex.internal.newMetrics.submitInternalEvent({
        name: 'client.mediaquality.event',
      });

      assert.calledWith(webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp, {
        key: 'client.mediaquality.event',
      });
      assert.notCalled(webex.internal.newMetrics.callDiagnosticLatencies.clearTimestamps);
    });

    it('submits Internal Event successfully for clearing the join latencies', () => {
      webex.internal.newMetrics.submitInternalEvent({
        name: 'internal.reset.join.latencies',
      });

      assert.notCalled(webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp);
      assert.calledOnce(webex.internal.newMetrics.callDiagnosticLatencies.clearTimestamps);
    });

    describe('#clientMetricsAliasUser', () => {
      it('aliases the user correctly', async () => {
        webex.request.resolves({response: 'abc'});
        await webex.internal.newMetrics.clientMetricsAliasUser('my-id');
        assert.calledWith(webex.request, {
          method: 'POST',
          api: 'metrics',
          resource: 'clientmetrics',
          headers: {'x-prelogin-userid': 'my-id'},
          body: {},
          qs: {alias: true},
        });
        assert.calledWith(
          webex.logger.log,
          'NewMetrics: @clientMetricsAliasUser. Request successful.'
        );
      });

      it('handles failed request correctly', async () => {
        webex.request.rejects(new Error('test error'));
        sinon.stub(Utils, 'generateCommonErrorMetadata').returns('formattedError');
        try {
          await webex.internal.newMetrics.clientMetricsAliasUser({event: 'test'}, 'my-id');
        } catch (err) {
          assert.calledWith(
            webex.logger.error,
            'NewMetrics: @clientMetricsAliasUser. Request failed:',
            `err: formattedError`
          );
        }
      });
    });

    describe('#buildClientEventFetchRequestOptions', () => {
      it('builds client event fetch options successfully', () => {
        webex.internal.newMetrics.buildClientEventFetchRequestOptions({
          name: 'client.alert.displayed',
          options: {
            meetingId: '123',
          },
        });

        assert.calledWith(
          webex.internal.newMetrics.callDiagnosticMetrics.buildClientEventFetchRequestOptions,
          {
            name: 'client.alert.displayed',
            payload: undefined,
            options: {meetingId: '123'},
          }
        );
      });
    });

    describe('#setMetricTimingsAndFetch', () => {
      beforeEach(() => {
        global.fetch = sinon.stub();
      });

      it('calls fetch with the expected options', () => {
        const now = new Date();
        sinon.useFakeTimers(now.getTime());

        webex.internal.newMetrics.setMetricTimingsAndFetch({
          json: true,
          body: JSON.stringify({metrics: [{eventPayload: {}}]}),
        });

        const expected = {
          json: true,
          body: JSON.stringify({
            metrics: [
              {
                eventPayload: {
                  originTime: {
                    triggered: now.toISOString(),
                    sent: now.toISOString(),
                  },
                },
              },
            ],
          }),
        };

        sinon.assert.calledOnce(webex.setTimingsAndFetch);
        sinon.assert.calledWith(webex.setTimingsAndFetch, expected);

        sinon.restore();
      });
    });

    describe('#setDelaySubmitClientEvents', () => {
      it('sets delaySubmitClientEvents correctly and calls submitDelayedClientEvents when set to false', () => {
        sinon.assert.match(webex.internal.newMetrics.delaySubmitClientEvents, false);
        sinon.assert.match(webex.internal.newMetrics.delayedClientEventsOverrides, {});

        webex.internal.newMetrics.setDelaySubmitClientEvents({shouldDelay: true});

        assert.notCalled(webex.internal.newMetrics.callDiagnosticMetrics.submitDelayedClientEvents);

        sinon.assert.match(webex.internal.newMetrics.delaySubmitClientEvents, true);
        sinon.assert.match(webex.internal.newMetrics.delayedClientEventsOverrides, {});

        webex.internal.newMetrics.setDelaySubmitClientEvents({
          shouldDelay: false,
          overrides: {foo: 'bar'},
        });

        assert.calledOnce(
          webex.internal.newMetrics.callDiagnosticMetrics.submitDelayedClientEvents
        );
        assert.calledWith(
          webex.internal.newMetrics.callDiagnosticMetrics.submitDelayedClientEvents,
          {foo: 'bar'}
        );

        sinon.assert.match(webex.internal.newMetrics.delaySubmitClientEvents, false);
        sinon.assert.match(webex.internal.newMetrics.delayedClientEventsOverrides, {foo: 'bar'});
      });

      it('should not fail when called before webex is ready', () => {
        // Create mock
        webex = mockWebex();

        webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp = sinon.stub();
        webex.internal.newMetrics.callDiagnosticLatencies.clearTimestamps = sinon.stub();
        webex.setTimingsAndFetch = sinon.stub();

        sinon.assert.match(webex.internal.newMetrics.delaySubmitClientEvents, false);

        // Call the method before webex is ready, will not throw error
        webex.internal.newMetrics.setDelaySubmitClientEvents({shouldDelay: false});
        webex.internal.newMetrics.setDelaySubmitClientEvents({shouldDelay: true});

        webex.internal.newMetrics.setDelaySubmitClientEvents({shouldDelay: false});
        // Webex is ready
        webex.emit('ready');
      });
    });
  });
});
