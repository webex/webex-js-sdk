import sinon from 'sinon';
import bowser from 'bowser';
import {assert} from '@webex/test-helper-chai';
import {WebexHttpError} from '@webex/webex-core';
import {BrowserDetection} from '@webex/common';
import window from 'global/window';
import uuid from 'uuid';
import {omit} from 'lodash';
import {glob} from 'glob';
import {expect} from 'chai';
import {
  ClientEmailInput,
  ClientUserNameInput,
} from '@webex/internal-plugin-metrics/src/metrics.types';
import {
  CallDiagnosticLatencies,
  CallDiagnosticMetrics,
  getOSNameInternal,
  CallDiagnosticUtils,
  AutomatedUserUtils,
  config,
} from '../../../../src';

//@ts-ignore
global.window = {location: {hostname: 'whatever'}};
process.env.NODE_ENV = 'test';

const {getOSName, getOSVersion, getBrowserName, getBrowserVersion} = BrowserDetection();
const userAgent = `webex-js-sdk/test-webex-version client=Cantina; (os=${getOSName()}/${
  getOSVersion().split('.')[0]
})`;

describe('internal-plugin-metrics', () => {
  describe('CallDiagnosticMetrics', () => {
    var now = new Date();

    let cd: CallDiagnosticMetrics;
    let isAutomatedUserStub: sinon.SinonStub;

    const fakeMeeting = {
      id: '1',
      correlationId: 'correlationId',
      callStateForMetrics: {},
      environment: 'meeting_evn',
      locusUrl: 'locus/url',
      locusInfo: {
        fullState: {
          lastActive: 'lastActive',
          sessionId: 'locusSessionId',
        },
      },
      meetingInfo: {},
      getCurUserType: () => 'host',
    };

    const fakeMeeting2 = {
      ...fakeMeeting,
      id: '2',
      correlationId: 'correlationId2',
      callStateForMetrics: {loginType: 'fakeLoginType', joinFlowVersion: 'Other'},
    };

    const fakeMeeting3 = {
      ...fakeMeeting,
      id: '3',
      correlationId: 'correlationId3',
      sessionCorrelationId: 'sessionCorrelationId3',
    };

    const fakeMeeting4 = {
      ...fakeMeeting,
      id: '4',
      isoLocalClientMeetingJoinTime: 'testTimeString',
    };
    const fakeMeeting5 = {
      ...fakeMeeting,
      id: '5',
      correlationId: 'correlationId5',
      sessionCorrelationId: 'sessionCorrelationId5',
      userNameInput: 'test',
      emailInput: 'test@test.com',
    };

    const fakeMeeting6 = {
      ...fakeMeeting,
      id: '6',
      correlationId: 'correlationId6',
      callStateForMetrics: {meetingJoinPhase: 'in-meeting'},
    };

    const fakeMeetings = {
      1: fakeMeeting,
      2: fakeMeeting2,
      3: fakeMeeting3,
      4: fakeMeeting4,
      5: fakeMeeting5,
      6: fakeMeeting6,
    };

    let webex;

    beforeEach(() => {
      webex = {
        canAuthorize: true,
        version: 'webex-version',
        internal: {
          services: {
            get: () => 'locus-url',
          },
          metrics: {
            submitClientMetrics: sinon.stub(),
            config: {...config.metrics},
          },
          newMetrics: {},
          device: {
            userId: 'userId',
            url: 'deviceUrl',
            orgId: 'orgId',
          },
        },
        meetings: {
          config: {
            metrics: {
              clientType: 'TEAMS_CLIENT',
              subClientType: 'WEB_APP',
              clientName: 'Cantina',
            },
          },
          getBasicMeetingInformation: (id) => fakeMeetings[id],
          meetingCollection: {
            get: (meetingId) => {
              return {
                statsAnalyzer: {
                  getLocalIpAddress: () => {
                    if (meetingId) {
                      return '192.168.1.90';
                    }
                  },
                },
              };
            },
          },
          geoHintInfo: {
            clientAddress: '1.3.4.5',
            countryCode: 'UK',
          },
        },
        credentials: {
          isUnverifiedGuest: false,
        },
        prepareFetchOptions: sinon.stub().callsFake((opts: any) => ({...opts, foo: 'bar'})),
        request: sinon.stub().resolves({body: {}}),
        logger: {
          log: sinon.stub(),
          error: sinon.stub(),
        },
      };

      webex.internal.newMetrics.callDiagnosticLatencies = new CallDiagnosticLatencies(
        {},
        {parent: webex}
      );

      sinon.createSandbox();
      sinon.useFakeTimers(now.getTime());
      cd = new CallDiagnosticMetrics({}, {parent: webex});
      sinon.stub(uuid, 'v4').returns('my-fake-id');
      isAutomatedUserStub = sinon.stub(AutomatedUserUtils, 'isAutomatedUser').returns(false);
      cd.setDeviceInfo(webex.internal.device);
    });

    afterEach(() => {
      sinon.restore();
    });

    describe('#validator', () => {
      it('should have a validator function defined', () => {
        assert.isDefined(cd.validator);
      });
    });

    describe('#getOrigin', () => {
      it('should build origin correctly', () => {
        sinon.stub(CallDiagnosticUtils, 'anonymizeIPAddress').returns('1.1.1.1');
        //@ts-ignore
        const res = cd.getOrigin(
          {subClientType: 'WEB_APP', clientType: 'TEAMS_CLIENT'},
          fakeMeeting.id
        );

        assert.deepEqual(res, {
          clientInfo: {
            browser: getBrowserName(),
            browserVersion: getBrowserVersion(),
            clientType: 'TEAMS_CLIENT',
            clientVersion: 'webex-js-sdk/webex-version',
            publicNetworkPrefix: '1.1.1.1',
            localNetworkPrefix: '1.1.1.1',
            os: getOSNameInternal(),
            osVersion: getOSVersion() || 'unknown',
            subClientType: 'WEB_APP',
          },
          environment: 'meeting_evn',
          name: 'endpoint',
          networkType: 'unknown',
          userAgent,
        });
      });

      it('should build origin correctly with newEnvironment and createLaunchMethod', () => {
        sinon.stub(CallDiagnosticUtils, 'anonymizeIPAddress').returns('1.1.1.1');

        //@ts-ignore
        const res = cd.getOrigin(
          {
            subClientType: 'WEB_APP',
            clientType: 'TEAMS_CLIENT',
            newEnvironment: 'test-new-env',
            clientLaunchMethod: 'url-handler',
          },
          fakeMeeting.id
        );

        assert.deepEqual(res, {
          clientInfo: {
            browser: getBrowserName(),
            browserVersion: getBrowserVersion(),
            clientType: 'TEAMS_CLIENT',
            clientVersion: 'webex-js-sdk/webex-version',
            publicNetworkPrefix: '1.1.1.1',
            localNetworkPrefix: '1.1.1.1',
            os: getOSNameInternal(),
            osVersion: getOSVersion() || 'unknown',
            subClientType: 'WEB_APP',
            clientLaunchMethod: 'url-handler',
          },
          environment: 'meeting_evn',
          newEnvironment: 'test-new-env',
          name: 'endpoint',
          networkType: 'unknown',
          userAgent,
        });
      });

      it('should build origin correctly and environment can be passed in options', () => {
        sinon.stub(CallDiagnosticUtils, 'anonymizeIPAddress').returns('1.1.1.1');

        //@ts-ignore
        const res = cd.getOrigin(
          {
            subClientType: 'WEB_APP',
            clientType: 'TEAMS_CLIENT',
            clientLaunchMethod: 'url-handler',
            environment: 'test-env',
          },
          fakeMeeting.id
        );

        assert.deepEqual(res, {
          clientInfo: {
            browser: getBrowserName(),
            browserVersion: getBrowserVersion(),
            clientType: 'TEAMS_CLIENT',
            clientVersion: 'webex-js-sdk/webex-version',
            publicNetworkPrefix: '1.1.1.1',
            localNetworkPrefix: '1.1.1.1',
            os: getOSNameInternal(),
            osVersion: getOSVersion() || 'unknown',
            subClientType: 'WEB_APP',
            clientLaunchMethod: 'url-handler',
          },
          environment: 'test-env',
          name: 'endpoint',
          networkType: 'unknown',
          userAgent,
        });
      });

      it('should build origin correctly and vendorId can be passed in options', () => {
        sinon.stub(CallDiagnosticUtils, 'anonymizeIPAddress').returns('1.1.1.1');

        //@ts-ignore
        const res = cd.getOrigin(
          {
            subClientType: 'WEB_APP',
            clientType: 'TEAMS_CLIENT',
            clientLaunchMethod: 'url-handler',
            vendorId: 'GoogleMeet',
          },
          fakeMeeting.id
        );

        assert.deepEqual(res, {
          clientInfo: {
            browser: getBrowserName(),
            browserVersion: getBrowserVersion(),
            clientType: 'TEAMS_CLIENT',
            clientVersion: 'webex-js-sdk/webex-version',
            publicNetworkPrefix: '1.1.1.1',
            localNetworkPrefix: '1.1.1.1',
            os: getOSNameInternal(),
            osVersion: getOSVersion() || 'unknown',
            subClientType: 'WEB_APP',
            clientLaunchMethod: 'url-handler',
            vendorId: 'GoogleMeet',
          },
          environment: 'meeting_evn',
          name: 'endpoint',
          networkType: 'unknown',
          userAgent,
        });
      });

      it('should build origin correctly with browserLaunchMethod', () => {
        sinon.stub(CallDiagnosticUtils, 'anonymizeIPAddress').returns('1.1.1.1');

        //@ts-ignore
        const res = cd.getOrigin(
          {
            subClientType: 'WEB_APP',
            clientType: 'TEAMS_CLIENT',
            newEnvironment: 'test-new-env',
            clientLaunchMethod: 'url-handler',
            browserLaunchMethod: 'thinclient',
          },
          fakeMeeting.id
        );

        assert.deepEqual(res, {
          clientInfo: {
            browser: getBrowserName(),
            browserVersion: getBrowserVersion(),
            clientType: 'TEAMS_CLIENT',
            clientVersion: 'webex-js-sdk/webex-version',
            publicNetworkPrefix: '1.1.1.1',
            localNetworkPrefix: '1.1.1.1',
            os: getOSNameInternal(),
            osVersion: getOSVersion() || 'unknown',
            subClientType: 'WEB_APP',
            clientLaunchMethod: 'url-handler',
            browserLaunchMethod: 'thinclient',
          },
          environment: 'meeting_evn',
          newEnvironment: 'test-new-env',
          name: 'endpoint',
          networkType: 'unknown',
          userAgent,
        });
      });

      it('should build origin correctly with no meeting', () => {
        sinon.stub(CallDiagnosticUtils, 'anonymizeIPAddress').returns('1.1.1.1');

        //@ts-ignore
        const res = cd.getOrigin();

        assert.deepEqual(res, {
          clientInfo: {
            browser: getBrowserName(),
            browserVersion: getBrowserVersion(),
            clientType: 'TEAMS_CLIENT',
            clientVersion: 'webex-js-sdk/webex-version',
            publicNetworkPrefix: '1.1.1.1',
            localNetworkPrefix: '1.1.1.1',
            os: getOSNameInternal(),
            osVersion: getOSVersion() || 'unknown',
            subClientType: 'WEB_APP',
          },
          name: 'endpoint',
          networkType: 'unknown',
          userAgent,
        });
      });

      it('should build origin correctly when the meetings plugin is not available (before webex is ready)', () => {
        // meetings plugin, geoHintInfo and meetingCollection are all absent before webex.ready
        webex.meetings = undefined;

        //@ts-ignore
        const res = cd.getOrigin(
          {subClientType: 'WEB_APP', clientType: 'TEAMS_CLIENT'},
          fakeMeeting.id
        );

        assert.equal(res.clientInfo.clientType, 'TEAMS_CLIENT');
        assert.equal(res.clientInfo.subClientType, 'WEB_APP');
        assert.isUndefined(res.clientInfo.publicNetworkPrefix);
        assert.isUndefined(res.clientInfo.localNetworkPrefix);
        assert.equal(res.name, 'endpoint');
      });

      it('builds origin correctly, when overriding clientVersion', () => {
        webex.meetings.config.metrics.clientVersion = '43.9.0.1234';

        //@ts-ignore
        const res = cd.getOrigin(
          {subClientType: 'WEB_APP', clientType: 'TEAMS_CLIENT'},
          fakeMeeting.id
        );

        assert.deepEqual(res, {
          clientInfo: {
            browser: getBrowserName(),
            browserVersion: getBrowserVersion(),
            clientType: 'TEAMS_CLIENT',
            clientVersion: '43.9.0.1234',
            publicNetworkPrefix: '1.3.4.0',
            localNetworkPrefix: '192.168.1.80',
            majorVersion: 43,
            minorVersion: 9,
            os: getOSNameInternal(),
            osVersion: getOSVersion() || 'unknown',
            subClientType: 'WEB_APP',
          },
          environment: 'meeting_evn',
          name: 'endpoint',
          networkType: 'unknown',
          userAgent,
        });
      });

      it('builds origin correctly with browser details provided by the host client', () => {
        // host resolves wrapper browsers (WebOS, Electron) to the engine that determines capability
        webex.meetings.config.metrics.browser = 'WebOS Browser';
        webex.meetings.config.metrics.browserVersion = '108.0.0.0';

        //@ts-ignore
        const res = cd.getOrigin(
          {subClientType: 'WEB_APP', clientType: 'TEAMS_CLIENT'},
          fakeMeeting.id
        );

        assert.equal(res.clientInfo.browser, 'WebOS Browser');
        assert.equal(res.clientInfo.browserVersion, '108.0.0.0');
      });

      it('falls back to SDK browser detection when the host provides nothing', () => {
        //@ts-ignore
        const res = cd.getOrigin(
          {subClientType: 'WEB_APP', clientType: 'TEAMS_CLIENT'},
          fakeMeeting.id
        );

        assert.equal(res.clientInfo.browser, getBrowserName());
        assert.equal(res.clientInfo.browserVersion, getBrowserVersion());
      });

      it('builds origin correctly with the browser support flags from config', () => {
        // `false` is the meaningful "unsupported family" signal, so it must survive a truthy check
        webex.meetings.config.metrics.isSupportedBrowserFamily = false;
        webex.meetings.config.metrics.isOutdatedBrowserVersion = true;

        //@ts-ignore
        const res = cd.getOrigin(
          {subClientType: 'WEB_APP', clientType: 'TEAMS_CLIENT'},
          fakeMeeting.id
        );

        assert.deepEqual(res, {
          clientInfo: {
            browser: getBrowserName(),
            browserVersion: getBrowserVersion(),
            clientType: 'TEAMS_CLIENT',
            clientVersion: 'webex-js-sdk/webex-version',
            publicNetworkPrefix: '1.3.4.0',
            localNetworkPrefix: '192.168.1.80',
            os: getOSNameInternal(),
            osVersion: getOSVersion() || 'unknown',
            subClientType: 'WEB_APP',
            isSupportedBrowserFamily: false,
            isOutdatedBrowserVersion: true,
          },
          environment: 'meeting_evn',
          name: 'endpoint',
          networkType: 'unknown',
          userAgent,
        });
      });

      it('should build origin correctly with no meeting or stats analyzer', () => {
        //@ts-ignore
        const res = cd.getOrigin();

        assert.deepEqual(res, {
          clientInfo: {
            browser: getBrowserName(),
            browserVersion: getBrowserVersion(),
            clientType: 'TEAMS_CLIENT',
            clientVersion: 'webex-js-sdk/webex-version',
            publicNetworkPrefix: '1.3.4.0',
            localNetworkPrefix: undefined,
            os: getOSNameInternal(),
            osVersion: getOSVersion() || 'unknown',
            subClientType: 'WEB_APP',
          },
          name: 'endpoint',
          networkType: 'unknown',
          userAgent,
        });
      });
    });

    describe('#getIdentifiers', () => {
      it('should build identifiers correctly', () => {
        cd.device = {
          ...cd.device,
          config: {installationId: 'installationId'},
        };

        const res = cd.getIdentifiers({
          mediaConnections: [
            {mediaAgentAlias: 'mediaAgentAlias', mediaAgentGroupId: 'mediaAgentGroupId'},
          ],
          meeting: fakeMeeting,
        });

        assert.deepEqual(res, {
          correlationId: 'correlationId',
          deviceId: 'deviceUrl',
          locusId: 'url',
          locusSessionId: 'locusSessionId',
          locusStartTime: 'lastActive',
          locusUrl: 'locus/url',
          machineId: 'installationId',
          mediaAgentAlias: 'mediaAgentAlias',
          mediaAgentGroupId: 'mediaAgentGroupId',
          orgId: 'orgId',
          userId: 'userId',
        });
      });

      [undefined, null, '', false, 0].forEach((sessionCorrelationId) => {
        it(`should build identifiers correctly and not add session correlation id if it is falsy: ${sessionCorrelationId}`, () => {
          cd.device = {
            ...cd.device,
            config: {installationId: 'installationId'},
          };

          const res = cd.getIdentifiers({
            mediaConnections: [
              {mediaAgentAlias: 'mediaAgentAlias', mediaAgentGroupId: 'mediaAgentGroupId'},
            ],
            meeting: {...fakeMeeting, sessionCorrelationId},
            sessionCorrelationId: sessionCorrelationId as any,
          });

          assert.deepEqual(res, {
            correlationId: 'correlationId',
            deviceId: 'deviceUrl',
            locusId: 'url',
            locusSessionId: 'locusSessionId',
            locusStartTime: 'lastActive',
            locusUrl: 'locus/url',
            machineId: 'installationId',
            mediaAgentAlias: 'mediaAgentAlias',
            mediaAgentGroupId: 'mediaAgentGroupId',
            orgId: 'orgId',
            userId: 'userId',
          });
        });
      });

      it('should build identifiers correctly with sessionCorrelationID as a param', () => {
        cd.device = {
          ...cd.device,
          config: {installationId: 'installationId'},
        };

        const res = cd.getIdentifiers({
          mediaConnections: [
            {mediaAgentAlias: 'mediaAgentAlias', mediaAgentGroupId: 'mediaAgentGroupId'},
          ],
          meeting: fakeMeeting,
          sessionCorrelationId: 'sessionCorrelationId',
        });

        assert.deepEqual(res, {
          correlationId: 'correlationId',
          sessionCorrelationId: 'sessionCorrelationId',
          deviceId: 'deviceUrl',
          locusId: 'url',
          locusSessionId: 'locusSessionId',
          locusStartTime: 'lastActive',
          locusUrl: 'locus/url',
          machineId: 'installationId',
          mediaAgentAlias: 'mediaAgentAlias',
          mediaAgentGroupId: 'mediaAgentGroupId',
          orgId: 'orgId',
          userId: 'userId',
        });
      });

      it('should build identifiers correctly with sessionCorrelationID as a param and a meeting with session correlation id, and the param should take precedence', () => {
        cd.device = {
          ...cd.device,
          config: {installationId: 'installationId'},
        };

        const res = cd.getIdentifiers({
          mediaConnections: [
            {mediaAgentAlias: 'mediaAgentAlias', mediaAgentGroupId: 'mediaAgentGroupId'},
          ],
          meeting: {...fakeMeeting, sessionCorrelationId: 'sessionCorrelationId1'},
          sessionCorrelationId: 'sessionCorrelationId',
        });

        assert.deepEqual(res, {
          correlationId: 'correlationId',
          sessionCorrelationId: 'sessionCorrelationId',
          deviceId: 'deviceUrl',
          locusId: 'url',
          locusSessionId: 'locusSessionId',
          locusStartTime: 'lastActive',
          locusUrl: 'locus/url',
          machineId: 'installationId',
          mediaAgentAlias: 'mediaAgentAlias',
          mediaAgentGroupId: 'mediaAgentGroupId',
          orgId: 'orgId',
          userId: 'userId',
        });
      });

      it('should build identifiers correctly with a meeting that has meetingInfo with a webexConferenceIdStr and globalMeetingId, and that should take precedence over the options passed to it', () => {
        const res = cd.getIdentifiers({
          mediaConnections: [
            {mediaAgentAlias: 'mediaAgentAlias', mediaAgentGroupId: 'mediaAgentGroupId'},
          ],
          webexConferenceIdStr: 'webexConferenceIdStr',
          sessionCorrelationId: 'sessionCorrelationId',
          globalMeetingId: 'globalMeetingId',
          meeting: {
            ...fakeMeeting,
            meetingInfo: {
              ...fakeMeeting.meetingInfo,
              confID: 'webexConferenceIdStr1',
              meetingId: 'globalMeetingId1',
            },
          },
        });

        assert.deepEqual(res, {
          correlationId: 'correlationId',
          webexConferenceIdStr: 'webexConferenceIdStr1',
          sessionCorrelationId: 'sessionCorrelationId',
          globalMeetingId: 'globalMeetingId1',
          deviceId: 'deviceUrl',
          locusId: 'url',
          locusSessionId: 'locusSessionId',
          locusStartTime: 'lastActive',
          locusUrl: 'locus/url',
          mediaAgentAlias: 'mediaAgentAlias',
          mediaAgentGroupId: 'mediaAgentGroupId',
          orgId: 'orgId',
          userId: 'userId',
        });
      });

      it('should build identifiers correctly with a meeting that has meetingInfo with a webexConferenceIdStr and globalMeetingId, and that should take precedence over the options passed to it', () => {
        const res = cd.getIdentifiers({
          mediaConnections: [
            {mediaAgentAlias: 'mediaAgentAlias', mediaAgentGroupId: 'mediaAgentGroupId'},
          ],
          webexConferenceIdStr: 'webexConferenceIdStr',
          globalMeetingId: 'globalMeetingId',
          meeting: {
            ...fakeMeeting,
            meetingInfo: {
              ...fakeMeeting.meetingInfo,
              confIdStr: 'webexConferenceIdStr1',
              meetingId: 'globalMeetingId1',
            },
          },
        });

        assert.deepEqual(res, {
          correlationId: 'correlationId',
          webexConferenceIdStr: 'webexConferenceIdStr1',
          globalMeetingId: 'globalMeetingId1',
          deviceId: 'deviceUrl',
          locusId: 'url',
          locusSessionId: 'locusSessionId',
          locusStartTime: 'lastActive',
          locusUrl: 'locus/url',
          mediaAgentAlias: 'mediaAgentAlias',
          mediaAgentGroupId: 'mediaAgentGroupId',
          orgId: 'orgId',
          userId: 'userId',
        });
      });

      it('should build identifiers correctly with a meeting that has meetingInfo with siteName', () => {
        const res = cd.getIdentifiers({
          mediaConnections: [
            {mediaAgentAlias: 'mediaAgentAlias', mediaAgentGroupId: 'mediaAgentGroupId'},
          ],
          webexConferenceIdStr: 'webexConferenceIdStr',
          globalMeetingId: 'globalMeetingId',
          meeting: {
            ...fakeMeeting,
            meetingInfo: {
              ...fakeMeeting.meetingInfo,
              confIdStr: 'webexConferenceIdStr1',
              meetingId: 'globalMeetingId1',
              siteName: 'siteName1',
            },
          },
        });

        assert.deepEqual(res, {
          correlationId: 'correlationId',
          webexConferenceIdStr: 'webexConferenceIdStr1',
          globalMeetingId: 'globalMeetingId1',
          deviceId: 'deviceUrl',
          locusId: 'url',
          locusStartTime: 'lastActive',
          locusSessionId: 'locusSessionId',
          locusUrl: 'locus/url',
          mediaAgentAlias: 'mediaAgentAlias',
          mediaAgentGroupId: 'mediaAgentGroupId',
          orgId: 'orgId',
          userId: 'userId',
          webexSiteName: 'siteName1',
        });
      });

      it('should build identifiers correctly with a meeting that has meetingInfo with locusClusterUrl', () => {
        const res = cd.getIdentifiers({
          mediaConnections: [
            {mediaAgentAlias: 'mediaAgentAlias', mediaAgentGroupId: 'mediaAgentGroupId'},
          ],
          meeting: {
            ...fakeMeeting,
            meetingInfo: {
              ...fakeMeeting.meetingInfo,
              locusClusterUrl: 'locus-k.wbx2.com',
            },
          },
        });

        assert.deepEqual(res, {
          correlationId: 'correlationId',
          deviceId: 'deviceUrl',
          locusCluster: 'locus-k.wbx2.com',
          locusId: 'url',
          locusSessionId: 'locusSessionId',
          locusStartTime: 'lastActive',
          locusUrl: 'locus/url',
          mediaAgentAlias: 'mediaAgentAlias',
          mediaAgentGroupId: 'mediaAgentGroupId',
          orgId: 'orgId',
          userId: 'userId',
        });
      });

      it('should build identifiers correctly given locusCluster', () => {
        const res = cd.getIdentifiers({
          correlationId: 'correlationId',
          locusCluster: 'locus-k.wbx2.com',
        });

        assert.deepEqual(res, {
          correlationId: 'correlationId',
          deviceId: 'deviceUrl',
          locusCluster: 'locus-k.wbx2.com',
          locusUrl: 'locus-url',
          orgId: 'orgId',
          userId: 'userId',
        });
      });

      it('should prefer meetingInfo locusClusterUrl over the locusCluster option', () => {
        const res = cd.getIdentifiers({
          meeting: {
            ...fakeMeeting,
            meetingInfo: {...fakeMeeting.meetingInfo, locusClusterUrl: 'locus-k.wbx2.com'},
          },
          locusCluster: 'locus-a.wbx2.com',
        });

        assert.equal(res.locusCluster, 'locus-k.wbx2.com');
      });

      it('should build identifiers correctly with a meeting that has sessionCorrelationId', () => {
        const res = cd.getIdentifiers({
          mediaConnections: [
            {mediaAgentAlias: 'mediaAgentAlias', mediaAgentGroupId: 'mediaAgentGroupId'},
          ],
          webexConferenceIdStr: 'webexConferenceIdStr',
          globalMeetingId: 'globalMeetingId',
          meeting: {
            ...fakeMeeting,
            sessionCorrelationId: 'sessionCorrelationId1',
            meetingInfo: {
              ...fakeMeeting.meetingInfo,
              confIdStr: 'webexConferenceIdStr1',
              meetingId: 'globalMeetingId1',
              siteName: 'siteName1',
            },
          },
        });

        assert.deepEqual(res, {
          correlationId: 'correlationId',
          sessionCorrelationId: 'sessionCorrelationId1',
          webexConferenceIdStr: 'webexConferenceIdStr1',
          globalMeetingId: 'globalMeetingId1',
          deviceId: 'deviceUrl',
          locusId: 'url',
          locusSessionId: 'locusSessionId',
          locusStartTime: 'lastActive',
          locusUrl: 'locus/url',
          mediaAgentAlias: 'mediaAgentAlias',
          mediaAgentGroupId: 'mediaAgentGroupId',
          orgId: 'orgId',
          userId: 'userId',
          webexSiteName: 'siteName1',
        });
      });

      it('should build identifiers correctly given webexConferenceIdStr', () => {
        const res = cd.getIdentifiers({
          correlationId: 'correlationId',
          webexConferenceIdStr: 'webexConferenceIdStr1',
        });

        assert.deepEqual(res, {
          correlationId: 'correlationId',
          webexConferenceIdStr: 'webexConferenceIdStr1',
          deviceId: 'deviceUrl',
          locusUrl: 'locus-url',
          orgId: 'orgId',
          userId: 'userId',
        });
      });

      it('should build identifiers correctly given globalMeetingId', () => {
        const res = cd.getIdentifiers({
          correlationId: 'correlationId',
          globalMeetingId: 'globalMeetingId1',
        });

        assert.deepEqual(res, {
          correlationId: 'correlationId',
          globalMeetingId: 'globalMeetingId1',
          deviceId: 'deviceUrl',
          locusUrl: 'locus-url',
          orgId: 'orgId',
          userId: 'userId',
        });
      });

      it('should build identifiers correctly given correlationId', () => {
        const res = cd.getIdentifiers({
          correlationId: 'correlationId',
        });

        assert.deepEqual(res, {
          correlationId: 'correlationId',
          deviceId: 'deviceUrl',
          locusUrl: 'locus-url',
          orgId: 'orgId',
          userId: 'userId',
        });
      });

      it('should build identifiers correctly given sessionCorrelationId', () => {
        const res = cd.getIdentifiers({
          correlationId: 'correlationId',
          sessionCorrelationId: 'sessionCorrelationId',
        });

        assert.deepEqual(res, {
          correlationId: 'correlationId',
          sessionCorrelationId: 'sessionCorrelationId',
          deviceId: 'deviceUrl',
          locusUrl: 'locus-url',
          orgId: 'orgId',
          userId: 'userId',
        });
      });

      it('should throw Error if correlationId is missing', () => {
        assert.throws(() =>
          cd.getIdentifiers({
            mediaConnections: [
              {mediaAgentAlias: 'mediaAgentAlias', mediaAgentGroupId: 'mediaAgentGroupId'},
            ],
            meeting: {...fakeMeeting, correlationId: undefined},
          })
        );
      });

      it('should build identifiers correctly given preLoginId and no device userId available', () => {
        cd.device.userId = undefined;

        const res = cd.getIdentifiers({
          correlationId: 'correlationId',
          preLoginId: 'preLoginId',
        });

        assert.deepEqual(res, {
          correlationId: 'correlationId',
          locusUrl: 'locus-url',
          deviceId: 'deviceUrl',
          orgId: 'orgId',
          userId: 'preLoginId',
        });
      });

      it('should use the userId from credentials when no device userId is available', () => {
        cd.device.userId = undefined;
        webex.credentials.getUserId = sinon.stub().returns('credentials-user-id');

        const res = cd.getIdentifiers({
          correlationId: 'correlationId',
        });

        assert.deepEqual(res, {
          correlationId: 'correlationId',
          locusUrl: 'locus-url',
          deviceId: 'deviceUrl',
          orgId: 'orgId',
          userId: 'credentials-user-id',
        });
      });

      it('should prefer the device userId over the credentials userId', () => {
        webex.credentials.getUserId = sinon.stub().returns('credentials-user-id');

        const res = cd.getIdentifiers({
          correlationId: 'correlationId',
        });

        assert.equal(res.userId, 'userId');
        assert.notCalled(webex.credentials.getUserId);
      });

      it('should fall back to preLoginId when neither the device nor credentials provide a userId', () => {
        cd.device.userId = undefined;
        webex.credentials.getUserId = sinon.stub().throws(new Error('no user token available'));

        const res = cd.getIdentifiers({
          correlationId: 'correlationId',
          preLoginId: 'preLoginId',
        });

        assert.equal(res.userId, 'preLoginId');
      });
    });

    describe('#getUserIdFromCredentials', () => {
      it('should return the userId from credentials', () => {
        webex.credentials.getUserId = sinon.stub().returns('credentials-user-id');

        assert.equal(cd.getUserIdFromCredentials(), 'credentials-user-id');
      });

      it('should return undefined when credentials cannot provide a userId', () => {
        webex.credentials.getUserId = sinon.stub().throws(new Error('no user token available'));

        assert.isUndefined(cd.getUserIdFromCredentials());
      });
    });

    it('should prepare diagnostic event successfully', () => {
      const options = {meetingId: fakeMeeting.id};
      const getOriginStub = sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
      const clearEmptyKeysRecursivelyStub = sinon.stub(
        CallDiagnosticUtils,
        'clearEmptyKeysRecursively'
      );

      const res = cd.prepareDiagnosticEvent(
        {
          canProceed: false,
          identifiers: {
            correlationId: 'id',
            webexConferenceIdStr: 'webexConferenceIdStr1',
            globalMeetingId: 'globalMeetingId1',
          },
          name: 'client.alert.displayed',
        },
        options
      );

      assert.calledWith(getOriginStub, options, options.meetingId);
      assert.calledOnce(clearEmptyKeysRecursivelyStub);
      assert.deepEqual(res, {
        event: {
          canProceed: false,
          identifiers: {
            correlationId: 'id',
            webexConferenceIdStr: 'webexConferenceIdStr1',
            globalMeetingId: 'globalMeetingId1',
          },
          name: 'client.alert.displayed',
        },
        eventId: 'my-fake-id',
        origin: {
          origin: 'fake-origin',
        },
        originTime: {
          sent: 'not_defined_yet',
          triggered: now.toISOString(),
        },
        senderCountryCode: 'UK',
        version: 1,
      });
    });

    it('should prepare diagnostic event successfully when triggeredTime is supplied in the options object', () => {
      const options = {meetingId: fakeMeeting.id, triggeredTime: 'fake-triggered-time'};
      const getOriginStub = sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
      const clearEmptyKeysRecursivelyStub = sinon.stub(
        CallDiagnosticUtils,
        'clearEmptyKeysRecursively'
      );

      const res = cd.prepareDiagnosticEvent(
        {
          canProceed: false,
          identifiers: {
            correlationId: 'id',
            webexConferenceIdStr: 'webexConferenceIdStr1',
            globalMeetingId: 'globalMeetingId1',
          },
          name: 'client.alert.displayed',
        },
        options
      );

      assert.calledWith(getOriginStub, options, options.meetingId);
      assert.calledOnce(clearEmptyKeysRecursivelyStub);
      assert.deepEqual(res, {
        event: {
          canProceed: false,
          identifiers: {
            correlationId: 'id',
            webexConferenceIdStr: 'webexConferenceIdStr1',
            globalMeetingId: 'globalMeetingId1',
          },
          name: 'client.alert.displayed',
        },
        eventId: 'my-fake-id',
        origin: {
          origin: 'fake-origin',
        },
        originTime: {
          sent: 'not_defined_yet',
          triggered: 'fake-triggered-time',
        },
        senderCountryCode: 'UK',
        version: 1,
      });
    });

    describe('#prepareDiagnosticEvent isAutomatedUser field', () => {
      it('should set isAutomatedUser to false when window is not defined', () => {
        const options = {meetingId: fakeMeeting.id};
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});

        const res = cd.prepareDiagnosticEvent(
          {
            canProceed: true,
            identifiers: {correlationId: 'test-id'},
            name: 'client.alert.displayed',
            isAutomatedUser: false,
            userActivation: undefined,
          },
          options
        );

        // In the test environment, isAutomatedUser should be false since we're not in a webdriver environment
        assert.isFalse(
          res.event.isAutomatedUser,
          'isAutomatedUser should be false in non-webdriver test environment'
        );
      });

      it('should include isAutomatedUser field in the returned event', () => {
        const options = {meetingId: fakeMeeting.id};
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});

        const res = cd.prepareDiagnosticEvent(
          {
            canProceed: true,
            identifiers: {correlationId: 'test-id'},
            name: 'client.alert.displayed',
            isAutomatedUser: false,
            userActivation: undefined,
          },
          options
        );

        // Verify the isAutomatedUser field is present in the event
        assert.isDefined(res.event.isAutomatedUser, 'isAutomatedUser field should be defined');
        assert.isBoolean(res.event.isAutomatedUser, 'isAutomatedUser should be a boolean');
      });

      it('should set isAutomatedUser to true when the user is automated', () => {
        isAutomatedUserStub.returns(true);
        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
        cd.setMercuryConnectedStatus(true);

        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options: {correlationId: 'correlationId'},
        });

        assert.isTrue(
          prepareDiagnosticEventSpy.firstCall.args[0].isAutomatedUser,
          'isAutomatedUser should be true for an automated user'
        );
      });
    });

    describe('#getUserActivation', () => {
      let originalDescriptor;

      beforeEach(() => {
        originalDescriptor = Object.getOwnPropertyDescriptor(global, 'navigator');
      });

      afterEach(() => {
        if (originalDescriptor) {
          Object.defineProperty(global, 'navigator', originalDescriptor);
        } else {
          delete (global as any).navigator;
        }
      });

      it('should return the userActivation state when navigator.userActivation is available', () => {
        Object.defineProperty(global, 'navigator', {
          value: {userActivation: {hasBeenActive: true, isActive: false}},
          configurable: true,
          writable: true,
        });

        assert.deepEqual(cd.getUserActivation(), {hasBeenActive: true, isActive: false});
      });

      it('should return undefined when navigator.userActivation is not available', () => {
        Object.defineProperty(global, 'navigator', {
          value: {},
          configurable: true,
          writable: true,
        });

        assert.isUndefined(cd.getUserActivation());
      });
    });

    describe('#submitClientEvent', () => {
      it('should submit client event successfully with meetingId', () => {
        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');
        const generateClientEventErrorPayloadSpy = sinon.spy(cd, 'generateClientEventErrorPayload');
        const getIdentifiersSpy = sinon.spy(cd, 'getIdentifiers');
        const getSubServiceTypeSpy = sinon.spy(cd, 'getSubServiceType');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
        const validatorSpy = sinon.spy(cd, 'validator');
        const options = {
          meetingId: fakeMeeting.id,
          mediaConnections: [{mediaAgentAlias: 'alias', mediaAgentGroupId: '1'}],
        };
        cd.setMercuryConnectedStatus(true);

        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        assert.called(getIdentifiersSpy);
        assert.calledWith(getIdentifiersSpy, {
          meeting: fakeMeeting,
          mediaConnections: [{mediaAgentAlias: 'alias', mediaAgentGroupId: '1'}],
          webexConferenceIdStr: undefined,
          sessionCorrelationId: undefined,
          globalMeetingId: undefined,
          locusCluster: undefined,
        });
        assert.notCalled(generateClientEventErrorPayloadSpy);
        assert.calledWith(
          prepareDiagnosticEventSpy,
          {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              mediaAgentAlias: 'alias',
              mediaAgentGroupId: '1',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          options
        );
        assert.calledWith(submitToCallDiagnosticsSpy, {
          event: {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              mediaAgentAlias: 'alias',
              mediaAgentGroupId: '1',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          eventId: 'my-fake-id',
          origin: {
            origin: 'fake-origin',
          },
          originTime: {
            sent: 'not_defined_yet',
            triggered: now.toISOString(),
          },
          senderCountryCode: 'UK',
          version: 1,
        });
        assert.calledWith(validatorSpy, {
          type: 'ce',
          event: {
            event: {
              canProceed: true,
              eventData: {
                webClientDomain: 'whatever',
                isMercuryConnected: true,
              },
              identifiers: {
                correlationId: 'correlationId',
                deviceId: 'deviceUrl',
                locusId: 'url',
                locusSessionId: 'locusSessionId',
                locusStartTime: 'lastActive',
                locusUrl: 'locus/url',
                mediaAgentAlias: 'alias',
                mediaAgentGroupId: '1',
                orgId: 'orgId',
                userId: 'userId',
              },
              loginType: 'login-ci',
              telemetryOptOut: undefined,
              name: 'client.alert.displayed',
              userType: 'host',
              isConvergedArchitectureEnabled: undefined,
              webexSubServiceType: undefined,
              webClientPreload: undefined,
              isVipMeeting: false,
              isAutomatedUser: false,
              userActivation: undefined,
            },
            eventId: 'my-fake-id',
            origin: {
              origin: 'fake-origin',
            },
            originTime: {
              sent: 'not_defined_yet',
              triggered: now.toISOString(),
            },
            senderCountryCode: 'UK',
            version: 1,
          },
        });

        const webexLoggerLogCalls = webex.logger.log.getCalls();
        assert.deepEqual(webexLoggerLogCalls[1].args, [
          'call-diagnostic-events -> ',
          'CallDiagnosticMetrics: @submitClientEvent. Submit Client Event CA event.',
          `name: client.alert.displayed`,
        ]);
      });

      it('should submit client event correctly when mercury is not connected', () => {
        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');
        const generateClientEventErrorPayloadSpy = sinon.spy(cd, 'generateClientEventErrorPayload');
        const getIdentifiersSpy = sinon.spy(cd, 'getIdentifiers');
        const getSubServiceTypeSpy = sinon.spy(cd, 'getSubServiceType');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
        const validatorSpy = sinon.spy(cd, 'validator');
        const options = {
          meetingId: fakeMeeting.id,
          mediaConnections: [{mediaAgentAlias: 'alias', mediaAgentGroupId: '1'}],
        };
        cd.setMercuryConnectedStatus(false);
        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        assert.called(getIdentifiersSpy);
        assert.calledWith(getIdentifiersSpy, {
          meeting: fakeMeeting,
          mediaConnections: [{mediaAgentAlias: 'alias', mediaAgentGroupId: '1'}],
          webexConferenceIdStr: undefined,
          sessionCorrelationId: undefined,
          globalMeetingId: undefined,
          locusCluster: undefined,
        });
        assert.notCalled(generateClientEventErrorPayloadSpy);
        assert.calledWith(
          prepareDiagnosticEventSpy,
          {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: false,
            },
            identifiers: {
              correlationId: 'correlationId',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              mediaAgentAlias: 'alias',
              mediaAgentGroupId: '1',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          options
        );
        assert.calledWith(submitToCallDiagnosticsSpy, {
          event: {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: false,
            },
            identifiers: {
              correlationId: 'correlationId',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              mediaAgentAlias: 'alias',
              mediaAgentGroupId: '1',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          eventId: 'my-fake-id',
          origin: {
            origin: 'fake-origin',
          },
          originTime: {
            sent: 'not_defined_yet',
            triggered: now.toISOString(),
          },
          senderCountryCode: 'UK',
          version: 1,
        });
        assert.calledWith(validatorSpy, {
          type: 'ce',
          event: {
            event: {
              canProceed: true,
              eventData: {
                webClientDomain: 'whatever',
                isMercuryConnected: false,
              },
              identifiers: {
                correlationId: 'correlationId',
                deviceId: 'deviceUrl',
                locusId: 'url',
                locusSessionId: 'locusSessionId',
                locusStartTime: 'lastActive',
                locusUrl: 'locus/url',
                mediaAgentAlias: 'alias',
                mediaAgentGroupId: '1',
                orgId: 'orgId',
                userId: 'userId',
              },
              loginType: 'login-ci',
              telemetryOptOut: undefined,
              name: 'client.alert.displayed',
              userType: 'host',
              isConvergedArchitectureEnabled: undefined,
              webexSubServiceType: undefined,
              webClientPreload: undefined,
              isVipMeeting: false,
              isAutomatedUser: false,
              userActivation: undefined,
            },
            eventId: 'my-fake-id',
            origin: {
              origin: 'fake-origin',
            },
            originTime: {
              sent: 'not_defined_yet',
              triggered: now.toISOString(),
            },
            senderCountryCode: 'UK',
            version: 1,
          },
        });

        const webexLoggerLogCalls = webex.logger.log.getCalls();
        assert.deepEqual(webexLoggerLogCalls[1].args, [
          'call-diagnostic-events -> ',
          'CallDiagnosticMetrics: @submitClientEvent. Submit Client Event CA event.',
          `name: client.alert.displayed`,
        ]);
      });

      it('should submit client event successfully with meetingId which has a sessionCorrelationId', () => {
        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');
        const generateClientEventErrorPayloadSpy = sinon.spy(cd, 'generateClientEventErrorPayload');
        const getIdentifiersSpy = sinon.spy(cd, 'getIdentifiers');
        const getSubServiceTypeSpy = sinon.spy(cd, 'getSubServiceType');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
        const validatorSpy = sinon.spy(cd, 'validator');
        const options = {
          meetingId: fakeMeeting3.id,
          mediaConnections: [{mediaAgentAlias: 'alias', mediaAgentGroupId: '1'}],
        };
        cd.setMercuryConnectedStatus(true);
        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        assert.called(getIdentifiersSpy);
        assert.calledWith(getIdentifiersSpy, {
          meeting: {...fakeMeeting3, sessionCorrelationId: 'sessionCorrelationId3'},
          mediaConnections: [{mediaAgentAlias: 'alias', mediaAgentGroupId: '1'}],
          webexConferenceIdStr: undefined,
          globalMeetingId: undefined,
          sessionCorrelationId: undefined,
          locusCluster: undefined,
        });
        assert.notCalled(generateClientEventErrorPayloadSpy);
        assert.calledWith(
          prepareDiagnosticEventSpy,
          {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId3',
              sessionCorrelationId: 'sessionCorrelationId3',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              mediaAgentAlias: 'alias',
              mediaAgentGroupId: '1',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          options
        );
        assert.calledWith(submitToCallDiagnosticsSpy, {
          event: {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId3',
              sessionCorrelationId: 'sessionCorrelationId3',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              mediaAgentAlias: 'alias',
              mediaAgentGroupId: '1',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          eventId: 'my-fake-id',
          origin: {
            origin: 'fake-origin',
          },
          originTime: {
            sent: 'not_defined_yet',
            triggered: now.toISOString(),
          },
          senderCountryCode: 'UK',
          version: 1,
        });
        assert.calledWith(validatorSpy, {
          type: 'ce',
          event: {
            event: {
              canProceed: true,
              eventData: {
                webClientDomain: 'whatever',
                isMercuryConnected: true,
              },
              identifiers: {
                correlationId: 'correlationId3',
                sessionCorrelationId: 'sessionCorrelationId3',
                deviceId: 'deviceUrl',
                locusId: 'url',
                locusSessionId: 'locusSessionId',
                locusStartTime: 'lastActive',
                locusUrl: 'locus/url',
                mediaAgentAlias: 'alias',
                mediaAgentGroupId: '1',
                orgId: 'orgId',
                userId: 'userId',
              },
              loginType: 'login-ci',
              telemetryOptOut: undefined,
              name: 'client.alert.displayed',
              userType: 'host',
              isConvergedArchitectureEnabled: undefined,
              webexSubServiceType: undefined,
              webClientPreload: undefined,
              isVipMeeting: false,
              isAutomatedUser: false,
              userActivation: undefined,
            },
            eventId: 'my-fake-id',
            origin: {
              origin: 'fake-origin',
            },
            originTime: {
              sent: 'not_defined_yet',
              triggered: now.toISOString(),
            },
            senderCountryCode: 'UK',
            version: 1,
          },
        });

        const webexLoggerLogCalls = webex.logger.log.getCalls();
        assert.deepEqual(webexLoggerLogCalls[1].args, [
          'call-diagnostic-events -> ',
          'CallDiagnosticMetrics: @submitClientEvent. Submit Client Event CA event.',
          `name: client.alert.displayed`,
        ]);
      });

      it('should submit client event successfully with meetingId which has a meetingJoinedTime', () => {
        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');
        const generateClientEventErrorPayloadSpy = sinon.spy(cd, 'generateClientEventErrorPayload');
        const getIdentifiersSpy = sinon.spy(cd, 'getIdentifiers');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
        const validatorSpy = sinon.spy(cd, 'validator');
        const options = {
          meetingId: fakeMeeting4.id,
          mediaConnections: [{mediaAgentAlias: 'alias', mediaAgentGroupId: '1'}],
        };
        cd.setMercuryConnectedStatus(true);
        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        assert.called(getIdentifiersSpy);
        assert.calledWith(getIdentifiersSpy, {
          meeting: {...fakeMeeting4},
          mediaConnections: [{mediaAgentAlias: 'alias', mediaAgentGroupId: '1'}],
          webexConferenceIdStr: undefined,
          globalMeetingId: undefined,
          sessionCorrelationId: undefined,
          locusCluster: undefined,
        });
        assert.notCalled(generateClientEventErrorPayloadSpy);
        assert.calledWith(
          prepareDiagnosticEventSpy,
          {
            meetingJoinedTime: fakeMeeting4.isoLocalClientMeetingJoinTime,
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              mediaAgentAlias: 'alias',
              mediaAgentGroupId: '1',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            webClientPreload: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          options
        );
        assert.calledWith(submitToCallDiagnosticsSpy, {
          event: {
            meetingJoinedTime: fakeMeeting4.isoLocalClientMeetingJoinTime,
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              mediaAgentAlias: 'alias',
              mediaAgentGroupId: '1',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            webClientPreload: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          eventId: 'my-fake-id',
          origin: {
            origin: 'fake-origin',
          },
          originTime: {
            sent: 'not_defined_yet',
            triggered: now.toISOString(),
          },
          senderCountryCode: 'UK',
          version: 1,
        });
        assert.calledWith(validatorSpy, {
          type: 'ce',
          event: {
            event: {
              meetingJoinedTime: fakeMeeting4.isoLocalClientMeetingJoinTime,
              canProceed: true,
              eventData: {
                webClientDomain: 'whatever',
                isMercuryConnected: true,
              },
              identifiers: {
                correlationId: 'correlationId',
                deviceId: 'deviceUrl',
                locusId: 'url',
                locusSessionId: 'locusSessionId',
                locusStartTime: 'lastActive',
                locusUrl: 'locus/url',
                mediaAgentAlias: 'alias',
                mediaAgentGroupId: '1',
                orgId: 'orgId',
                userId: 'userId',
              },
              loginType: 'login-ci',
              telemetryOptOut: undefined,
              webClientPreload: undefined,
              name: 'client.alert.displayed',
              userType: 'host',
              isConvergedArchitectureEnabled: undefined,
              webexSubServiceType: undefined,
              isVipMeeting: false,
              isAutomatedUser: false,
              userActivation: undefined,
            },
            eventId: 'my-fake-id',
            origin: {
              origin: 'fake-origin',
            },
            originTime: {
              sent: 'not_defined_yet',
              triggered: now.toISOString(),
            },
            senderCountryCode: 'UK',
            version: 1,
          },
        });

        const webexLoggerLogCalls = webex.logger.log.getCalls();
        assert.deepEqual(webexLoggerLogCalls[1].args, [
          'call-diagnostic-events -> ',
          'CallDiagnosticMetrics: @submitClientEvent. Submit Client Event CA event.',
          `name: client.alert.displayed`,
        ]);
      });

      it('should submit client event successfully with meetingId which has emailInput and userNameInput', () => {
        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');
        const generateClientEventErrorPayloadSpy = sinon.spy(cd, 'generateClientEventErrorPayload');
        const getIdentifiersSpy = sinon.spy(cd, 'getIdentifiers');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
        const validatorSpy = sinon.spy(cd, 'validator');
        const options = {
          meetingId: fakeMeeting5.id,
          mediaConnections: [{mediaAgentAlias: 'alias', mediaAgentGroupId: '1'}],
        };
        cd.setMercuryConnectedStatus(true);
        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        assert.called(getIdentifiersSpy);
        assert.calledWith(getIdentifiersSpy, {
          meeting: {...fakeMeeting5, sessionCorrelationId: 'sessionCorrelationId5'},
          mediaConnections: [{mediaAgentAlias: 'alias', mediaAgentGroupId: '1'}],
          webexConferenceIdStr: undefined,
          globalMeetingId: undefined,
          sessionCorrelationId: undefined,
          locusCluster: undefined,
        });
        assert.notCalled(generateClientEventErrorPayloadSpy);
        assert.calledWith(
          prepareDiagnosticEventSpy,
          {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId5',
              sessionCorrelationId: 'sessionCorrelationId5',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              mediaAgentAlias: 'alias',
              mediaAgentGroupId: '1',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            userNameInput: 'test',
            emailInput: 'test@test.com',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          options
        );
        assert.calledWith(submitToCallDiagnosticsSpy, {
          event: {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId5',
              sessionCorrelationId: 'sessionCorrelationId5',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              mediaAgentAlias: 'alias',
              mediaAgentGroupId: '1',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            userNameInput: 'test',
            emailInput: 'test@test.com',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          eventId: 'my-fake-id',
          origin: {
            origin: 'fake-origin',
          },
          originTime: {
            sent: 'not_defined_yet',
            triggered: now.toISOString(),
          },
          senderCountryCode: 'UK',
          version: 1,
        });
        assert.calledWith(validatorSpy, {
          type: 'ce',
          event: {
            event: {
              canProceed: true,
              eventData: {
                webClientDomain: 'whatever',
                isMercuryConnected: true,
              },
              identifiers: {
                correlationId: 'correlationId5',
                sessionCorrelationId: 'sessionCorrelationId5',
                deviceId: 'deviceUrl',
                locusId: 'url',
                locusSessionId: 'locusSessionId',
                locusStartTime: 'lastActive',
                locusUrl: 'locus/url',
                mediaAgentAlias: 'alias',
                mediaAgentGroupId: '1',
                orgId: 'orgId',
                userId: 'userId',
              },
              loginType: 'login-ci',
              telemetryOptOut: undefined,
              name: 'client.alert.displayed',
              userType: 'host',
              userNameInput: 'test',
              emailInput: 'test@test.com',
              isConvergedArchitectureEnabled: undefined,
              webexSubServiceType: undefined,
              webClientPreload: undefined,
              isVipMeeting: false,
              isAutomatedUser: false,
              userActivation: undefined,
            },
            eventId: 'my-fake-id',
            origin: {
              origin: 'fake-origin',
            },
            originTime: {
              sent: 'not_defined_yet',
              triggered: now.toISOString(),
            },
            senderCountryCode: 'UK',
            version: 1,
          },
        });

        const webexLoggerLogCalls = webex.logger.log.getCalls();
        assert.deepEqual(webexLoggerLogCalls[1].args, [
          'call-diagnostic-events -> ',
          'CallDiagnosticMetrics: @submitClientEvent. Submit Client Event CA event.',
          `name: client.alert.displayed`,
        ]);
      });

      it('should log browser data, but only for the first call diagnostic event', () => {
        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');
        const generateClientEventErrorPayloadSpy = sinon.spy(cd, 'generateClientEventErrorPayload');
        const getIdentifiersSpy = sinon.spy(cd, 'getIdentifiers');
        const getSubServiceTypeSpy = sinon.spy(cd, 'getSubServiceType');
        const validatorSpy = sinon.spy(cd, 'validator');

        Object.defineProperty(global, 'navigator', {
          value: {
            userAgent,
          },
          configurable: true,
        });

        sinon.stub(bowser, 'getParser').returns(userAgent);

        const options = {
          meetingId: fakeMeeting.id,
          mediaConnections: [{mediaAgentAlias: 'alias', mediaAgentGroupId: '1'}],
        };

        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        const webexLoggerLogCalls = webex.logger.log.getCalls();

        assert.deepEqual(webexLoggerLogCalls.length, 4);

        assert.deepEqual(webexLoggerLogCalls[1].args, [
          'call-diagnostic-events -> ',
          'CallDiagnosticMetrics: @submitClientEvent. Submit Client Event CA event.',
          `name: client.alert.displayed`,
        ]);

        assert.deepEqual(webexLoggerLogCalls[2].args, [
          'call-diagnostic-events -> ',
          'CallDiagnosticMetrics: @createClientEventObjectInMeeting => collected browser data',
          `${JSON.stringify(userAgent)}`,
        ]);

        assert.deepEqual(webexLoggerLogCalls[3].args, [
          'call-diagnostic-events -> ',
          'CallDiagnosticMetrics: @submitClientEvent. Submit Client Event CA event.',
          `name: client.alert.displayed`,
        ]);
      });

      it('should submit client event successfully with correlationId, webexConferenceIdStr, sessionCorrelationId, and globalMeetingId', () => {
        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');
        const generateClientEventErrorPayloadSpy = sinon.spy(cd, 'generateClientEventErrorPayload');
        const getIdentifiersSpy = sinon.spy(cd, 'getIdentifiers');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});

        const options = {
          correlationId: 'correlationId',
          webexConferenceIdStr: 'webexConferenceIdStr1',
          globalMeetingId: 'globalMeetingId1',
          sessionCorrelationId: 'sessionCorrelationId1',
        };
        cd.setMercuryConnectedStatus(true);
        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        assert.calledWith(getIdentifiersSpy, {
          correlationId: 'correlationId',
          webexConferenceIdStr: 'webexConferenceIdStr1',
          globalMeetingId: 'globalMeetingId1',
          sessionCorrelationId: 'sessionCorrelationId1',
          preLoginId: undefined,
          locusCluster: undefined,
        });

        assert.notCalled(generateClientEventErrorPayloadSpy);
        assert.calledWith(
          prepareDiagnosticEventSpy,
          {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              webexConferenceIdStr: 'webexConferenceIdStr1',
              sessionCorrelationId: 'sessionCorrelationId1',
              globalMeetingId: 'globalMeetingId1',
              deviceId: 'deviceUrl',
              locusUrl: 'locus-url',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            webClientPreload: undefined,
            isAutomatedUser: false,
            userActivation: undefined,
            meetingJoinPhase: 'pre-join',
          },
          options
        );
        assert.calledWith(submitToCallDiagnosticsSpy, {
          event: {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              webexConferenceIdStr: 'webexConferenceIdStr1',
              sessionCorrelationId: 'sessionCorrelationId1',
              globalMeetingId: 'globalMeetingId1',
              deviceId: 'deviceUrl',
              locusUrl: 'locus-url',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            webClientPreload: undefined,
            isAutomatedUser: false,
            userActivation: undefined,
            meetingJoinPhase: 'pre-join',
          },
          eventId: 'my-fake-id',
          origin: {
            origin: 'fake-origin',
          },
          originTime: {
            sent: 'not_defined_yet',
            triggered: now.toISOString(),
          },
          senderCountryCode: 'UK',
          version: 1,
        });

        const webexLoggerLogCalls = webex.logger.log.getCalls();

        assert.deepEqual(webexLoggerLogCalls[1].args, [
          'call-diagnostic-events -> ',
          'CallDiagnosticMetrics: @submitClientEvent. Submit Client Event CA event.',
          `name: client.alert.displayed`,
        ]);
      });

      it('should submit client event successfully with preLoginId', () => {
        cd.device.userId = undefined;

        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        const submitToCallDiagnosticsPreLoginSpy = sinon.spy(cd, 'submitToCallDiagnosticsPreLogin');
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');
        const generateClientEventErrorPayloadSpy = sinon.spy(cd, 'generateClientEventErrorPayload');
        const getIdentifiersSpy = sinon.spy(cd, 'getIdentifiers');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
        cd.setMercuryConnectedStatus(true);
        const options = {
          correlationId: 'correlationId',
          webexConferenceIdStr: 'webexConferenceIdStr1',
          globalMeetingId: 'globalMeetingId1',
          preLoginId: 'myPreLoginId',
          sessionCorrelationId: 'sessionCorrelationId1',
        };

        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        assert.calledWith(getIdentifiersSpy, {
          correlationId: 'correlationId',
          webexConferenceIdStr: 'webexConferenceIdStr1',
          globalMeetingId: 'globalMeetingId1',
          preLoginId: 'myPreLoginId',
          sessionCorrelationId: 'sessionCorrelationId1',
          locusCluster: undefined,
        });

        assert.notCalled(generateClientEventErrorPayloadSpy);
        assert.calledWith(
          prepareDiagnosticEventSpy,
          {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              sessionCorrelationId: 'sessionCorrelationId1',
              webexConferenceIdStr: 'webexConferenceIdStr1',
              globalMeetingId: 'globalMeetingId1',
              deviceId: 'deviceUrl',
              locusUrl: 'locus-url',
              orgId: 'orgId',
              userId: 'myPreLoginId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            webClientPreload: undefined,
            isAutomatedUser: false,
            userActivation: undefined,
            meetingJoinPhase: 'pre-join',
          },
          options
        );
        assert.notCalled(submitToCallDiagnosticsSpy);
        assert.calledWith(
          submitToCallDiagnosticsPreLoginSpy,
          {
            eventId: 'my-fake-id',
            version: 1,
            origin: {origin: 'fake-origin'},
            originTime: {triggered: now.toISOString(), sent: 'not_defined_yet'},
            senderCountryCode: 'UK',
            event: {
              name: 'client.alert.displayed',
              canProceed: true,
              identifiers: {
                correlationId: 'correlationId',
                sessionCorrelationId: 'sessionCorrelationId1',
                userId: 'myPreLoginId',
                deviceId: 'deviceUrl',
                orgId: 'orgId',
                locusUrl: 'locus-url',
                webexConferenceIdStr: 'webexConferenceIdStr1',
                globalMeetingId: 'globalMeetingId1',
              },
              eventData: {webClientDomain: 'whatever', isMercuryConnected: true},
              loginType: 'login-ci',
              telemetryOptOut: undefined,
              webClientPreload: undefined,
              isAutomatedUser: false,
              userActivation: undefined,
              meetingJoinPhase: 'pre-join',
            },
          },
          options.preLoginId
        );
      });

      it('should add locusCluster from options to a pre-meeting client event', () => {
        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});

        cd.submitClientEvent({
          name: 'client.meetinginfo.response',
          options: {correlationId: 'correlationId', locusCluster: 'locus-k.wbx2.com'},
        });

        assert.equal(
          prepareDiagnosticEventSpy.firstCall.args[0].identifiers.locusCluster,
          'locus-k.wbx2.com'
        );
      });

      it('should add locusCluster from options to an in-meeting client event when the meeting has none', () => {
        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});

        cd.submitClientEvent({
          name: 'client.interstitial-window.launched',
          options: {meetingId: fakeMeeting.id, locusCluster: 'locus-k.wbx2.com'},
        });

        assert.equal(
          prepareDiagnosticEventSpy.firstCall.args[0].identifiers.locusCluster,
          'locus-k.wbx2.com'
        );
      });

      it('should submit client event successfully with emailInput and userNameInput as options', () => {
        cd.device.userId = undefined;

        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        const submitToCallDiagnosticsPreLoginSpy = sinon.spy(cd, 'submitToCallDiagnosticsPreLogin');
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');
        const generateClientEventErrorPayloadSpy = sinon.spy(cd, 'generateClientEventErrorPayload');
        const getIdentifiersSpy = sinon.spy(cd, 'getIdentifiers');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
        cd.setMercuryConnectedStatus(true);
        const options = {
          correlationId: 'correlationId',
          webexConferenceIdStr: 'webexConferenceIdStr1',
          globalMeetingId: 'globalMeetingId1',
          preLoginId: 'myPreLoginId',
          sessionCorrelationId: 'sessionCorrelationId1',
          userNameInput: 'current' as ClientUserNameInput,
          emailInput: 'current' as ClientEmailInput,
        };

        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        assert.calledWith(getIdentifiersSpy, {
          correlationId: 'correlationId',
          webexConferenceIdStr: 'webexConferenceIdStr1',
          globalMeetingId: 'globalMeetingId1',
          preLoginId: 'myPreLoginId',
          sessionCorrelationId: 'sessionCorrelationId1',
          locusCluster: undefined,
        });

        assert.notCalled(generateClientEventErrorPayloadSpy);
        assert.calledWith(
          prepareDiagnosticEventSpy,
          {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              sessionCorrelationId: 'sessionCorrelationId1',
              webexConferenceIdStr: 'webexConferenceIdStr1',
              globalMeetingId: 'globalMeetingId1',
              deviceId: 'deviceUrl',
              locusUrl: 'locus-url',
              orgId: 'orgId',
              userId: 'myPreLoginId',
            },
            userNameInput: 'current',
            emailInput: 'current',
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            webClientPreload: undefined,
            isAutomatedUser: false,
            userActivation: undefined,
            meetingJoinPhase: 'pre-join',
          },
          options
        );
        assert.notCalled(submitToCallDiagnosticsSpy);
        assert.calledWith(
          submitToCallDiagnosticsPreLoginSpy,
          {
            eventId: 'my-fake-id',
            version: 1,
            origin: {origin: 'fake-origin'},
            originTime: {triggered: now.toISOString(), sent: 'not_defined_yet'},
            senderCountryCode: 'UK',
            event: {
              name: 'client.alert.displayed',
              canProceed: true,
              identifiers: {
                correlationId: 'correlationId',
                sessionCorrelationId: 'sessionCorrelationId1',
                userId: 'myPreLoginId',
                deviceId: 'deviceUrl',
                orgId: 'orgId',
                locusUrl: 'locus-url',
                webexConferenceIdStr: 'webexConferenceIdStr1',
                globalMeetingId: 'globalMeetingId1',
              },
              eventData: {webClientDomain: 'whatever', isMercuryConnected: true},
              loginType: 'login-ci',
              telemetryOptOut: undefined,
              userNameInput: 'current',
              emailInput: 'current',
              webClientPreload: undefined,
              isAutomatedUser: false,
              userActivation: undefined,
              meetingJoinPhase: 'pre-join',
            },
          },
          options.preLoginId
        );
      });

      it('should use meeting loginType if present and meetingId provided', () => {
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
        const options = {
          meetingId: fakeMeeting2.id,
          mediaConnections: [{mediaAgentAlias: 'alias', mediaAgentGroupId: '1'}],
        };
        cd.setMercuryConnectedStatus(true);
        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        assert.calledWith(submitToCallDiagnosticsSpy, {
          event: {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId2',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              mediaAgentAlias: 'alias',
              mediaAgentGroupId: '1',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'fakeLoginType',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            joinFlowVersion: 'Other',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          eventId: 'my-fake-id',
          origin: {
            origin: 'fake-origin',
          },
          originTime: {
            sent: 'not_defined_yet',
            triggered: now.toISOString(),
          },
          senderCountryCode: 'UK',
          version: 1,
        });
      });

      it('should use meeting loginType if present and meetingId provided, with sessionCorrelationId', () => {
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
        const options = {
          meetingId: fakeMeeting2.id,
          mediaConnections: [{mediaAgentAlias: 'alias', mediaAgentGroupId: '1'}],
          sessionCorrelationId: 'sessionCorrelationId1',
        };
        cd.setMercuryConnectedStatus(true);
        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        assert.calledWith(submitToCallDiagnosticsSpy, {
          event: {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId2',
              sessionCorrelationId: 'sessionCorrelationId1',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              mediaAgentAlias: 'alias',
              mediaAgentGroupId: '1',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'fakeLoginType',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            joinFlowVersion: 'Other',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          eventId: 'my-fake-id',
          origin: {
            origin: 'fake-origin',
          },
          originTime: {
            sent: 'not_defined_yet',
            triggered: now.toISOString(),
          },
          senderCountryCode: 'UK',
          version: 1,
        });
      });

      it('should submit client event successfully with webClientPreload', () => {
        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');
        const generateClientEventErrorPayloadSpy = sinon.spy(cd, 'generateClientEventErrorPayload');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});

        webex.meetings.config.metrics.webClientPreload = true;

        const options = {
          correlationId: 'correlationId',
          webexConferenceIdStr: 'webexConferenceIdStr1',
          globalMeetingId: 'globalMeetingId1',
          sessionCorrelationId: 'sessionCorrelationId1',
        };
        cd.setMercuryConnectedStatus(true);
        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        assert.notCalled(generateClientEventErrorPayloadSpy);
        assert.calledWith(
          prepareDiagnosticEventSpy,
          {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              webexConferenceIdStr: 'webexConferenceIdStr1',
              sessionCorrelationId: 'sessionCorrelationId1',
              globalMeetingId: 'globalMeetingId1',
              deviceId: 'deviceUrl',
              locusUrl: 'locus-url',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            webClientPreload: true,
            isAutomatedUser: false,
            userActivation: undefined,
            meetingJoinPhase: 'pre-join',
          },
          options
        );
        assert.calledWith(submitToCallDiagnosticsSpy, {
          event: {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              webexConferenceIdStr: 'webexConferenceIdStr1',
              sessionCorrelationId: 'sessionCorrelationId1',
              globalMeetingId: 'globalMeetingId1',
              deviceId: 'deviceUrl',
              locusUrl: 'locus-url',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            webClientPreload: true,
            isAutomatedUser: false,
            userActivation: undefined,
            meetingJoinPhase: 'pre-join',
          },
          eventId: 'my-fake-id',
          origin: {
            origin: 'fake-origin',
          },
          originTime: {
            sent: 'not_defined_yet',
            triggered: now.toISOString(),
          },
          senderCountryCode: 'UK',
          version: 1,
        });
      });

      it('should submit client event with isVipMeeting: false when vipMeeting is false', () => {
        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');
        const generateClientEventErrorPayloadSpy = sinon.spy(cd, 'generateClientEventErrorPayload');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});

        webex.meetings.getBasicMeetingInformation = sinon.stub().returns({
          ...fakeMeeting,
          meetingInfo: {
            vipmeeting: false,
          },
        });

        const options = {
          correlationId: 'correlationId',
          webexConferenceIdStr: 'webexConferenceIdStr1',
          globalMeetingId: 'globalMeetingId1',
          sessionCorrelationId: 'sessionCorrelationId1',
          meetingId: fakeMeeting.id,
        };
        cd.setMercuryConnectedStatus(true);
        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        assert.notCalled(generateClientEventErrorPayloadSpy);
        assert.calledWith(
          prepareDiagnosticEventSpy,
          {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              webexConferenceIdStr: 'webexConferenceIdStr1',
              globalMeetingId: 'globalMeetingId1',
              sessionCorrelationId: 'sessionCorrelationId1',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          options
        );
        assert.calledWith(submitToCallDiagnosticsSpy, {
          event: {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              webexConferenceIdStr: 'webexConferenceIdStr1',
              globalMeetingId: 'globalMeetingId1',
              sessionCorrelationId: 'sessionCorrelationId1',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          eventId: 'my-fake-id',
          origin: {
            origin: 'fake-origin',
          },
          originTime: {
            sent: 'not_defined_yet',
            triggered: now.toISOString(),
          },
          senderCountryCode: 'UK',
          version: 1,
        });
      });

      it('should submit client event with isVipMeeting: true when vipMeeting is true', () => {
        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');
        const generateClientEventErrorPayloadSpy = sinon.spy(cd, 'generateClientEventErrorPayload');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});

        webex.meetings.getBasicMeetingInformation = sinon.stub().returns({
          ...fakeMeeting,
          meetingInfo: {
            vipmeeting: true,
          },
        });

        const options = {
          correlationId: 'correlationId',
          webexConferenceIdStr: 'webexConferenceIdStr1',
          globalMeetingId: 'globalMeetingId1',
          sessionCorrelationId: 'sessionCorrelationId1',
          meetingId: fakeMeeting.id,
        };
        cd.setMercuryConnectedStatus(true);
        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        assert.notCalled(generateClientEventErrorPayloadSpy);
        assert.calledWith(
          prepareDiagnosticEventSpy,
          {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              webexConferenceIdStr: 'webexConferenceIdStr1',
              globalMeetingId: 'globalMeetingId1',
              sessionCorrelationId: 'sessionCorrelationId1',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: true,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          options
        );
        assert.calledWith(submitToCallDiagnosticsSpy, {
          event: {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              webexConferenceIdStr: 'webexConferenceIdStr1',
              globalMeetingId: 'globalMeetingId1',
              sessionCorrelationId: 'sessionCorrelationId1',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: true,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          eventId: 'my-fake-id',
          origin: {
            origin: 'fake-origin',
          },
          originTime: {
            sent: 'not_defined_yet',
            triggered: now.toISOString(),
          },
          senderCountryCode: 'UK',
          version: 1,
        });
      });

      it('it should include errors if provided with meetingId', () => {
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');

        const options = {
          meetingId: fakeMeeting.id,
          webexConferenceIdStr: 'webexConferenceIdStr1',
          globalMeetingId: 'globalMeetingId1',
          mediaConnections: [{mediaAgentAlias: 'alias', mediaAgentGroupId: '1'}],
          rawError: {
            body: {
              errorCode: 2409005,
            },
          },
        };
        cd.setMercuryConnectedStatus(true);
        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        assert.calledWith(submitToCallDiagnosticsSpy, {
          event: {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              webexConferenceIdStr: 'webexConferenceIdStr1',
              globalMeetingId: 'globalMeetingId1',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              mediaAgentAlias: 'alias',
              mediaAgentGroupId: '1',
              orgId: 'orgId',
              userId: 'userId',
            },
            errors: [
              {
                category: 'expected',
                errorDescription: 'StartRecordingFailed',
                fatal: true,
                name: 'other',
                shownToUser: false,
                serviceErrorCode: 2409005,
                errorCode: 4029,
                rawErrorMessage: undefined,
              },
            ],
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          eventId: 'my-fake-id',
          origin: {
            origin: 'fake-origin',
          },
          originTime: {
            sent: 'not_defined_yet',
            triggered: now.toISOString(),
          },
          senderCountryCode: 'UK',
          version: 1,
        });

        const webexLoggerLogCalls = webex.logger.log.getCalls();
        assert.deepEqual(webexLoggerLogCalls[1].args, [
          'call-diagnostic-events -> ',
          'CallDiagnosticMetrics: @submitClientEvent. Submit Client Event CA event.',
          `name: client.alert.displayed`,
        ]);

        assert.deepEqual(webexLoggerLogCalls[2].args, [
          'call-diagnostic-events -> ',
          'CallDiagnosticMetrics: @prepareClientEvent. Generated errors:',
          `generatedError (cached: false): {"fatal":true,"shownToUser":false,"name":"other","category":"expected","errorCode":4029,"serviceErrorCode":2409005,"errorDescription":"StartRecordingFailed"}`,
        ]);
      });

      it('it send the raw error message if meetingId provided', () => {
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');

        const options = {
          meetingId: fakeMeeting.id,
          mediaConnections: [{mediaAgentAlias: 'alias', mediaAgentGroupId: '1'}],
          rawError: new Error('bad times'),
        };
        cd.setMercuryConnectedStatus(true);
        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        assert.calledWith(submitToCallDiagnosticsSpy, {
          event: {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              mediaAgentAlias: 'alias',
              mediaAgentGroupId: '1',
              orgId: 'orgId',
              userId: 'userId',
            },
            errors: [
              {
                fatal: true,
                shownToUser: false,
                name: 'other',
                category: 'other',
                errorCode: 9999,
                errorData: {
                  errorName: 'Error',
                },
                serviceErrorCode: 9999,
                errorDescription: 'UnknownError',
                rawErrorMessage: 'bad times',
              },
            ],
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          eventId: 'my-fake-id',
          origin: {
            origin: 'fake-origin',
          },
          originTime: {
            sent: 'not_defined_yet',
            triggered: now.toISOString(),
          },
          senderCountryCode: 'UK',
          version: 1,
        });

        const webexLoggerLogCalls = webex.logger.log.getCalls();
        assert.deepEqual(webexLoggerLogCalls[1].args, [
          'call-diagnostic-events -> ',
          'CallDiagnosticMetrics: @submitClientEvent. Submit Client Event CA event.',
          `name: client.alert.displayed`,
        ]);

        assert.deepEqual(webexLoggerLogCalls[2].args, [
          'call-diagnostic-events -> ',
          'CallDiagnosticMetrics: @prepareClientEvent. Generated errors:',
          `generatedError (cached: false): {"fatal":true,"shownToUser":false,"name":"other","category":"other","errorCode":9999,"errorData":{"errorName":"Error"},"serviceErrorCode":9999,"rawErrorMessage":"bad times","errorDescription":"UnknownError"}`,
        ]);
      });

      it('it should send the raw error message if provided with correlationId', () => {
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');

        const options = {
          correlationId: 'correlationId',
          rawError: new Error('bad times'),
        };
        cd.setMercuryConnectedStatus(true);
        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        assert.calledWith(submitToCallDiagnosticsSpy, {
          event: {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              deviceId: 'deviceUrl',
              locusUrl: 'locus-url',
              orgId: 'orgId',
              userId: 'userId',
            },
            errors: [
              {
                fatal: true,
                shownToUser: false,
                name: 'other',
                category: 'other',
                errorCode: 9999,
                errorData: {
                  errorName: 'Error',
                },
                serviceErrorCode: 9999,
                errorDescription: 'UnknownError',
                rawErrorMessage: 'bad times',
              },
            ],
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            webClientPreload: undefined,
            isAutomatedUser: false,
            userActivation: undefined,
            meetingJoinPhase: 'pre-join',
          },
          eventId: 'my-fake-id',
          origin: {
            origin: 'fake-origin',
          },
          originTime: {
            sent: 'not_defined_yet',
            triggered: now.toISOString(),
          },
          senderCountryCode: 'UK',
          version: 1,
        });

        const webexLoggerLogCalls = webex.logger.log.getCalls();

        assert.deepEqual(webexLoggerLogCalls[1].args, [
          'call-diagnostic-events -> ',
          'CallDiagnosticMetrics: @submitClientEvent. Submit Client Event CA event.',
          `name: client.alert.displayed`,
        ]);

        assert.deepEqual(webexLoggerLogCalls[2].args, [
          'call-diagnostic-events -> ',
          'CallDiagnosticMetrics: @prepareClientEvent. Generated errors:',
          `generatedError (cached: false): {"fatal":true,"shownToUser":false,"name":"other","category":"other","errorCode":9999,"errorData":{"errorName":"Error"},"serviceErrorCode":9999,"rawErrorMessage":"bad times","errorDescription":"UnknownError"}`,
        ]);
      });

      it('it should include errors if provided with correlationId', () => {
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');

        const options = {
          correlationId: 'correlationId',
          rawError: {
            body: {
              errorCode: 2409005,
            },
          },
        };
        cd.setMercuryConnectedStatus(true);
        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
        });

        assert.calledWith(submitToCallDiagnosticsSpy, {
          event: {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              deviceId: 'deviceUrl',
              locusUrl: 'locus-url',
              orgId: 'orgId',
              userId: 'userId',
            },
            errors: [
              {
                category: 'expected',
                errorDescription: 'StartRecordingFailed',
                fatal: true,
                name: 'other',
                shownToUser: false,
                serviceErrorCode: 2409005,
                errorCode: 4029,
                rawErrorMessage: undefined,
              },
            ],
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            webClientPreload: undefined,
            isAutomatedUser: false,
            userActivation: undefined,
            meetingJoinPhase: 'pre-join',
          },
          eventId: 'my-fake-id',
          origin: {
            origin: 'fake-origin',
          },
          originTime: {
            sent: 'not_defined_yet',
            triggered: now.toISOString(),
          },
          senderCountryCode: 'UK',
          version: 1,
        });

        const webexLoggerLogCalls = webex.logger.log.getCalls();

        assert.deepEqual(webexLoggerLogCalls[1].args, [
          'call-diagnostic-events -> ',
          'CallDiagnosticMetrics: @submitClientEvent. Submit Client Event CA event.',
          `name: client.alert.displayed`,
        ]);

        assert.deepEqual(webexLoggerLogCalls[2].args, [
          'call-diagnostic-events -> ',
          'CallDiagnosticMetrics: @prepareClientEvent. Generated errors:',
          `generatedError (cached: false): {"fatal":true,"shownToUser":false,"name":"other","category":"expected","errorCode":4029,"serviceErrorCode":2409005,"errorDescription":"StartRecordingFailed"}`,
        ]);
      });

      it('should include errors in payload if provided via payload', () => {
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');

        const options = {
          meetingId: fakeMeeting.id,
          mediaConnections: [{mediaAgentAlias: 'alias', mediaAgentGroupId: '1'}],
        };
        cd.setMercuryConnectedStatus(true);
        cd.submitClientEvent({
          name: 'client.alert.displayed',
          payload: {
            errors: [
              {
                name: 'locus.response',
                fatal: true,
                category: 'signaling',
                shownToUser: false,
              },
            ],
          },
          options,
        });

        assert.calledWith(submitToCallDiagnosticsSpy, {
          event: {
            canProceed: true,
            eventData: {
              webClientDomain: 'whatever',
              isMercuryConnected: true,
            },
            identifiers: {
              correlationId: 'correlationId',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              mediaAgentAlias: 'alias',
              mediaAgentGroupId: '1',
              orgId: 'orgId',
              userId: 'userId',
            },
            errors: [
              {
                name: 'locus.response',
                fatal: true,
                category: 'signaling',
                shownToUser: false,
              },
            ],
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.alert.displayed',
            userType: 'host',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
          },
          eventId: 'my-fake-id',
          origin: {
            origin: 'fake-origin',
          },
          originTime: {
            sent: 'not_defined_yet',
            triggered: now.toISOString(),
          },
          senderCountryCode: 'UK',
          version: 1,
        });
      });

      it('should throw if meetingId nor correlationId not provided', () => {
        assert.throws(() =>
          cd.submitClientEvent({
            name: 'client.alert.displayed',
          })
        );
      });

      it('should record failure metric when meetingId is provided but meeting is undefined', () => {
        webex.meetings.getBasicMeetingInformation = sinon.stub().returns(undefined);

        cd.submitClientEvent({name: 'client.alert.displayed', options: {meetingId: 'meetingId'}});
        assert.calledWith(
          webex.internal.metrics.submitClientMetrics,
          'js_sdk_call_diagnostic_event_failed_to_send',
          {
            fields: {meetingId: 'meetingId', name: 'client.alert.displayed'},
          }
        );
      });

      it('should submit client to diagnostic when no preLoginId provided', () => {
        const testEvent = {name: 'client.alert.displayed', options: {meetingId: 'meetingId'}};
        sinon.stub(cd, 'prepareClientEvent').returns(testEvent);
        sinon.stub(cd, 'submitToCallDiagnostics');
        sinon.stub(cd, 'submitToCallDiagnosticsPreLogin');
        //@ts-ignore
        cd.submitClientEvent(testEvent);
        assert.calledWith(cd.submitToCallDiagnostics, testEvent);
        assert.notCalled(cd.submitToCallDiagnosticsPreLogin);
      });

      it('should submit event to prelogin when preLoginId provided', () => {
        const testEvent = {name: 'client.alert.displayed', options: {preLoginId: 'preLoginId'}};
        sinon.stub(cd, 'prepareClientEvent').returns(testEvent);
        sinon.stub(cd, 'submitToCallDiagnosticsPreLogin');
        sinon.stub(cd, 'submitToCallDiagnostics');
        //@ts-ignore
        cd.submitClientEvent(testEvent);
        assert.calledWith(cd.submitToCallDiagnosticsPreLogin, testEvent);
        assert.notCalled(cd.submitToCallDiagnostics);
      });

      describe('Limiting repeated events', () => {
        beforeEach(() => {
          cd.clearEventLimits();
        });

        const createEventLimitRegex = (eventName: string, eventType: string) => {
          const escapedEventName = eventName.replace(/\./g, '\\.');
          return new RegExp(`Event limit reached for ${escapedEventName} for ${eventType}`);
        };

        it('should always send events that are not in the limiting switch cases', () => {
          const options = {
            meetingId: fakeMeeting.id,
          };
          const submitToCallDiagnosticsStub = sinon.stub(cd, 'submitToCallDiagnostics');

          const baselineCallCount = webex.logger.log.callCount;
          cd.submitClientEvent({
            name: 'client.alert.displayed',
            options,
          });

          cd.submitClientEvent({
            name: 'client.alert.displayed',
            options,
          });

          cd.submitClientEvent({
            name: 'client.alert.displayed',
            options,
          });

          assert.calledThrice(submitToCallDiagnosticsStub);
        });

        (
          [
            ['client.media.render.start'],
            ['client.media.render.stop'],
            ['client.media.rx.start'],
            ['client.media.rx.stop'],
            ['client.media.tx.start'],
            ['client.media.tx.stop'],
          ] as const
        ).forEach(([name]) => {
          it(`should only send ${name} once per mediaType`, () => {
            const options = {
              meetingId: fakeMeeting.id,
            };
            const payload = {
              mediaType: 'video' as const,
            };
            const submitToCallDiagnosticsStub = sinon.stub(cd, 'submitToCallDiagnostics');

            const baselineCallCount = webex.logger.log.callCount;
            // Send first event
            cd.submitClientEvent({
              name,
              payload,
              options,
            });

            assert.calledOnce(submitToCallDiagnosticsStub);
            submitToCallDiagnosticsStub.resetHistory();

            // Send second event of same type
            cd.submitClientEvent({
              name,
              payload,
              options,
            });

            assert.notCalled(submitToCallDiagnosticsStub);
            assert.calledWith(
              webex.logger.log,
              'call-diagnostic-events -> ',
              sinon.match(createEventLimitRegex(name, 'mediaType video'))
            );
            webex.logger.log.resetHistory();

            // Send third event of same type
            cd.submitClientEvent({
              name,
              payload,
              options,
            });

            assert.notCalled(submitToCallDiagnosticsStub);
            assert.neverCalledWithMatch(
              webex.logger.log,
              'call-diagnostic-events -> ',
              sinon.match(createEventLimitRegex(name, 'mediaType video'))
            );

            // Send fourth event with a different mediaType
            cd.submitClientEvent({
              name,
              payload: {mediaType: 'audio'},
              options,
            });

            assert.calledOnce(submitToCallDiagnosticsStub);
          });

          it(`should handle share media type with shareInstanceId correctly for ${name}`, () => {
            const options = {
              meetingId: fakeMeeting.id,
            };
            const payload = {
              mediaType: 'share' as const,
              shareInstanceId: 'instance-1',
            };
            const submitToCallDiagnosticsStub = sinon.stub(cd, 'submitToCallDiagnostics');

            const baselineCallCount = webex.logger.log.callCount;
            // Send first event
            cd.submitClientEvent({
              name,
              payload,
              options,
            });

            // Send second event with same shareInstanceId
            cd.submitClientEvent({
              name,
              payload,
              options,
            });

            // Send event with different shareInstanceId
            cd.submitClientEvent({
              name,
              payload: {...payload, shareInstanceId: 'instance-2'},
              options,
            });

            assert.calledTwice(submitToCallDiagnosticsStub);
          });
        });

        ([['client.roap-message.received'], ['client.roap-message.sent']] as const).forEach(
          ([name]) => {
            it(`should not send third event of same type and not log warning again for ${name}`, () => {
              const options = {
                meetingId: fakeMeeting.id,
              };
              const payload = {
                roap: {
                  messageType: 'OFFER' as const,
                },
              };
              const submitToCallDiagnosticsStub = sinon.stub(cd, 'submitToCallDiagnostics');

              // Clear any existing call history to get accurate counts
              webex.logger.log.resetHistory();

              // Send first event
              cd.submitClientEvent({
                name,
                payload,
                options,
              });

              assert.calledOnce(submitToCallDiagnosticsStub);
              submitToCallDiagnosticsStub.resetHistory();

              // Send second event (should trigger warning)
              cd.submitClientEvent({
                name,
                payload,
                options,
              });

              assert.notCalled(submitToCallDiagnosticsStub);
              assert.calledWith(
                webex.logger.log,
                'call-diagnostic-events -> ',
                sinon.match(createEventLimitRegex(name, 'ROAP type OFFER'))
              );
              webex.logger.log.resetHistory();

              cd.submitClientEvent({
                name,
                payload,
                options,
              });

              assert.notCalled(submitToCallDiagnosticsStub);
              assert.neverCalledWithMatch(
                webex.logger.log,
                'call-diagnostic-events -> ',
                sinon.match(createEventLimitRegex(name, 'ROAP type OFFER'))
              );
            });

            it(`should handle roap.type instead of roap.messageType for ${name}`, () => {
              const options = {
                meetingId: fakeMeeting.id,
              };
              const payload = {
                roap: {
                  type: 'ANSWER' as const,
                },
              };
              const submitToCallDiagnosticsStub = sinon.stub(cd, 'submitToCallDiagnostics');

              cd.submitClientEvent({
                name,
                payload,
                options,
              });

              cd.submitClientEvent({
                name,
                payload,
                options,
              });

              assert.calledOnce(submitToCallDiagnosticsStub);
            });
          }
        );
      });
    });

    describe('#submitToCallDiagnostics', () => {
      it('should send request to call diagnostic batcher', () => {
        const requestStub = sinon.stub();
        //@ts-ignore
        cd.callDiagnosticEventsBatcher = {request: requestStub};
        //@ts-ignore
        cd.submitToCallDiagnostics({event: 'test'});
        assert.calledWith(requestStub, {
          eventPayload: {event: 'test'},
          type: ['diagnostic-event'],
        });
      });
    });

    describe('#submitMQE', () => {
      describe('protected meeting key-information', () => {
        const localIP = '192.168.1.23';
        const gatewayIP = '203.0.113.27';
        const conferenceId = '1234';
        let getLocalIpAddress: sinon.SinonStub;

        const submit = () =>
          cd.submitMQE({
            name: 'client.mediaquality.event',
            payload: {intervals: []},
            options: {meetingId: fakeMeeting.id, webexConferenceIdStr: conferenceId},
          });

        beforeEach(() => {
          getLocalIpAddress = sinon.stub().returns(localIP);
          const meeting = {statsAnalyzer: {getLocalIpAddress}};
          webex.meetings.meetingCollection.get = sinon.stub().returns(meeting);
          webex.meetings.geoHintInfo.clientAddress = gatewayIP;
          webex.logger.warn = sinon.stub();
          sinon.stub(cd, 'submitToCallDiagnostics').resolves({});
        });

        it('keeps the regular metrics masked while sending full IPs through the protected route', () => {
          cd.setClientKeyInfoEnabled(true);
          submit();
          submit();

          assert.calledTwice(cd.submitToCallDiagnostics as sinon.SinonStub);
          const regularEvent = (cd.submitToCallDiagnostics as sinon.SinonStub).firstCall.args[0];
          assert.include(regularEvent.origin.clientInfo, {
            localNetworkPrefix: '192.168.1.16',
            publicNetworkPrefix: '203.0.113.16',
          });
          assert.notProperty(regularEvent.origin.clientInfo, 'localIP');
          assert.notProperty(regularEvent.origin.clientInfo, 'gatewayIP');
          assert.calledOnce(webex.request);
          const request = webex.request.firstCall.args[0];
          assert.include(request, {
            method: 'POST',
            service: 'unifiedTelemetry',
            resource: 'metric/v1',
          });
          assert.deepEqual(request.headers, {
            appId: 'FFB51ED5-4319-4C55-8303-B1F2FCCDE231',
            Ver: '2.0',
          });
          const [metric] = request.body.telemetrics;
          assert.include(metric, {
            t: 'meetingclientKeyData',
            ts: now.toISOString(),
            tid: 'my-fake-id',
            cid: fakeMeeting.correlationId,
          });
          assert.equal(metric.v.event.name, 'client.meeting.key-information');
          assert.deepEqual(metric.v.event.identifiers, regularEvent.event.identifiers);
          assert.include(metric.v.origin.clientInfo, {localIP, gatewayIP});
          assert.notProperty(metric.v.origin.clientInfo, 'localNetworkPrefix');
          assert.notProperty(metric.v.origin.clientInfo, 'publicNetworkPrefix');
        });

        it('keeps the protected route disabled by default and after opt-out', () => {
          submit();
          assert.notCalled(webex.request);

          cd.setClientKeyInfoEnabled(true);
          cd.setClientKeyInfoEnabled(false);
          submit();
          assert.notCalled(webex.request);
        });

        it('requires an authenticated user and a conference identifier', () => {
          cd.setClientKeyInfoEnabled(true);
          webex.credentials.isUnverifiedGuest = true;
          submit();
          assert.notCalled(webex.request);

          webex.credentials.isUnverifiedGuest = false;
          cd.submitMQE({
            name: 'client.mediaquality.event',
            payload: {intervals: []},
            options: {meetingId: fakeMeeting.id},
          });
          assert.notCalled(webex.request);
        });

        it('omits hostnames and sends again when the other address becomes available', () => {
          cd.setClientKeyInfoEnabled(true);
          webex.meetings.geoHintInfo.clientAddress = '999.0.0.1';
          getLocalIpAddress.returns('candidate.local');
          submit();
          assert.notCalled(webex.request);

          const ipv6Gateway = '2001:db8::1234';
          webex.meetings.geoHintInfo.clientAddress = ipv6Gateway;
          submit();
          assert.calledOnce(webex.request);
          const clientInfo =
            webex.request.firstCall.args[0].body.telemetrics[0].v.origin.clientInfo;
          assert.equal(clientInfo.gatewayIP, ipv6Gateway);
          assert.notProperty(clientInfo, 'localIP');

          getLocalIpAddress.returns(localIP);
          submit();
          submit();
          assert.calledTwice(webex.request);
          assert.include(webex.request.secondCall.args[0].body.telemetrics[0].v.origin.clientInfo, {
            localIP,
            gatewayIP: ipv6Gateway,
          });
        });

        it('can retry after a failed submission without logging the addresses', async () => {
          cd.setClientKeyInfoEnabled(true);
          webex.request.onFirstCall().rejects(new Error(localIP));
          submit();
          await Promise.resolve();
          assert.calledOnceWithExactly(
            webex.logger.warn,
            sinon.match.string,
            'Meeting key-information submission failed'
          );

          submit();
          assert.calledTwice(webex.request);
        });
      });

      it('submits the event correctly', () => {
        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');
        const getErrorPayloadForClientErrorCodeSpy = sinon.spy(
          cd,
          'getErrorPayloadForClientErrorCode'
        );
        const validatorSpy = sinon.spy(cd, 'validator');
        const getIdentifiersSpy = sinon.spy(cd, 'getIdentifiers');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
        const options = {
          networkType: 'wifi' as const,
          meetingId: fakeMeeting.id,
          webexConferenceIdStr: 'webexConferenceIdStr1',
          globalMeetingId: 'globalMeetingId1',
          sessionCorrelationId: 'sessionCorrelationId1',
        };

        cd.submitMQE({
          name: 'client.mediaquality.event',
          payload: {
            //@ts-ignore
            intervals: [{}],
          },
          options,
        });

        assert.calledWith(getIdentifiersSpy, {
          meeting: fakeMeeting,
          mediaConnections: undefined,
          webexConferenceIdStr: 'webexConferenceIdStr1',
          globalMeetingId: 'globalMeetingId1',
        });
        assert.notCalled(getErrorPayloadForClientErrorCodeSpy);
        assert.calledWith(
          prepareDiagnosticEventSpy,
          {
            name: 'client.mediaquality.event',
            canProceed: true,
            identifiers: {
              correlationId: 'correlationId',
              webexConferenceIdStr: 'webexConferenceIdStr1',
              globalMeetingId: 'globalMeetingId1',
              userId: 'userId',
              deviceId: 'deviceUrl',
              orgId: 'orgId',
              locusUrl: 'locus/url',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
            },
            eventData: {webClientDomain: 'whatever'},
            intervals: [{}],
            callingServiceType: 'LOCUS',
            meetingJoinInfo: {
              clientSignallingProtocol: 'WebRTC',
            },
            sourceMetadata: {
              applicationSoftwareType: 'webex-js-sdk',
              applicationSoftwareVersion: 'webex-version',
              mediaEngineSoftwareType: 'browser',
              mediaEngineSoftwareVersion: getOSVersion() || 'unknown',
              startTime: now.toISOString(),
            },
            webexSubServiceType: undefined,
          },
          options
        );

        assert.calledWith(validatorSpy, {
          type: 'mqe',
          event: {
            eventId: 'my-fake-id',
            version: 1,
            origin: {origin: 'fake-origin'},
            originTime: {triggered: now.toISOString(), sent: 'not_defined_yet'},
            senderCountryCode: 'UK',
            event: {
              name: 'client.mediaquality.event',
              canProceed: true,
              identifiers: {
                correlationId: 'correlationId',
                webexConferenceIdStr: 'webexConferenceIdStr1',
                globalMeetingId: 'globalMeetingId1',
                userId: 'userId',
                deviceId: 'deviceUrl',
                orgId: 'orgId',
                locusUrl: 'locus/url',
                locusId: 'url',
                locusSessionId: 'locusSessionId',
                locusStartTime: 'lastActive',
              },
              eventData: {webClientDomain: 'whatever'},
              intervals: [{}],
              callingServiceType: 'LOCUS',
              meetingJoinInfo: {
                clientSignallingProtocol: 'WebRTC',
              },
              sourceMetadata: {
                applicationSoftwareType: 'webex-js-sdk',
                applicationSoftwareVersion: 'webex-version',
                mediaEngineSoftwareType: 'browser',
                mediaEngineSoftwareVersion: getOSVersion() || 'unknown',
                startTime: now.toISOString(),
              },
              webexSubServiceType: undefined,
            },
          },
        });

        assert.calledWith(submitToCallDiagnosticsSpy, {
          eventId: 'my-fake-id',
          version: 1,
          origin: {origin: 'fake-origin'},
          originTime: {triggered: now.toISOString(), sent: 'not_defined_yet'},
          senderCountryCode: 'UK',
          event: {
            name: 'client.mediaquality.event',
            canProceed: true,
            identifiers: {
              correlationId: 'correlationId',
              webexConferenceIdStr: 'webexConferenceIdStr1',
              globalMeetingId: 'globalMeetingId1',
              userId: 'userId',
              deviceId: 'deviceUrl',
              orgId: 'orgId',
              locusUrl: 'locus/url',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
            },
            eventData: {webClientDomain: 'whatever'},
            intervals: [{}],
            callingServiceType: 'LOCUS',
            meetingJoinInfo: {
              clientSignallingProtocol: 'WebRTC',
            },
            sourceMetadata: {
              applicationSoftwareType: 'webex-js-sdk',
              applicationSoftwareVersion: 'webex-version',
              mediaEngineSoftwareType: 'browser',
              mediaEngineSoftwareVersion: getOSVersion() || 'unknown',
              startTime: now.toISOString(),
            },
            webexSubServiceType: undefined,
          },
        });
      });

      it('includes webexSubServiceType in the media quality event payload', () => {
        const meeting = {
          ...fakeMeeting,
          meetingInfo: {
            enableConvergedArchitecture: true,
            enableEvent: true,
            enableConvergedWebinarLargeScale: true,
          },
        };
        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});
        webex.meetings.getBasicMeetingInformation = sinon.stub().returns(meeting);

        const options = {
          networkType: 'wifi' as const,
          meetingId: fakeMeeting.id,
        };

        cd.submitMQE({
          name: 'client.mediaquality.event',
          payload: {
            //@ts-ignore
            intervals: [{}],
          },
          options,
        });

        assert.calledOnceWithExactly(
          prepareDiagnosticEventSpy,
          sinon.match({
            name: 'client.mediaquality.event',
            webexSubServiceType: 'LargeScaleWebinar',
          }),
          options
        );
      });

      it('throws if meeting id not provided', () => {
        assert.throws(() =>
          cd.submitMQE({
            name: 'client.mediaquality.event',
            payload: {
              //@ts-ignore
              intervals: [{}],
            },
            //@ts-ignore
            options: {meetingId: undefined, networkType: 'wifi'},
          })
        );
      });

      it('should send behavioral event if meeting is undefined', () => {
        webex.meetings.getBasicMeetingInformation = sinon.stub().returns(undefined);
        cd.submitMQE({
          name: 'client.mediaquality.event',
          payload: {
            //@ts-ignore
            intervals: [{}],
          },
          options: {meetingId: 'meetingId'},
        });
        assert.calledWith(
          webex.internal.metrics.submitClientMetrics,
          'js_sdk_call_diagnostic_event_failed_to_send',
          {
            fields: {meetingId: 'meetingId', name: 'client.mediaquality.event'},
          }
        );
      });
    });

    describe('#getErrorPayloadForClientErrorCode', () => {
      it('it should grab the payload for client error code correctly', () => {
        const res = cd.getErrorPayloadForClientErrorCode({
          clientErrorCode: 4008,
          serviceErrorCode: 10000,
        });
        assert.deepEqual(res, {
          category: 'signaling',
          errorDescription: 'NewLocusError',
          fatal: true,
          name: 'other',
          shownToUser: false,
          errorCode: 4008,
          serviceErrorCode: 10000,
          rawErrorMessage: undefined,
        });
      });

      it('should include rawErrorMessage if provided', () => {
        const res = cd.getErrorPayloadForClientErrorCode({
          clientErrorCode: 4008,
          serviceErrorCode: 10000,
          rawErrorMessage: 'bad times',
        });
        assert.deepEqual(res, {
          category: 'signaling',
          errorDescription: 'NewLocusError',
          fatal: true,
          name: 'other',
          shownToUser: false,
          errorCode: 4008,
          serviceErrorCode: 10000,
          rawErrorMessage: 'bad times',
        });
      });

      it('should generate the correct payload for client error 4009', () => {
        const res = cd.getErrorPayloadForClientErrorCode({
          clientErrorCode: 4009,
          serviceErrorCode: undefined,
        });
        assert.deepEqual(res, {
          category: 'network',
          errorDescription: 'NetworkUnavailable',
          fatal: true,
          name: 'other',
          shownToUser: false,
          errorCode: 4009,
          serviceErrorCode: undefined,
          rawErrorMessage: undefined,
        });
      });

      it('it should return undefined if trying to get payload for client error code that doesnt exist', () => {
        const res = cd.getErrorPayloadForClientErrorCode({
          clientErrorCode: 123456,
          serviceErrorCode: 100000,
        });
        assert.deepEqual(res, undefined);
      });
    });

    describe('#generateClientEventErrorPayload', () => {
      const defaultExpectedRes = {
        category: 'expected',
        errorDescription: 'StartRecordingFailed',
        fatal: true,
        name: 'other',
        shownToUser: false,
        errorCode: 4029,
        serviceErrorCode: 2409005,
        rawErrorMessage: 'bad times',
      };

      it('should be cached if called twice with the same payload', () => {
        const error = new Error('bad times');
        const expectedPayload = {
          category: 'other',
          errorCode: 9999,
          errorData: {errorName: 'Error'},
          serviceErrorCode: 9999,
          fatal: true,
          shownToUser: false,
          name: 'other',
          rawErrorMessage: 'bad times',
          errorDescription: 'UnknownError',
        };

        const [res, cached] = cd.generateClientEventErrorPayload(error);
        assert.isFalse(cached);
        assert.deepEqual(res, expectedPayload);

        const [res2, cached2] = cd.generateClientEventErrorPayload(error);
        assert.isTrue(cached2);
        assert.deepEqual(res2, expectedPayload);

        // after clearing the cache, it should be false again
        cd.clearErrorCache();
        const [res3, cached3] = cd.generateClientEventErrorPayload(error);
        assert.isFalse(cached3);
        assert.deepEqual(res3, expectedPayload);
      });

      const checkNameError = (payload: any, isExpectedToBeCalled: boolean) => {
        const [res, cached] = cd.generateClientEventErrorPayload(payload);
        const expectedResult = {
          category: 'expected',
          errorDescription: 'CameraPermissionDenied',
          fatal: true,
          name: 'other',
          shownToUser: false,
          serviceErrorCode: undefined,
          errorCode: 4032,
          errorData: {errorName: payload.name},
          rawErrorMessage: payload.message,
        };

        if (isExpectedToBeCalled) {
          assert.deepEqual(res, expectedResult);
        } else {
          assert.notDeepEqual(res, expectedResult);
        }
      };

      it('should generate media event error payload if rawError has a media error name', () => {
        checkNameError({name: 'PermissionDeniedError', message: 'bad times'}, true);
      });

      it('should not generate media event error payload if rawError has a name that is not recognized', () => {
        checkNameError({name: 'SomeRandomError', message: 'bad times'}, false);
      });

      const checkCodeError = (payload: any, expetedRes: any) => {
        const [res, cached] = cd.generateClientEventErrorPayload(payload);
        assert.deepEqual(res, expetedRes);
      };
      it('should generate event error payload correctly', () => {
        checkCodeError({body: {errorCode: 2409005}, message: 'bad times'}, defaultExpectedRes);
      });

      it('should generate event error payload correctly if rawError has body.code', () => {
        checkCodeError({body: {code: 2409005}, message: 'bad times'}, defaultExpectedRes);
      });

      it('should generate event error payload correctly if rawError has body.reason.reasonCode', () => {
        checkCodeError(
          {body: {reason: {reasonCode: 2409005}}, message: 'bad times'},
          defaultExpectedRes
        );
      });

      it('should generate event error payload correctly if rawError has error.body.errorCode', () => {
        checkCodeError(
          {error: {body: {errorCode: 2409005}}, message: 'bad times'},
          defaultExpectedRes
        );
      });

      const checkLocusError = (payload: any, isExpectedToBeCalled: boolean) => {
        const [res, cached] = cd.generateClientEventErrorPayload(payload);
        const expectedResult = {
          category: 'signaling',
          errorDescription: 'NewLocusError',
          fatal: true,
          name: 'other',
          shownToUser: false,
          serviceErrorCode: 2400000,
          errorCode: 4008,
          rawErrorMessage: 'bad times',
        };

        if (isExpectedToBeCalled) {
          assert.deepEqual(res, expectedResult);
        } else {
          assert.notDeepEqual(res, expectedResult);
        }
      };

      it('should return default new locus event error payload correctly if locus error is recognized', () => {
        checkLocusError({body: {errorCode: 2400000}, message: 'bad times'}, true);
      });

      it('should not return default new locus event error payload correctly if locus is not recognized', () => {
        checkLocusError({body: {errorCode: 1400000}, message: 'bad times'}, false);
      });

      const checkMeetingInfoError = (payload: any, isExpectedToBeCalled: boolean) => {
        const [res, cached] = cd.generateClientEventErrorPayload(payload);
        const expectedResult = {
          category: 'signaling',
          errorDescription: 'MeetingInfoLookupError',
          fatal: true,
          name: 'other',
          shownToUser: false,
          serviceErrorCode: undefined,
          errorCode: 4100,
          rawErrorMessage: 'bad times',
        };

        if (isExpectedToBeCalled) {
          assert.deepEqual(res, expectedResult);
        } else {
          assert.notDeepEqual(res, expectedResult);
        }
      };

      it('should return default meeting info lookup error payload if data.meetingInfo was found on error body', () => {
        checkMeetingInfoError(
          {body: {data: {meetingInfo: 'something'}}, message: 'bad times'},
          true
        );
      });

      it('should return default meeting info lookup error payload if body.url contains wbxappapi', () => {
        checkMeetingInfoError(
          {body: {url: '1234567-wbxappapiabcdefg'}, message: 'bad times'},
          true
        );
      });

      it('should not return default meeting info lookup error payload if body.url does not contain wbxappapi and data.meetingInfo was not found on error body', () => {
        checkMeetingInfoError(
          {body: {data: '1234567-wbxappapiabcdefg'}, message: 'bad times'},
          false
        );
      });

      it('should return NetworkError code for a NetworkOrCORSERror', () => {
        const [res, cached] = cd.generateClientEventErrorPayload(
          new WebexHttpError.NetworkOrCORSError({
            url: 'https://example.com',
            statusCode: 0,
            body: {},
            options: {headers: {}, url: 'https://example.com'},
          })
        );
        assert.deepEqual(res, {
          category: 'network',
          errorDescription: 'NetworkError',
          fatal: true,
          name: 'other',
          shownToUser: false,
          serviceErrorCode: undefined,
          errorCode: 1026,
          rawErrorMessage: '{}\nundefined https://example.com\nWEBEX_TRACKING_ID: undefined\n',
          httpCode: 0,
        });
      });

      describe('SdpOfferCreationError', () => {
        // cant use actual types from internal-media-core because the dependency causes issues
        type TestWcmeError = {
          type: string;
          message: string;
        };

        type TestSdpOfferCreationError = {
          code: number;
          message: string;
          name: string;
          cause: TestWcmeError;
        };
        it('should return SDP error code correctly for a SdpOfferCreationError with cause of missing codecs', () => {
          const error: TestSdpOfferCreationError = {
            code: 30005,
            name: 'SdpOfferCreationError',
            message: 'No codecs present in m-line with MID 0 after filtering.',
            cause: {
              type: 'SDP_MUNGE_MISSING_CODECS',
              message: 'No codecs present in m-line with MID 0 after filtering.',
            },
          };
          const [res, cached] = cd.generateClientEventErrorPayload(error);
          assert.deepEqual(res, {
            category: 'expected',
            errorCode: 2051,
            errorData: {
              errorName: 'SdpOfferCreationError',
            },
            errorDescription: 'SdpOfferCreationErrorMissingCodec',
            fatal: true,
            name: 'other',
            rawErrorMessage: 'No codecs present in m-line with MID 0 after filtering.',
            serviceErrorCode: undefined,
            shownToUser: true,
          });
        });

        it('should return SDP error code correctly for a SdpOfferCreationError with any cause other than missing codecs', () => {
          const error: TestSdpOfferCreationError = {
            code: 30005,
            name: 'SdpOfferCreationError',
            message: 'error message',
            cause: {
              type: 'CREATE_OFFER_FAILED',
              message: 'empty local SDP',
            },
          };
          const [res, cached] = cd.generateClientEventErrorPayload(error);
          assert.deepEqual(res, {
            category: 'media',
            errorCode: 2050,
            errorData: {
              errorName: 'SdpOfferCreationError',
            },
            errorDescription: 'SdpOfferCreationError',
            fatal: true,
            name: 'other',
            rawErrorMessage: 'error message',
            serviceErrorCode: undefined,
            shownToUser: true,
          });
        });
      });

      it('should override custom properties for an unknown error', () => {
        const error = new Error('bad times');

        (error as any).payloadOverrides = {
          shownToUser: true,
          category: 'expected',
        };

        const [res, cached] = cd.generateClientEventErrorPayload(error);
        assert.deepEqual(res, {
          category: 'expected',
          errorDescription: 'UnknownError',
          fatal: true,
          name: 'other',
          shownToUser: true,
          serviceErrorCode: 9999,
          errorCode: 9999,
          errorData: {
            errorName: 'Error',
          },
          rawErrorMessage: 'bad times',
        });
      });

      it('should override custom properties for a NetworkOrCORSError', () => {
        const error = new WebexHttpError.NetworkOrCORSError({
          url: 'https://example.com',
          statusCode: 0,
          body: {},
          options: {headers: {}, url: 'https://example.com'},
        });

        error.payloadOverrides = {
          shownToUser: true,
          category: 'expected',
        };

        const [res, cached] = cd.generateClientEventErrorPayload(error);
        assert.deepEqual(res, {
          category: 'expected',
          errorDescription: 'NetworkError',
          fatal: true,
          name: 'other',
          shownToUser: true,
          serviceErrorCode: undefined,
          errorCode: 1026,
          rawErrorMessage: '{}\nundefined https://example.com\nWEBEX_TRACKING_ID: undefined\n',
          httpCode: 0,
        });
      });

      it('should return AuthenticationFailed code for an Unauthorized error', () => {
        const [res, cached] = cd.generateClientEventErrorPayload(
          new WebexHttpError.Unauthorized({
            url: 'https://example.com',
            statusCode: 0,
            body: {},
            options: {headers: {}, url: 'https://example.com'},
          })
        );
        assert.deepEqual(res, {
          category: 'network',
          errorDescription: 'AuthenticationFailed',
          fatal: true,
          name: 'other',
          shownToUser: false,
          serviceErrorCode: undefined,
          errorCode: 1010,
          rawErrorMessage: '{}\nundefined https://example.com\nWEBEX_TRACKING_ID: undefined\n',
          httpCode: 0,
        });
      });

      it('should override custom properties for an Unauthorized error', () => {
        const error = new WebexHttpError.Unauthorized({
          url: 'https://example.com',
          statusCode: 0,
          body: {},
          options: {headers: {}, url: 'https://example.com'},
        });
        error.payloadOverrides = {
          shownToUser: true,
          category: 'expected',
        };

        const [res, cached] = cd.generateClientEventErrorPayload(error);
        assert.deepEqual(res, {
          category: 'expected',
          errorDescription: 'AuthenticationFailed',
          fatal: true,
          name: 'other',
          shownToUser: true,
          serviceErrorCode: undefined,
          errorCode: 1010,
          rawErrorMessage: '{}\nundefined https://example.com\nWEBEX_TRACKING_ID: undefined\n',
          httpCode: 0,
        });
      });

      it('should return unknown error otherwise', () => {
        const [res, cached] = cd.generateClientEventErrorPayload({
          something: 'new',
          message: 'bad times',
        });
        assert.deepEqual(res, {
          category: 'other',
          errorDescription: 'UnknownError',
          fatal: true,
          name: 'other',
          shownToUser: false,
          serviceErrorCode: 9999,
          errorCode: 9999,
          rawErrorMessage: 'bad times',
        });
      });

      it('should generate event error payload correctly for locus error 2423012', () => {
        const [res, cached] = cd.generateClientEventErrorPayload({
          body: {errorCode: 2423012},
          message: 'bad times',
        });
        assert.deepEqual(res, {
          category: 'expected',
          errorDescription: 'FraudDetection',
          fatal: true,
          name: 'locus.response',
          shownToUser: true,
          serviceErrorCode: 2423012,
          errorCode: 12000,
          rawErrorMessage: 'bad times',
        });
      });
      it('should generate event error payload correctly for locus error 2409062', () => {
        const [res, cached] = cd.generateClientEventErrorPayload({
          body: {errorCode: 2409062},
          message: 'bad times',
        });
        assert.deepEqual(res, {
          category: 'expected',
          errorDescription: 'E2EENotSupported',
          fatal: true,
          name: 'locus.response',
          shownToUser: true,
          serviceErrorCode: 2409062,
          errorCode: 12002,
          rawErrorMessage: 'bad times',
        });
      });

      it('should generate event error payload correctly for locus error 2423021', () => {
        const [res, cached] = cd.generateClientEventErrorPayload({
          body: {errorCode: 2423021},
          message: 'bad times',
        });
        assert.deepEqual(res, {
          category: 'expected',
          errorDescription: 'LocusLobbyFullCMR',
          fatal: true,
          name: 'locus.response',
          shownToUser: true,
          serviceErrorCode: 2423021,
          errorCode: 12001,
          rawErrorMessage: 'bad times',
        });
      });

      it('should generate event error payload correctly for wdm error 4404002', () => {
        const [res, cached] = cd.generateClientEventErrorPayload({
          body: {errorCode: 4404002},
          message: 'Operation denied due to region restriction',
        });
        assert.deepEqual(res, {
          category: 'expected',
          errorDescription: 'WdmRestrictedRegion',
          fatal: true,
          name: 'other',
          shownToUser: false,
          serviceErrorCode: 4404002,
          errorCode: 13000,
          rawErrorMessage: 'Operation denied due to region restriction',
        });
      });

      it('should generate event error payload correctly for wdm error 4404003', () => {
        const [res, cached] = cd.generateClientEventErrorPayload({
          body: {errorCode: 4404003},
          message: 'Operation denied due to region restriction',
        });
        assert.deepEqual(res, {
          category: 'expected',
          errorDescription: 'WdmRestrictedRegion',
          fatal: true,
          name: 'other',
          shownToUser: false,
          serviceErrorCode: 4404003,
          errorCode: 13000,
          rawErrorMessage: 'Operation denied due to region restriction',
        });
      });

      describe('httpCode', () => {
        it('should identify an outgoing Locus 429', () => {
          const rawErrorMessage =
            'partition 371 on PARALLEL_EXECUTOR_PARTITION_KEY_QUEUE_FULL state';
          const [res] = cd.generateClientEventErrorPayload({
            message: rawErrorMessage,
            statusCode: 429,
            options: {uri: 'https://locus.example.com/locus/api/v1/loci/call'},
          });

          assert.deepEqual(res, {
            category: 'signaling',
            errorCode: 1002,
            errorDescription: 'LocusRateLimitedOutgoing',
            fatal: true,
            name: 'locus.response',
            rawErrorMessage,
            serviceErrorCode: undefined,
            shownToUser: false,
            httpCode: 429,
          });
        });

        [
          ['media', 'https://example.com/locus/api/v1/loci/123/media'],
          ['hashtree', 'https://example.com/locus/api/v1/loci/123/hashtree'],
          ['host-only Locus URL', 'https://locus.example.com/api/v1/resource'],
          ['query-only Locus URL', 'https://example.com/api/v1/resource?service=locus'],
        ].forEach(([operation, uri]) => {
          it(`should identify a Locus 429 for ${operation}`, () => {
            const [res] = cd.generateClientEventErrorPayload({
              message: 'Locus rate limited',
              statusCode: 429,
              options: {uri},
            });

            assert.equal(res.errorCode, 1002);
            assert.equal(res.errorDescription, 'LocusRateLimitedOutgoing');
            assert.equal(res.httpCode, 429);
          });
        });

        it('should identify an unavailable Locus 503', () => {
          const rawErrorMessage = 'Service unavailable';
          const [res] = cd.generateClientEventErrorPayload({
            message: rawErrorMessage,
            statusCode: 503,
            options: {uri: 'https://locus.example.com/locus/api/v1/loci/call'},
          });

          assert.deepEqual(res, {
            category: 'signaling',
            errorCode: 1003,
            errorDescription: 'LocusUnavailable',
            fatal: true,
            name: 'locus.response',
            rawErrorMessage,
            serviceErrorCode: undefined,
            shownToUser: false,
            httpCode: 503,
          });
        });

        it('should prefer a specific service error mapping over the Locus HTTP status', () => {
          const rawErrorMessage = 'Fraud detected';
          const [res] = cd.generateClientEventErrorPayload({
            body: {errorCode: 2423012},
            message: rawErrorMessage,
            statusCode: 429,
            options: {uri: 'https://locus.example.com/locus/api/v1/loci/call'},
          });

          assert.deepEqual(res, {
            category: 'expected',
            errorCode: 12000,
            errorDescription: 'FraudDetection',
            fatal: true,
            name: 'locus.response',
            rawErrorMessage,
            serviceErrorCode: 2423012,
            shownToUser: true,
            httpCode: 429,
          });
        });

        it('should retain an unmapped service error code on the Locus HTTP status payload', () => {
          const rawErrorMessage = 'Locus rate limited';
          const [res] = cd.generateClientEventErrorPayload({
            body: {errorCode: 2429999},
            message: rawErrorMessage,
            statusCode: 429,
            options: {uri: 'https://locus.example.com/locus/api/v1/loci/call'},
          });

          assert.deepEqual(res, {
            category: 'signaling',
            errorCode: 1002,
            errorDescription: 'LocusRateLimitedOutgoing',
            fatal: true,
            name: 'locus.response',
            rawErrorMessage,
            serviceErrorCode: 2429999,
            shownToUser: false,
            httpCode: 429,
          });
        });

        it('should not identify a non-Locus 429 as a Locus rate limit', () => {
          const [res] = cd.generateClientEventErrorPayload({
            message: 'Too many requests',
            statusCode: 429,
            options: {uri: 'https://example.com/api/v1/resource'},
          });

          assert.deepEqual(res, {
            category: 'other',
            errorCode: 9999,
            errorDescription: 'UnknownError',
            fatal: true,
            name: 'other',
            rawErrorMessage: 'Too many requests',
            serviceErrorCode: 9999,
            shownToUser: false,
            httpCode: 429,
          });
        });

        it('should keep the fallback classification when a 429 has no request URL', () => {
          const [res] = cd.generateClientEventErrorPayload({
            message: 'Too many requests',
            statusCode: 429,
          });

          assert.equal(res.errorCode, 9999);
          assert.equal(res.httpCode, 429);
        });

        it('should include httpCode for browser media errors', () => {
          const [res, cached] = cd.generateClientEventErrorPayload({
            name: 'PermissionDeniedError',
            message: 'bad times',
            statusCode: 401,
          });
          assert.deepEqual(res, {
            category: 'expected',
            errorCode: 4032,
            errorData: {
              errorName: 'PermissionDeniedError',
            },
            errorDescription: 'CameraPermissionDenied',
            fatal: true,
            name: 'other',
            rawErrorMessage: 'bad times',
            serviceErrorCode: undefined,
            shownToUser: false,
            httpCode: 401,
          });
        });

        it('should include httpCode for SdpOfferCreationErrors', () => {
          const [res, cached] = cd.generateClientEventErrorPayload({
            name: 'SdpOfferCreationError',
            message: 'bad times',
            statusCode: 404,
          });
          assert.deepEqual(res, {
            category: 'media',
            errorCode: 2050,
            errorData: {
              errorName: 'SdpOfferCreationError',
            },
            errorDescription: 'SdpOfferCreationError',
            fatal: true,
            name: 'other',
            rawErrorMessage: 'bad times',
            serviceErrorCode: undefined,
            shownToUser: true,
            httpCode: 404,
          });
        });

        it('should include httpCode for service error codes', () => {
          const [res, cached] = cd.generateClientEventErrorPayload({
            body: {errorCode: 58400},
            message: 'bad times',
            statusCode: 400,
          });
          assert.deepEqual(res, {
            category: 'signaling',
            errorCode: 4100,
            errorDescription: 'MeetingInfoLookupError',
            fatal: true,
            name: 'other',
            rawErrorMessage: 'bad times',
            serviceErrorCode: 58400,
            shownToUser: false,
            httpCode: 400,
          });
        });

        it('should include httpCode for locus service error codes', () => {
          const [res, cached] = cd.generateClientEventErrorPayload({
            body: {errorCode: 2403001},
            message: 'bad times',
            statusCode: 400,
          });
          assert.deepEqual(res, {
            category: 'expected',
            errorCode: 3007,
            errorDescription: 'StreamErrorNoMedia',
            fatal: true,
            name: 'other',
            rawErrorMessage: 'bad times',
            serviceErrorCode: 2403001,
            shownToUser: false,
            httpCode: 400,
          });
        });

        it('should include httpCode for meetingInfo service error codes', () => {
          const [res, cached] = cd.generateClientEventErrorPayload({
            body: {data: {meetingInfo: {}}},
            message: 'bad times',
            statusCode: 400,
          });
          assert.deepEqual(res, {
            category: 'signaling',
            errorCode: 4100,
            errorDescription: 'MeetingInfoLookupError',
            fatal: true,
            name: 'other',
            rawErrorMessage: 'bad times',
            serviceErrorCode: undefined,
            shownToUser: false,
            httpCode: 400,
          });
        });

        it('should include httpCode for network errors', () => {
          const error = new WebexHttpError.NetworkOrCORSError({
            statusCode: 400,
            options: {service: '', headers: {}},
          });
          const [res, cached] = cd.generateClientEventErrorPayload(error);
          assert.deepEqual(res, {
            category: 'network',
            errorCode: 1026,
            errorDescription: 'NetworkError',
            fatal: true,
            name: 'other',
            rawErrorMessage: 'undefined\nundefined /undefined\nWEBEX_TRACKING_ID: undefined\n',
            serviceErrorCode: undefined,
            shownToUser: false,
            httpCode: 400,
          });
        });

        it('should include httpCode for unauthorized errors', () => {
          const error = new WebexHttpError.Unauthorized({
            statusCode: 401,
            options: {service: '', headers: {}},
          });
          const [res, cached] = cd.generateClientEventErrorPayload(error);
          assert.deepEqual(res, {
            category: 'network',
            errorCode: 1010,
            errorDescription: 'AuthenticationFailed',
            fatal: true,
            name: 'other',
            rawErrorMessage: 'undefined\nundefined /undefined\nWEBEX_TRACKING_ID: undefined\n',
            serviceErrorCode: undefined,
            shownToUser: false,
            httpCode: 401,
          });
        });

        it('should include httpCode for unknown errors', () => {
          const [res, cached] = cd.generateClientEventErrorPayload({
            message: 'bad times',
            statusCode: 404,
          });
          assert.deepEqual(res, {
            fatal: true,
            shownToUser: false,
            name: 'other',
            category: 'other',
            errorCode: 9999,
            serviceErrorCode: 9999,
            errorDescription: 'UnknownError',
            rawErrorMessage: 'bad times',
            httpCode: 404,
          });
        });
      });
    });

    describe('#getCurLoginType', () => {
      it('returns login-ci if not unverified guest', () => {
        webex.credentials.isUnverifiedGuest = false;
        assert.deepEqual(cd.getCurLoginType(), 'login-ci');
      });
      it('returns unverified guest', () => {
        webex.credentials.isUnverifiedGuest = true;
        assert.deepEqual(cd.getCurLoginType(), 'unverified-guest');
      });
    });

    describe('#getTelemetryOptOut', () => {
      it('returns "manual" when manual telemetry opt-out is enabled', () => {
        cd.setIsTelemetryOptOutManual(true);
        assert.equal(cd.getTelemetryOptOut(), 'manual');
      });

      it('returns "automatic" when automatic telemetry opt-out is enabled', () => {
        cd.setIsTelemetryOptOutAutomatic(true);
        assert.equal(cd.getTelemetryOptOut(), 'automatic');
      });

      it('returns "manual" when manual opt-out takes precedence over automatic', () => {
        cd.setIsTelemetryOptOutManual(true);
        cd.setIsTelemetryOptOutAutomatic(true);
        assert.equal(cd.getTelemetryOptOut(), 'manual');
      });

      it('returns undefined when neither manual nor automatic opt-out is set', () => {
        assert.isUndefined(cd.getTelemetryOptOut());
      });

      it('returns undefined after disabling manual opt-out', () => {
        cd.setIsTelemetryOptOutManual(true);
        cd.setIsTelemetryOptOutManual(false);
        assert.isUndefined(cd.getTelemetryOptOut());
      });
    });

    describe('#setIsTelemetryOptOutManual', () => {
      it('sets manual telemetry opt-out to true', () => {
        cd.setIsTelemetryOptOutManual(true);
        assert.equal(cd.getTelemetryOptOut(), 'manual');
      });

      it('sets manual telemetry opt-out to false', () => {
        cd.setIsTelemetryOptOutManual(true);
        cd.setIsTelemetryOptOutManual(false);
        assert.isUndefined(cd.getTelemetryOptOut());
      });

      it('can toggle manual telemetry opt-out multiple times', () => {
        cd.setIsTelemetryOptOutManual(true);
        assert.equal(cd.getTelemetryOptOut(), 'manual');

        cd.setIsTelemetryOptOutManual(false);
        assert.isUndefined(cd.getTelemetryOptOut());

        cd.setIsTelemetryOptOutManual(true);
        assert.equal(cd.getTelemetryOptOut(), 'manual');
      });

      it('manual opt-out takes precedence when automatic is also set', () => {
        cd.setIsTelemetryOptOutAutomatic(true);
        cd.setIsTelemetryOptOutManual(true);
        assert.equal(cd.getTelemetryOptOut(), 'manual');
      });
    });

    describe('#setIsTelemetryOptOutAutomatic', () => {
      it('sets automatic telemetry opt-out to true', () => {
        cd.setIsTelemetryOptOutAutomatic(true);
        assert.equal(cd.getTelemetryOptOut(), 'automatic');
      });

      it('sets automatic telemetry opt-out to false', () => {
        cd.setIsTelemetryOptOutAutomatic(true);
        cd.setIsTelemetryOptOutAutomatic(false);
        assert.isUndefined(cd.getTelemetryOptOut());
      });

      it('can toggle automatic telemetry opt-out multiple times', () => {
        cd.setIsTelemetryOptOutAutomatic(true);
        assert.equal(cd.getTelemetryOptOut(), 'automatic');

        cd.setIsTelemetryOptOutAutomatic(false);
        assert.isUndefined(cd.getTelemetryOptOut());

        cd.setIsTelemetryOptOutAutomatic(true);
        assert.equal(cd.getTelemetryOptOut(), 'automatic');
      });

      it('does not override manual opt-out', () => {
        cd.setIsTelemetryOptOutManual(true);
        cd.setIsTelemetryOptOutAutomatic(true);
        assert.equal(cd.getTelemetryOptOut(), 'manual');

        cd.setIsTelemetryOptOutAutomatic(false);
        assert.equal(cd.getTelemetryOptOut(), 'manual');
      });
    });

    describe('#getSubServiceType', () => {
      it('returns subServicetype as PMR when PMR meeting', () => {
        fakeMeeting.meetingInfo = {
          webexScheduled: false,
          pmr: true,
          enableEvent: false,
        };
        assert.deepEqual(cd.getSubServiceType(fakeMeeting), 'PMR');
      });

      it('returns subServicetype as ScheduledMeeting when regular meeting', () => {
        fakeMeeting.meetingInfo = {
          webexScheduled: true,
          pmr: false,
          enableEvent: false,
        };
        assert.deepEqual(cd.getSubServiceType(fakeMeeting), 'ScheduledMeeting');
      });

      it('returns subServicetype as Webinar when meeting is non-converged Webinar', () => {
        fakeMeeting.meetingInfo = {
          webexScheduled: true,
          pmr: false,
          enableEvent: true,
          enableConvergedArchitecture: false,
        };
        assert.deepEqual(cd.getSubServiceType(fakeMeeting), 'Webinar');
      });

      it('returns subServicetype as Webinar when meeting is converged Webinar', () => {
        fakeMeeting.meetingInfo = {
          enableEvent: true,
          isConvergedWebinar: true,
          isConvergedWebinarWebcast: false,
          enableConvergedArchitecture: true,
        };
        assert.deepEqual(cd.getSubServiceType(fakeMeeting), 'Webinar');
      });

      it('returns subServicetype as Webcast when meeting is converged Webinar and enable webcast', () => {
        fakeMeeting.meetingInfo = {
          enableEvent: true,
          isConvergedWebinar: false,
          isConvergedWebinarWebcast: true,
          enableConvergedArchitecture: true,
        };
        assert.deepEqual(cd.getSubServiceType(fakeMeeting), 'Webcast');
      });

      it('returns subServicetype as LargeScaleWebinar when meeting is converged Webinar and enable large scale', () => {
        fakeMeeting.meetingInfo = {
          enableEvent: true,
          enableConvergedArchitecture: true,
          enableConvergedWebinarLargeScale: true,
        };
        assert.deepEqual(cd.getSubServiceType(fakeMeeting), 'LargeScaleWebinar');
      });

      it('returns subServicetype as undefined when correct parameters are not found', () => {
        fakeMeeting.meetingInfo = {};
        assert.deepEqual(cd.getSubServiceType(fakeMeeting), undefined);
      });
    });

    describe('#getIsConvergedArchitectureEnabled', () => {
      it('returns true if converged architecture is enabled', () => {
        fakeMeeting.meetingInfo = {enableConvergedArchitecture: true};
        assert.deepEqual(cd.getIsConvergedArchitectureEnabled({meetingId: fakeMeeting.id}), true);
      });
      it('returns false if converged architecture is not enabled', () => {
        fakeMeeting.meetingInfo = {enableConvergedArchitecture: false};
        assert.deepEqual(cd.getIsConvergedArchitectureEnabled({meetingId: fakeMeeting.id}), false);
      });
      it('returns undefined if converged architecture is not defined', () => {
        fakeMeeting.meetingInfo = {};
        assert.deepEqual(
          cd.getIsConvergedArchitectureEnabled({meetingId: fakeMeeting.id}),
          undefined
        );
      });
    });

    describe('#auth diagnostics', () => {
      const authNames = [
        'client.sign-in.start',
        'client.idbroker.authorize.request',
        'client.sign-in.end',
      ];
      const triggeredTime = '2026-11-17T12:00:00.000Z';
      const getAuthArgs = (name = 'client.sign-in.start', preLoginId = undefined) => ({
        name,
        options: {
          diagnosticType: 'auth' as const,
          correlationId: 'auth-correlation-id',
          preLoginId,
          triggeredTime,
        },
        payload: {
          loginInfo: {loginType: 'web-client', method: 'social', signInSignUpType: 'sign-in'},
          eventData: {oauthProvider: 'google'},
          telemetryOptOut: 'manual',
        },
      });
      const expectedAuthEvent = (name) => ({
        name,
        canProceed: true,
        identifiers: {
          correlationId: 'auth-correlation-id',
          deviceId: 'deviceUrl',
          orgId: 'orgId',
          userId: 'userId',
          machineId: 'machineId',
        },
        eventData: {webClientDomain: 'whatever', oauthProvider: 'google'},
        loginType: 'login-ci',
        telemetryOptOut: 'manual',
        isAutomatedUser: false,
        userActivation: {hasBeenActive: true, isActive: false},
        loginInfo: {loginType: 'web-client', method: 'social', signInSignUpType: 'sign-in'},
      });

      beforeEach(() => {
        cd.setDeviceInfo({...webex.internal.device, config: {installationId: 'machineId'}});
        cd.setMercuryConnectedStatus(true);
        webex.meetings.config.metrics.webClientPreload = true;
        sinon.stub(cd, 'getUserActivation').returns({hasBeenActive: true, isActive: false});
      });

      authNames.forEach((name) => {
        [undefined, 'pre-login-id'].forEach((preLoginId) => {
          it(`builds auth ${name} without meeting context for preLoginId ${preLoginId}`, async () => {
            const args = getAuthArgs(name, preLoginId);
            const originalPayload = JSON.parse(JSON.stringify(args.payload));
            const event = cd.prepareClientEvent(args);

            assert.deepEqual(event.event, expectedAuthEvent(name));
            assert.deepEqual(event.originTime, {triggered: triggeredTime, sent: 'not_defined_yet'});
            assert.equal(event.origin.clientInfo.clientType, 'TEAMS_CLIENT');
            assert.equal(event.origin.clientInfo.subClientType, 'WEB_APP');

            const request = await cd.buildClientEventFetchRequestOptions(args);
            assert.deepEqual(request.body.metrics[0].eventPayload.event, expectedAuthEvent(name));
            assert.equal(request.resource, preLoginId ? 'clientmetrics-prelogin' : 'clientmetrics');
            assert.deepEqual(
              request.headers,
              preLoginId ? {authorization: false, 'x-prelogin-userid': preLoginId} : {}
            );
            assert.deepEqual(args.payload, originalPayload);
          });

          it(`submits auth ${name} through the existing transport for preLoginId ${preLoginId}`, async () => {
            const authenticated = sinon.stub(cd, 'submitToCallDiagnostics').resolves();
            const preLogin = sinon.stub(cd, 'submitToCallDiagnosticsPreLogin').resolves();

            const args = getAuthArgs(name, preLoginId);
            await cd.submitClientEvent({
              ...args,
              payload: {...args.payload, meetingJoinPhase: 'pre-join'},
            });
            if (preLoginId) {
              assert.calledOnceWithExactly(
                preLogin,
                sinon.match({event: expectedAuthEvent(name)}),
                preLoginId
              );
              assert.notProperty(preLogin.firstCall.args[0].event, 'meetingJoinPhase');
              assert.notCalled(authenticated);
            } else {
              assert.calledOnceWithExactly(
                authenticated,
                sinon.match({event: expectedAuthEvent(name)})
              );
              assert.notProperty(authenticated.firstCall.args[0].event, 'meetingJoinPhase');
              assert.notCalled(preLogin);
            }
          });
        });
      });

      [undefined, 'signed-in-user-id'].forEach((userId) => {
        it(`keeps the common user identifier without a device for userId ${userId}`, () => {
          cd.setDeviceInfo(undefined);
          webex.credentials.getUserId = sinon.stub().returns(userId);
          const event = cd.prepareClientEvent(getAuthArgs('client.sign-in.start', 'pre-login-id'));
          assert.deepEqual(event.event.identifiers, {
            correlationId: 'auth-correlation-id',
            userId,
          });
        });
      });

      authNames.forEach((name) => {
        [
          ['anonymous UUID', 'e673e67f-451a-4469-896c-95f43e22d03d'],
          ['email hash', 'a'.repeat(64)],
        ].forEach(([identityType, preLoginId]) => {
          it(`omits unknown userId from auth ${name} with an ${identityType}`, async () => {
            cd.setDeviceInfo(undefined);
            webex.canAuthorize = false;
            webex.credentials.getUserId = sinon.stub().returns(undefined);
            const args = getAuthArgs(name, preLoginId);
            const request = await cd.buildClientEventFetchRequestOptions(args);
            const body = JSON.parse(JSON.stringify(request.body));

            assert.deepEqual(body.metrics[0].eventPayload.event, {
              ...omit(expectedAuthEvent(name), 'loginType'),
              identifiers: {correlationId: args.options.correlationId},
            });
            assert.notProperty(body.metrics[0].eventPayload.event.identifiers, 'userId');
            assert.equal(request.resource, 'clientmetrics-prelogin');
            assert.deepEqual(request.headers, {
              authorization: false,
              'x-prelogin-userid': preLoginId,
            });
          });
        });
      });

      ['credentials', 'device'].forEach((source) => {
        it(`keeps the known ${source} user UUID instead of the prelogin ID`, async () => {
          const credentialUserId = '5621cb36-1294-40c3-a3fa-3e10fe803a74';
          const deviceUserId = 'a16c82f4-ad21-46fa-9ff0-f9609127ab08';
          const preLoginId = 'a'.repeat(64);
          cd.setDeviceInfo(source === 'device' ? {userId: deviceUserId} : undefined);
          webex.credentials.getUserId = sinon.stub().returns(credentialUserId);
          const args = getAuthArgs('client.sign-in.end', preLoginId);
          const request = await cd.buildClientEventFetchRequestOptions(args);
          const body = JSON.parse(JSON.stringify(request.body));

          assert.deepEqual(body.metrics[0].eventPayload.event, {
            ...expectedAuthEvent(args.name),
            identifiers: {
              correlationId: args.options.correlationId,
              userId: source === 'device' ? deviceUserId : credentialUserId,
            },
          });
          assert.equal(request.resource, 'clientmetrics-prelogin');
          assert.deepEqual(request.headers, {
            authorization: false,
            'x-prelogin-userid': preLoginId,
          });
        });
      });

      it('keeps the prelogin transport ID out of delayed auth events', async () => {
        const preLoginId = 'a'.repeat(64);
        const submit = sinon.stub(cd, 'submitToCallDiagnosticsPreLogin').resolves();
        cd.setDeviceInfo(undefined);
        webex.canAuthorize = false;
        webex.credentials.getUserId = sinon.stub().returns(undefined);
        const args = getAuthArgs('client.sign-in.start', preLoginId);

        await cd.submitClientEvent({...args, delaySubmitEvent: true});
        assert.notCalled(submit);
        await cd.submitDelayedClientEvents();

        assert.calledOnceWithExactly(
          submit,
          sinon.match({
            event: {
              ...omit(expectedAuthEvent(args.name), 'loginType'),
              identifiers: {correlationId: args.options.correlationId, userId: undefined},
            },
            originTime: {triggered: now.toISOString(), sent: 'not_defined_yet'},
          }),
          preLoginId
        );
        const event = JSON.parse(JSON.stringify(submit.firstCall.args[0]));
        assert.notProperty(event.event.identifiers, 'userId');
        assert.deepEqual(cd.delayedClientEvents, []);
      });

      it('keeps generated errors and supported caller metadata', () => {
        const generatedError = {name: 'test-error'};
        const error = new Error('test');
        sinon.stub(cd, 'generateClientEventErrorPayload').returns([generatedError, false]);
        const args = getAuthArgs();
        args.options.rawError = error;
        args.payload.canProceed = false;
        args.payload.privacyAndSecurityPermission = {camera: {status: 'GRANTED'}};
        const event = cd.prepareClientEvent(args);
        assert.deepEqual(event.event.errors, [generatedError]);
        assert.isFalse(event.event.canProceed);
        assert.deepEqual(event.event.privacyAndSecurityPermission, {camera: {status: 'GRANTED'}});
      });

      [undefined, null, ''].forEach((correlationId) => {
        it(`rejects auth input without a usable correlation ID: ${correlationId}`, () => {
          const args = getAuthArgs();
          args.options.correlationId = correlationId;
          assert.throws(
            () => cd.prepareClientEvent(args),
            'Auth diagnostics require a correlation ID'
          );
          assert.notCalled(webex.prepareFetchOptions);
        });
      });

      it('omits the caller meeting phase from the auth request', async () => {
        const args = getAuthArgs();
        const payload = {...args.payload, canProceed: false, meetingJoinPhase: 'pre-join' as const};
        const request = await cd.buildClientEventFetchRequestOptions({...args, payload});
        const body = JSON.parse(JSON.stringify(request.body));

        assert.deepEqual(body.metrics[0].eventPayload.event, {
          ...expectedAuthEvent(args.name),
          canProceed: false,
        });
        assert.propertyVal(payload, 'meetingJoinPhase', 'pre-join');
      });

      it('selects the auth builder before the meeting builder', () => {
        const args = getAuthArgs();
        const event = cd.prepareClientEvent({
          ...args,
          options: {...args.options, meetingId: fakeMeeting.id},
        });

        assert.deepEqual(event.event, expectedAuthEvent(args.name));
      });

      it('applies a delayed meeting ID override only to the Call Analyzer event', async () => {
        const submit = sinon.stub(cd, 'submitToCallDiagnostics').resolves();
        const args = getAuthArgs();
        const {origin: expectedAuthOrigin} = cd.prepareClientEvent(args);
        const overrides = {meetingId: fakeMeeting.id, diagnosticType: undefined};

        await cd.submitClientEvent({
          name: 'client.alert.displayed',
          options: {correlationId: 'meeting-correlation-id'},
          delaySubmitEvent: true,
        });
        await cd.submitClientEvent({...args, delaySubmitEvent: true});
        assert.notCalled(submit);

        await cd.submitDelayedClientEvents(overrides);
        assert.calledTwice(submit);

        const [meetingEvent] = submit.firstCall.args;
        const [authEvent] = submit.secondCall.args;

        assert.equal(meetingEvent.event.name, 'client.alert.displayed');
        assert.equal(meetingEvent.event.identifiers.correlationId, fakeMeeting.correlationId);
        assert.equal(meetingEvent.event.identifiers.locusUrl, fakeMeeting.locusUrl);
        assert.deepEqual(meetingEvent.origin, {
          ...expectedAuthOrigin,
          environment: fakeMeeting.environment,
          clientInfo: {
            ...expectedAuthOrigin.clientInfo,
            localNetworkPrefix: '192.168.1.80',
          },
        });
        assert.deepEqual(authEvent.event, expectedAuthEvent(args.name));
        assert.deepEqual(authEvent.origin, expectedAuthOrigin);
        assert.deepEqual(cd.delayedClientEvents, []);

        await cd.submitDelayedClientEvents(overrides);
        assert.calledTwice(submit);
      });

      it('keeps the auth ID and applies shared overrides to both delayed events', async () => {
        const submit = sinon.stub(cd, 'submitToCallDiagnostics').resolves();
        const args = getAuthArgs();
        const overrides = {
          correlationId: 'preload-correlation-id',
          diagnosticType: 'auth' as const,
          vendorId: 'vendor-id',
        };

        await cd.submitClientEvent({
          name: args.name,
          options: {correlationId: ''},
          delaySubmitEvent: true,
        });
        await cd.submitClientEvent({...args, delaySubmitEvent: true});
        assert.notCalled(submit);

        await cd.submitDelayedClientEvents(overrides);

        assert.calledTwice(submit);
        assert.deepEqual(
          submit.args.map(([event]) => ({
            name: event.event.name,
            correlationId: event.event.identifiers.correlationId,
            meetingJoinPhase: event.event.meetingJoinPhase,
            vendorId: event.origin.clientInfo.vendorId,
          })),
          [
            {
              name: args.name,
              correlationId: overrides.correlationId,
              meetingJoinPhase: 'pre-join',
              vendorId: overrides.vendorId,
            },
            {
              name: args.name,
              correlationId: args.options.correlationId,
              meetingJoinPhase: undefined,
              vendorId: overrides.vendorId,
            },
          ]
        );
      });

      it('keeps auth mode and trigger time through delayed submission', async () => {
        const submit = sinon.stub(cd, 'submitToCallDiagnostics').resolves();
        const args = getAuthArgs();
        await cd.submitClientEvent({
          ...args,
          payload: {...args.payload, meetingJoinPhase: 'pre-join'},
          delaySubmitEvent: true,
        });
        assert.notCalled(submit);
        await cd.submitDelayedClientEvents();
        assert.calledOnceWithExactly(
          submit,
          sinon.match({
            event: expectedAuthEvent(args.name),
            originTime: {triggered: now.toISOString(), sent: 'not_defined_yet'},
          })
        );
        assert.notProperty(submit.firstCall.args[0].event, 'meetingJoinPhase');
        assert.deepEqual(cd.delayedClientEvents, []);
      });
    });

    describe('#buildClientEventFetchRequestOptions', () => {
      ['client.sign-in.start', 'client.idbroker.authorize.request', 'client.sign-in.end'].forEach(
        (name) => {
          [undefined, 'pre-login-id'].forEach((preLoginId) => {
            it(`preserves the phase default for existing ${name} callers`, () => {
              const event = cd.prepareClientEvent({
                name,
                options: {correlationId: 'meeting-correlation-id', preLoginId},
              });
              assert.equal(event.event.meetingJoinPhase, 'pre-join');
            });
          });
        }
      );

      it('keeps a caller-supplied meeting phase in a legacy request', async () => {
        const request = await cd.buildClientEventFetchRequestOptions({
          name: 'client.sign-in.start',
          options: {correlationId: 'meeting-correlation-id'},
          payload: {meetingJoinPhase: 'join'},
        });

        assert.equal(request.body.metrics[0].eventPayload.event.meetingJoinPhase, 'join');
      });

      it('preserves an explicit meeting phase for a pre-meeting caller', () => {
        const event = cd.prepareClientEvent({
          name: 'client.sign-in.end',
          options: {
            correlationId: 'meeting-correlation-id',
            meetingJoinPhase: 'join',
          },
        });
        assert.equal(event.event.meetingJoinPhase, 'join');
      });

      it('preserves the phase for events associated with a meeting', () => {
        const event = cd.prepareClientEvent({
          name: 'client.sign-in.end',
          options: {
            meetingId: fakeMeeting.id,
            meetingJoinPhase: 'join',
          },
        });
        assert.equal(event.event.meetingJoinPhase, 'join');
      });

      it('should add the locusCluster option to a pre-meeting event', async () => {
        const fetchOptions = await cd.buildClientEventFetchRequestOptions({
          name: 'client.interstitial-window.launched',
          options: {correlationId: 'correlationId', locusCluster: 'locus-k.wbx2.com'},
        });

        assert.equal(
          fetchOptions.body.metrics[0].eventPayload.event.identifiers.locusCluster,
          'locus-k.wbx2.com'
        );
      });

      [undefined, 'myPreLoginId'].forEach((preLoginId) => {
        it('returns expected options without preLoginId', async () => {
          const options = {
            meetingId: fakeMeeting.id,
            preLoginId,
          };
          cd.setMercuryConnectedStatus(true);
          const triggered = new Date();
          const fetchOptions = await cd.buildClientEventFetchRequestOptions({
            name: 'client.exit.app',
            payload: {trigger: 'user-interaction', canProceed: false},
            options,
          });

          assert.deepEqual(fetchOptions.body, {
            metrics: [
              {
                eventPayload: {
                  event: {
                    canProceed: false,
                    eventData: {
                      webClientDomain: 'whatever',
                      isMercuryConnected: true,
                    },
                    identifiers: {
                      correlationId: 'correlationId',
                      deviceId: 'deviceUrl',
                      locusId: 'url',
                      locusSessionId: 'locusSessionId',
                      locusStartTime: 'lastActive',
                      locusUrl: 'locus/url',
                      orgId: 'orgId',
                      userId: 'userId',
                    },
                    loginType: 'login-ci',
                    telemetryOptOut: undefined,
                    name: 'client.exit.app',
                    trigger: 'user-interaction',
                    userType: 'host',
                    isConvergedArchitectureEnabled: undefined,
                    webexSubServiceType: undefined,
                    webClientPreload: undefined,
                    isVipMeeting: false,
                    isAutomatedUser: false,
                    userActivation: undefined,
                  },
                  eventId: 'my-fake-id',
                  origin: {
                    buildType: 'test',
                    clientInfo: {
                      clientType: 'TEAMS_CLIENT',
                      clientVersion: 'webex-js-sdk/webex-version',
                      localNetworkPrefix: '192.168.1.80',
                      publicNetworkPrefix: '1.3.4.0',
                      os: getOSNameInternal() || 'unknown',
                      osVersion: getOSVersion() || 'unknown',
                      subClientType: 'WEB_APP',
                    },
                    environment: 'meeting_evn',
                    name: 'endpoint',
                    networkType: 'unknown',
                    upgradeChannel: 'test',
                    userAgent,
                  },
                  originTime: {
                    sent: 'not_defined_yet',
                    triggered: triggered.toISOString(),
                  },
                  senderCountryCode: webex.meetings.geoHintInfo?.countryCode,
                  version: 1,
                },
                type: ['diagnostic-event'],
              },
            ],
          });

          const rest = omit(fetchOptions, 'body');

          if (preLoginId) {
            assert.deepEqual(rest, {
              foo: 'bar',
              method: 'POST',
              resource: 'clientmetrics-prelogin',
              service: 'metrics',
              waitForServiceTimeout: config.metrics.waitForServiceTimeout,
              headers: {
                authorization: false,
                'x-prelogin-userid': preLoginId,
              },
            });
          } else {
            assert.deepEqual(rest, {
              foo: 'bar',
              method: 'POST',
              resource: 'clientmetrics',
              service: 'metrics',
              headers: {},
              waitForServiceTimeout: config.metrics.waitForServiceTimeout,
            });
          }

          const webexLoggerLogCalls = webex.logger.log.getCalls();

          assert.deepEqual(webexLoggerLogCalls[1].args, [
            'call-diagnostic-events -> ',
            'CallDiagnosticMetrics: @buildClientEventFetchRequestOptions. Building request options object for fetch()...',
            `name: client.exit.app`,
          ]);
        });
      });

      it('includes expected joinFlowVersion and meetingJoinPhase from options when in-meeting', async () => {
        // meetingId means in-meeting
        const options = {
          meetingId: fakeMeeting.id,
          joinFlowVersion: 'NewFTE',
          meetingJoinPhase: 'join',
        };

        const triggered = new Date();
        const fetchOptions = await cd.buildClientEventFetchRequestOptions({
          name: 'client.exit.app',
          payload: {trigger: 'user-interaction', canProceed: false},
          options,
        });

        assert.equal(
          fetchOptions.body.metrics[0].eventPayload.event.joinFlowVersion,
          options.joinFlowVersion
        );

        assert.equal(
          fetchOptions.body.metrics[0].eventPayload.event.meetingJoinPhase,
          options.meetingJoinPhase
        );
      });

      it('includes expected joinFlowVersion from meeting callStateForMetrics when in-meeting', async () => {
        // meetingId means in-meeting
        const options = {
          meetingId: fakeMeeting2.id,
        };

        const triggered = new Date();
        const fetchOptions = await cd.buildClientEventFetchRequestOptions({
          name: 'client.exit.app',
          payload: {trigger: 'user-interaction', canProceed: false},
          options,
        });

        assert.equal(fetchOptions.body.metrics[0].eventPayload.event.joinFlowVersion, 'Other');
      });

      it('prioritizes joinFlowVersion from options over meeting callStateForMetrics', async () => {
        // meetingId means in-meeting
        const options = {
          meetingId: fakeMeeting2.id,
          joinFlowVersion: 'NewFTE',
        };

        const triggered = new Date();
        const fetchOptions = await cd.buildClientEventFetchRequestOptions({
          name: 'client.exit.app',
          payload: {trigger: 'user-interaction', canProceed: false},
          options,
        });

        assert.equal(
          fetchOptions.body.metrics[0].eventPayload.event.joinFlowVersion,
          options.joinFlowVersion
        );
      });

      it('includes expected joinFlowVersion and meetingJoinPhase from options during prejoin', async () => {
        // correlationId and no meeting id means prejoin
        const options = {
          correlationId: 'myCorrelationId',
          preLoginId: 'myPreLoginId',
          joinFlowVersion: 'NewFTE',
          meetingJoinPhase: 'pre-join',
        };

        const triggered = new Date();
        const fetchOptions = await cd.buildClientEventFetchRequestOptions({
          name: 'client.exit.app',
          payload: {trigger: 'user-interaction', canProceed: false},
          options,
        });

        assert.equal(
          fetchOptions.body.metrics[0].eventPayload.event.joinFlowVersion,
          options.joinFlowVersion
        );

        assert.equal(
          fetchOptions.body.metrics[0].eventPayload.event.meetingJoinPhase,
          options.meetingJoinPhase
        );
      });

      it('includes expected meetingJoinPhase from meeting callStateForMetrics when in-meeting', async () => {
        // meetingId means in-meeting
        const options = {
          meetingId: fakeMeeting6.id,
        };

        const fetchOptions = await cd.buildClientEventFetchRequestOptions({
          name: 'client.exit.app',
          payload: {trigger: 'user-interaction', canProceed: false},
          options,
        });

        assert.equal(
          fetchOptions.body.metrics[0].eventPayload.event.meetingJoinPhase,
          'in-meeting'
        );
      });

      it('prioritizes meetingJoinPhase from options over meeting callStateForMetrics', async () => {
        // meetingId means in-meeting
        const options = {
          meetingId: fakeMeeting6.id,
          meetingJoinPhase: 'join',
        };

        const fetchOptions = await cd.buildClientEventFetchRequestOptions({
          name: 'client.exit.app',
          payload: {trigger: 'user-interaction', canProceed: false},
          options,
        });

        assert.equal(
          fetchOptions.body.metrics[0].eventPayload.event.meetingJoinPhase,
          options.meetingJoinPhase
        );
      });

      it('defaults meetingJoinPhase to pre-join during prejoin when not provided in options', async () => {
        // correlationId and no meeting id means prejoin
        const options = {
          correlationId: 'myCorrelationId',
          preLoginId: 'myPreLoginId',
        };

        const fetchOptions = await cd.buildClientEventFetchRequestOptions({
          name: 'client.exit.app',
          payload: {trigger: 'user-interaction', canProceed: false},
          options,
        });

        assert.equal(fetchOptions.body.metrics[0].eventPayload.event.meetingJoinPhase, 'pre-join');
      });

      it('builds request options before webex is ready (no meetings plugin or internal metrics config)', async () => {
        // before webex.ready the meetings plugin and internal metrics config are not available
        webex.meetings = undefined;
        webex.internal.metrics = undefined;

        const options = {
          correlationId: 'myCorrelationId',
          clientType: 'TEAMS_CLIENT',
          subClientType: 'WEB_APP',
        };

        const fetchOptions = await cd.buildClientEventFetchRequestOptions({
          name: 'client.exit.app',
          payload: {trigger: 'user-interaction', canProceed: false},
          options,
        });

        const eventPayload = fetchOptions.body.metrics[0].eventPayload;
        assert.equal(eventPayload.event.name, 'client.exit.app');
        assert.isUndefined(eventPayload.senderCountryCode);
        assert.isUndefined(fetchOptions.waitForServiceTimeout);
        assert.equal(fetchOptions.resource, 'clientmetrics');
      });
    });

    describe('#submitToCallDiagnosticsPreLogin', () => {
      it('should send request to call diagnostic batcher and saves preLoginId', () => {
        const requestStub = sinon.stub();
        //@ts-ignore
        const preLoginId = '123';
        //@ts-ignore
        cd.preLoginMetricsBatcher = {request: requestStub, savePreLoginId: sinon.stub()};
        //@ts-ignore
        cd.submitToCallDiagnosticsPreLogin({event: 'test'}, preLoginId);
        //@ts-ignore
        assert.calledWith(cd.preLoginMetricsBatcher.savePreLoginId, preLoginId);
        assert.calledWith(requestStub, {
          eventPayload: {event: 'test'},
          type: ['diagnostic-event'],
        });
      });
    });

    describe('#isServiceErrorExpected', () => {
      it('returns true for code mapped to "expected"', () => {
        assert.isTrue(cd.isServiceErrorExpected(2423012));
      });

      it('returns false for code mapped to "signaling"', () => {
        assert.isFalse(cd.isServiceErrorExpected(400001));
      });

      it('returns false for unmapped code', () => {
        assert.isFalse(cd.isServiceErrorExpected(999999));
      });
    });

    describe('#setDeviceInfo', () => {
      // The method is called in beforeEach itself. We are just testing it here
      it('sets the received deviceInfo to call-diagnostics', () => {
        const webexLoggerLogCalls = webex.logger.log.getCalls();
        const device = {userId: 'userId', url: 'deviceUrl', orgId: 'orgId'};

        assert.deepEqual(webexLoggerLogCalls[0].args, [
          'CallDiagnosticMetrics: @setDeviceInfo called',
          {userId: 'userId', deviceId: 'deviceUrl', orgId: 'orgId'},
        ]);

        assert.deepEqual(cd.device, device);
      });
    });

    describe('#submitDelayedClientEvents', () => {
      it('does not call submitClientEvent if there were no delayed events', () => {
        const submitClientEventSpy = sinon.spy(cd, 'submitClientEvent');

        cd.submitDelayedClientEvents();

        assert.notCalled(submitClientEventSpy);
      });

      it('calls submitClientEvent for every delayed event and clears delayedClientEvents array', () => {
        const submitClientEventSpy = sinon.spy(cd, 'submitClientEvent');
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');

        const options = {
          meetingId: 'meetingId',
          correlationId: 'correlationId',
        };

        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
          delaySubmitEvent: true,
        });

        cd.submitClientEvent({
          name: 'client.alert.removed',
          options,
          delaySubmitEvent: true,
        });

        cd.submitClientEvent({
          name: 'client.call.aborted',
          options,
          delaySubmitEvent: true,
        });

        assert.notCalled(submitToCallDiagnosticsSpy);
        assert.calledThrice(submitClientEventSpy);
        submitClientEventSpy.resetHistory();

        cd.submitDelayedClientEvents();

        assert.calledThrice(submitClientEventSpy);
        assert.calledWith(submitClientEventSpy.firstCall, {
          name: 'client.alert.displayed',
          payload: undefined,
          options: {
            meetingId: 'meetingId',
            correlationId: 'correlationId',
            triggeredTime: now.toISOString(),
          },
        });
        assert.calledWith(submitClientEventSpy.secondCall, {
          name: 'client.alert.removed',
          payload: undefined,
          options: {
            meetingId: 'meetingId',
            correlationId: 'correlationId',
            triggeredTime: now.toISOString(),
          },
        });
        assert.calledWith(submitClientEventSpy.thirdCall, {
          name: 'client.call.aborted',
          payload: undefined,
          options: {
            meetingId: 'meetingId',
            correlationId: 'correlationId',
            triggeredTime: now.toISOString(),
          },
        });
        submitClientEventSpy.resetHistory();

        cd.submitDelayedClientEvents();

        // should not call submitClientEvent again if delayedClientEvents was cleared
        assert.notCalled(submitClientEventSpy);
      });

      it('calls submitClientEvent for every delayed event with overrides and clears delayedClientEvents array', () => {
        const submitClientEventSpy = sinon.spy(cd, 'submitClientEvent');
        const submitToCallDiagnosticsSpy = sinon.spy(cd, 'submitToCallDiagnostics');

        const options = {
          meetingId: 'meetingId',
          correlationId: 'correlationId',
        };

        const overrides = {
          correlationId: 'newCorrelationId',
        };

        cd.submitClientEvent({
          name: 'client.alert.displayed',
          options,
          delaySubmitEvent: true,
        });

        cd.submitClientEvent({
          name: 'client.alert.removed',
          options,
          delaySubmitEvent: true,
        });

        cd.submitClientEvent({
          name: 'client.call.aborted',
          options,
          delaySubmitEvent: true,
        });

        assert.notCalled(submitToCallDiagnosticsSpy);
        assert.calledThrice(submitClientEventSpy);
        submitClientEventSpy.resetHistory();

        cd.submitDelayedClientEvents(overrides);

        assert.calledThrice(submitClientEventSpy);
        assert.calledWith(submitClientEventSpy.firstCall, {
          name: 'client.alert.displayed',
          payload: undefined,
          options: {
            meetingId: 'meetingId',
            correlationId: 'newCorrelationId',
            triggeredTime: now.toISOString(),
          },
        });
        assert.calledWith(submitClientEventSpy.secondCall, {
          name: 'client.alert.removed',
          payload: undefined,
          options: {
            meetingId: 'meetingId',
            correlationId: 'newCorrelationId',
            triggeredTime: now.toISOString(),
          },
        });
        assert.calledWith(submitClientEventSpy.thirdCall, {
          name: 'client.call.aborted',
          payload: undefined,
          options: {
            meetingId: 'meetingId',
            correlationId: 'newCorrelationId',
            triggeredTime: now.toISOString(),
          },
        });
        submitClientEventSpy.resetHistory();

        cd.submitDelayedClientEvents();

        // should not call submitClientEvent again if delayedClientEvents was cleared
        assert.notCalled(submitClientEventSpy);
      });
    });

    describe('#submitFeatureEvent', () => {
      it('should submit feature event successfully with meetingId', () => {
        const prepareDiagnosticEventSpy = sinon.spy(cd, 'prepareDiagnosticEvent');
        const submitToCallFeaturesSpy = sinon.spy(cd, 'submitToCallFeatures');
        sinon.stub(cd, 'getOrigin').returns({origin: 'fake-origin'});

        const options = {
          meetingId: fakeMeeting.id,
        };
        cd.setMercuryConnectedStatus(true);

        cd.submitFeatureEvent({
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
          options,
        });

        assert.calledWith(
          prepareDiagnosticEventSpy,
          {
            name: 'client.feature.meeting.summary',
            canProceed: true,
            identifiers: {
              correlationId: 'correlationId',
              userId: 'userId',
              deviceId: 'deviceUrl',
              orgId: 'orgId',
              locusUrl: 'locus/url',
              locusId: 'url',
              locusSessionId: 'locusSessionId',
              locusStartTime: 'lastActive',
            },
            eventData: {webClientDomain: 'whatever'},
            userType: 'host',
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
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
            key: 'UcfFeatureUsage',
          },
          options
        );

        assert.calledWith(submitToCallFeaturesSpy, {
          eventId: 'my-fake-id',
          version: 1,
          origin: {
            origin: 'fake-origin',
          },
          event: {
            canProceed: true,
            eventData: {webClientDomain: 'whatever'},
            identifiers: {
              correlationId: 'correlationId',
              deviceId: 'deviceUrl',
              locusId: 'url',
              locusStartTime: 'lastActive',
              locusUrl: 'locus/url',
              locusSessionId: 'locusSessionId',
              orgId: 'orgId',
              userId: 'userId',
            },
            loginType: 'login-ci',
            telemetryOptOut: undefined,
            name: 'client.feature.meeting.summary',
            userType: 'host',
            isConvergedArchitectureEnabled: undefined,
            webexSubServiceType: undefined,
            webClientPreload: undefined,
            isVipMeeting: false,
            isAutomatedUser: false,
            userActivation: undefined,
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
            key: 'UcfFeatureUsage',
          },
          originTime: {
            sent: 'not_defined_yet',
            triggered: now.toISOString(),
          },
          senderCountryCode: 'UK',
        });

        const webexLoggerLogCalls = webex.logger.log.getCalls();
        assert.deepEqual(webexLoggerLogCalls[1].args, [
          'call-diagnostic-events-feature -> ',
          'CallFeatureMetrics: @submitFeatureEvent. Submit Client Feature Event CA event.',
          `name: client.feature.meeting.summary`,
        ]);
      });
    });

    describe('#submitDelayedClientFeatureEvents', () => {
      it('does not call submitFeatureEvent if there were no delayed events', () => {
        const submitFeatureEventSpy = sinon.spy(cd, 'submitFeatureEvent');

        cd.submitDelayedClientFeatureEvents();

        assert.notCalled(submitFeatureEventSpy);
      });

      it('calls submitFeatureEvent for every delayed event and clears delayedClientFeatureEvents array', () => {
        const submitFeatureEventSpy = sinon.spy(cd, 'submitFeatureEvent');
        const submitToCallFeaturesSpy = sinon.spy(cd, 'submitToCallFeatures');

        const options = {
          meetingId: 'meetingId',
        };

        cd.submitFeatureEvent({
          name: 'client.feature.meeting.summary',
          options,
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
          delaySubmitEvent: true,
        });

        cd.submitFeatureEvent({
          name: 'client.feature.meeting.summary',
          options,
          payload: {
            meetingSummaryInfo: {
              featureName: 'syncSystemVideoStatus',
              featureActions: [
                {
                  actionName: 'syncMeetingVideoUnmuteStatusToSystem',
                  actionId: '13400',
                  isInitialValue: false,
                  clickCount: '1',
                },
              ],
            },
          },
          delaySubmitEvent: true,
        });

        assert.notCalled(submitToCallFeaturesSpy);
        assert.calledTwice(submitFeatureEventSpy);
        submitFeatureEventSpy.resetHistory();

        cd.submitDelayedClientFeatureEvents();

        assert.calledTwice(submitFeatureEventSpy);
        assert.calledWith(submitFeatureEventSpy.firstCall, {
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
          options: {
            meetingId: 'meetingId',
            triggeredTime: now.toISOString(),
          },
        });
        assert.calledWith(submitFeatureEventSpy.secondCall, {
          name: 'client.feature.meeting.summary',
          payload: {
            meetingSummaryInfo: {
              featureName: 'syncSystemVideoStatus',
              featureActions: [
                {
                  actionName: 'syncMeetingVideoUnmuteStatusToSystem',
                  actionId: '13400',
                  isInitialValue: false,
                  clickCount: '1',
                },
              ],
            },
          },
          options: {
            meetingId: 'meetingId',
            triggeredTime: now.toISOString(),
          },
        });
        submitFeatureEventSpy.resetHistory();

        cd.submitDelayedClientFeatureEvents();

        // should not call submitFeatureEventSpy again if delayedClientFeatureEvents was cleared
        assert.notCalled(submitFeatureEventSpy);
      });
    });

    describe('#clearEventLimitsForCorrelationId', () => {
      beforeEach(() => {
        cd.clearEventLimits();
      });

      it('should clear event limits for specific correlationId only', () => {
        // Use the actual correlationIds from our fakeMeeting fixtures
        const correlationId1 = fakeMeeting.correlationId; // e.g. 'correlationId1'
        const correlationId2 = fakeMeeting2.correlationId; // e.g. 'correlationId2'
        const options1 = {meetingId: fakeMeeting.id};
        const options2 = {meetingId: fakeMeeting2.id};
        const payload = {mediaType: 'video' as const};

        // Set up events for both correlations to trigger limits
        cd.submitClientEvent({name: 'client.media.render.start', payload, options: options1});
        cd.submitClientEvent({name: 'client.media.render.start', payload, options: options2});
        cd.submitClientEvent({name: 'client.media.render.start', payload, options: options1});
        cd.submitClientEvent({name: 'client.media.render.start', payload, options: options2});
        assert.isTrue(cd.eventLimitTracker.size > 0);
        assert.isTrue(cd.eventLimitWarningsLogged.size > 0);

        // Clear limits for only correlationId1 (present)
        cd.clearEventLimitsForCorrelationId(correlationId1);

        const remainingTrackerKeys = Array.from(cd.eventLimitTracker.keys());
        const remainingWarningKeys = Array.from(cd.eventLimitWarningsLogged.keys());

        // Should have no keys with correlationId1
        assert.isFalse(remainingTrackerKeys.some((key) => key.split(':')[1] === correlationId1));
        assert.isFalse(remainingWarningKeys.some((key) => key.split(':')[1] === correlationId1));

        // Should still have keys with correlationId2
        assert.isTrue(remainingTrackerKeys.some((key) => key.split(':')[1] === correlationId2));
        assert.isTrue(remainingWarningKeys.some((key) => key.split(':')[1] === correlationId2));
      });

      it('should handle empty correlationId gracefully', () => {
        const options = {meetingId: fakeMeeting.id};
        const payload = {mediaType: 'video' as const};

        // Set up some tracking data
        cd.submitClientEvent({
          name: 'client.media.render.start',
          payload,
          options,
        });

        cd.submitClientEvent({
          name: 'client.media.render.start',
          payload,
          options,
        });

        const initialTrackerSize = cd.eventLimitTracker.size;
        const initialWarningsSize = cd.eventLimitWarningsLogged.size;

        // Should not clear anything for empty correlationId
        cd.clearEventLimitsForCorrelationId('');
        cd.clearEventLimitsForCorrelationId(null as any);
        cd.clearEventLimitsForCorrelationId(undefined as any);

        assert.equal(cd.eventLimitTracker.size, initialTrackerSize);
        assert.equal(cd.eventLimitWarningsLogged.size, initialWarningsSize);
      });

      it('should handle non-existent correlationId gracefully', () => {
        const options = {meetingId: fakeMeeting.id};
        const payload = {mediaType: 'video' as const};

        // Set up some tracking data
        cd.submitClientEvent({
          name: 'client.media.render.start',
          payload,
          options,
        });

        const initialTrackerSize = cd.eventLimitTracker.size;
        const initialWarningsSize = cd.eventLimitWarningsLogged.size;

        // Should not clear anything for non-existent correlationId
        cd.clearEventLimitsForCorrelationId('nonExistentCorrelationId');

        assert.equal(cd.eventLimitTracker.size, initialTrackerSize);
        assert.equal(cd.eventLimitWarningsLogged.size, initialWarningsSize);
      });

      it('should clear multiple event types for the same correlationId', () => {
        const correlationId = fakeMeeting.correlationId;
        const options = {meetingId: fakeMeeting.id};
        const videoPayload = {mediaType: 'video' as const};
        const audioPayload = {mediaType: 'audio' as const};
        const roapPayload = {roap: {messageType: 'OFFER' as const}};

        // Set up multiple event types for the same correlation
        cd.submitClientEvent({
          name: 'client.media.render.start',
          payload: videoPayload,
          options,
        });

        cd.submitClientEvent({
          name: 'client.media.render.start',
          payload: audioPayload,
          options,
        });

        cd.submitClientEvent({
          name: 'client.roap-message.sent',
          payload: roapPayload,
          options,
        });

        // Trigger limits
        cd.submitClientEvent({
          name: 'client.media.render.start',
          payload: videoPayload,
          options,
        });

        cd.submitClientEvent({
          name: 'client.media.render.start',
          payload: audioPayload,
          options,
        });

        cd.submitClientEvent({
          name: 'client.roap-message.sent',
          payload: roapPayload,
          options,
        });

        assert.isTrue(cd.eventLimitTracker.size > 0);
        assert.isTrue(cd.eventLimitWarningsLogged.size > 0);

        // Clear all limits for this correlationId
        cd.clearEventLimitsForCorrelationId(correlationId);

        // Should clear all tracking data for this correlationId
        assert.equal(cd.eventLimitTracker.size, 0);
        assert.equal(cd.eventLimitWarningsLogged.size, 0);
      });

      it('should allow events to be sent again after clearing limits for correlationId', () => {
        const correlationId = fakeMeeting.correlationId;
        const options = {meetingId: fakeMeeting.id};
        const payload = {mediaType: 'video' as const};
        const submitToCallDiagnosticsStub = sinon.stub(cd, 'submitToCallDiagnostics');

        // Send first event (should succeed)
        cd.submitClientEvent({
          name: 'client.media.render.start',
          payload,
          options,
        });

        assert.calledOnce(submitToCallDiagnosticsStub);
        submitToCallDiagnosticsStub.resetHistory();

        // Send second event (should be blocked)
        cd.submitClientEvent({
          name: 'client.media.render.start',
          payload,
          options,
        });

        assert.notCalled(submitToCallDiagnosticsStub);

        // Clear limits for this correlationId
        cd.clearEventLimitsForCorrelationId(correlationId);

        // Send event again (should succeed after clearing)
        cd.submitClientEvent({
          name: 'client.media.render.start',
          payload,
          options,
        });

        assert.calledOnce(submitToCallDiagnosticsStub);
      });
    });
  });
});
