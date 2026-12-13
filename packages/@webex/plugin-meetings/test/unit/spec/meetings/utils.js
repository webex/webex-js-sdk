import 'jsdom-global/register';
import {assert} from '@webex/test-helper-chai';
import sinon from 'sinon';
import {CapabilityState, WebCapabilities} from '@webex/web-capabilities';

import MeetingsUtil from '@webex/plugin-meetings/src/meetings/util';
import Metrics from '@webex/plugin-meetings/src/metrics';
import BEHAVIORAL_METRICS from '@webex/plugin-meetings/src/metrics/constants';
import LoggerProxy from '@webex/plugin-meetings/src/common/logs/logger-proxy';

const multipartSitePrefixList = ['.my.', '.mydmz.', '.mybts.', '.mydev.', '.myats2.', '.myats.'];

describe('plugin-meetings', () => {
  beforeEach(() => {
    sinon.stub(Metrics, 'sendBehavioralMetric');
  });
  afterEach(() => {
    sinon.restore();
  });
  describe('Meetings utils function', () => {
    describe('#isE2eeEnabledAndSupported', () => {
      it('requires E2EE config and WebAssembly support', () => {
        const supportsWasmStub = sinon.stub(WebCapabilities, 'supportsWasm');
        supportsWasmStub.returns(CapabilityState.CAPABLE);

        assert.isTrue(MeetingsUtil.isE2eeEnabledAndSupported({meetings: {enableE2ee: true}}));
        assert.isFalse(MeetingsUtil.isE2eeEnabledAndSupported({meetings: {enableE2ee: false}}));
        assert.isFalse(MeetingsUtil.isE2eeEnabledAndSupported({}));
        assert.isFalse(MeetingsUtil.isE2eeEnabledAndSupported(undefined));

        supportsWasmStub.returns(CapabilityState.NOT_CAPABLE);
        assert.isFalse(MeetingsUtil.isE2eeEnabledAndSupported({meetings: {enableE2ee: true}}));
      });
    });

    describe('#parseDefaultSiteFromMeetingPreferences', () => {
      it('should return the default true site from user preferences', () => {
        const userPreferences = {
          sites: [
            {
              siteUrl: 'site1-example.webex.com',
              default: false,
            },
            {
              siteUrl: 'site2-example.webex.com',
              default: false,
            },
            {
              siteUrl: 'go.webex.com',
              default: true,
            },
            {
              siteUrl: 'site3-example.webex.com',
              default: false,
            },
          ],
        };

        assert.equal(
          MeetingsUtil.parseDefaultSiteFromMeetingPreferences(userPreferences),
          'go.webex.com'
        );
      });

      it('should take the first site if none are default', () => {
        const userPreferences = {
          sites: [
            {
              siteUrl: 'site1-example.webex.com',
              default: false,
            },
            {
              siteUrl: 'site2-example.webex.com',
              default: false,
            },
            {
              siteUrl: 'site3-example.webex.com',
              default: false,
            },
          ],
        };

        assert.equal(
          MeetingsUtil.parseDefaultSiteFromMeetingPreferences(userPreferences),
          'site1-example.webex.com'
        );
      });

      it('should work fine if sites an empty array', () => {
        const userPreferences = {
          sites: [],
        };

        assert.equal(MeetingsUtil.parseDefaultSiteFromMeetingPreferences(userPreferences), '');
      });
    });

    describe('#hasH264Codec', () => {
      let isCapableOfReceivingVideoCodecStub;

      beforeEach(() => {
        // Use a fresh logger so warning assertions do not inherit shared Sinon stubs.
        sinon.stub(LoggerProxy, 'logger').value({warn: sinon.stub()});
        isCapableOfReceivingVideoCodecStub = sinon.stub(
          WebCapabilities,
          'isCapableOfReceivingVideoCodec'
        );
      });

      it('returns true when video/H264 reports CAPABLE', async () => {
        isCapableOfReceivingVideoCodecStub.withArgs('video/H264').returns(CapabilityState.CAPABLE);

        const result = await MeetingsUtil.hasH264Codec();
        assert.equal(result, true);
        assert.calledOnceWithExactly(isCapableOfReceivingVideoCodecStub, 'video/H264');
      });

      it('returns false when video/H264 reports NOT_CAPABLE', async () => {
        isCapableOfReceivingVideoCodecStub
          .withArgs('video/H264')
          .returns(CapabilityState.NOT_CAPABLE);

        const result = await MeetingsUtil.hasH264Codec();
        assert.equal(result, false);
        assert.calledOnceWithExactly(isCapableOfReceivingVideoCodecStub, 'video/H264');
      });

      it('falls back to RTCPeerConnection when isCapableOfReceivingVideoCodec throws', async () => {
        isCapableOfReceivingVideoCodecStub.throws(new Error('WebCapabilities unavailable'));
        const mockPc = {createOffer: sinon.stub(), close: sinon.stub()};
        global.window.RTCPeerConnection = sinon.stub().returns(mockPc);
        mockPc.createOffer.resolves({sdp: 'v=0\r\na=rtpmap:96 H264/90000\r\n'});

        assert.equal(await MeetingsUtil.hasH264Codec(), true);
        assert.calledOnce(mockPc.close);

        delete global.window.RTCPeerConnection;
      });

      describe('when video/H264 reports UNKNOWN (falls back to RTCPeerConnection)', () => {
        let mockPc;

        beforeEach(() => {
          isCapableOfReceivingVideoCodecStub
            .withArgs('video/H264')
            .returns(CapabilityState.UNKNOWN);
          mockPc = {createOffer: sinon.stub(), close: sinon.stub()};
          global.window.RTCPeerConnection = sinon.stub().returns(mockPc);
        });

        afterEach(() => {
          delete global.window.RTCPeerConnection;
        });

        it('returns true when SDP contains H264', async () => {
          mockPc.createOffer.resolves({sdp: 'v=0\r\na=rtpmap:96 H264/90000\r\n'});

          assert.equal(await MeetingsUtil.hasH264Codec(), true);
          assert.calledOnce(mockPc.close);
        });

        it('returns false when SDP does not contain H264', async () => {
          mockPc.createOffer.resolves({sdp: 'v=0\r\na=rtpmap:96 VP8/90000\r\n'});

          assert.equal(await MeetingsUtil.hasH264Codec(), false);
          assert.calledOnce(mockPc.close);
        });

        it('returns false when SDP is undefined', async () => {
          mockPc.createOffer.resolves({sdp: undefined});

          assert.equal(await MeetingsUtil.hasH264Codec(), false);
          assert.calledOnce(mockPc.close);
        });

        it('logs a warning and returns false when createOffer throws', async () => {
          mockPc.createOffer.rejects(new Error('createOffer failed'));

          assert.equal(await MeetingsUtil.hasH264Codec(), false);
          assert.calledOnce(mockPc.close);
          assert.calledWith(
            LoggerProxy.logger.warn,
            'Meetings:util#hasH264Codec --> Error creating peerConnection for H.264 test.'
          );
        });

        it('logs a warning and returns false when RTCPeerConnection constructor throws', async () => {
          global.window.RTCPeerConnection = sinon.stub().throws(new Error('no RTCPeerConnection'));

          assert.equal(await MeetingsUtil.hasH264Codec(), false);
          assert.calledWith(
            LoggerProxy.logger.warn,
            'Meetings:util#hasH264Codec --> Error creating peerConnection for H.264 test.'
          );
        });
      });
    });

    describe('#getSiteName', () => {
      it('gets the site name from a standard Webex site', () => {
        assert.equal(MeetingsUtil.getSiteName('go.webex.com', multipartSitePrefixList), 'go');
      });

      it('gets the site name from a my Webex site', () => {
        assert.equal(MeetingsUtil.getSiteName('go.my.webex.com', multipartSitePrefixList), 'go.my');
      });

      it('uses the configured multipart site prefix list', () => {
        assert.equal(MeetingsUtil.getSiteName('go.custom.webex.com', ['.custom.']), 'go.custom');
      });

      it('falls back to the first label when the multipart site prefix list does not match', () => {
        assert.equal(MeetingsUtil.getSiteName('go.my.webex.com', ['.custom.']), 'go');
      });

      it('returns null when the site is empty', () => {
        assert.equal(MeetingsUtil.getSiteName('', multipartSitePrefixList), null);
      });
    });

    describe('#getThisDevice', () => {
      it('return null if no devices in self', () => {
        const newLocus = {};
        assert.equal(MeetingsUtil.getThisDevice(newLocus, '123'), null);
      });
      it('return null if no matched device in self', () => {
        const newLocus = {
          self: {
            devices: [{state: 'JOINED', url: '456'}],
          },
        };
        assert.equal(MeetingsUtil.getThisDevice(newLocus, '123'), null);
      });
      it('return the device match with current device', () => {
        const newLocus = {
          self: {
            devices: [{state: 'JOINED', url: '123'}],
          },
        };
        assert.deepEqual(MeetingsUtil.getThisDevice(newLocus, '123'), {
          state: 'JOINED',
          url: '123',
        });
      });
    });

    describe('#isBreakoutLocusDTO', () => {
      it('returns false is no breakout in locus.controls', () => {
        const newLocus = {
          controls: {},
        };

        assert.equal(MeetingsUtil.isBreakoutLocusDTO(newLocus), false);
      });

      it('returns is breakout locus DTO if sessionType is BREAKOUT', () => {
        const newLocus = {
          controls: {
            breakout: {
              sessionType: 'BREAKOUT',
            },
          },
        };
        assert.equal(MeetingsUtil.isBreakoutLocusDTO(newLocus), true);
      });

      it('returns is not breakout locus DTO if sessionType is MAIN', () => {
        const newLocus = {
          controls: {
            breakout: {
              sessionType: 'MAIN',
            },
          },
        };
        assert.equal(MeetingsUtil.isBreakoutLocusDTO(newLocus), false);
      });

      it('returns true if newLocus.info.isBreakout is true', () => {
        const newLocus = {
          info: {
            isBreakout: true,
          },
        };
        assert.equal(MeetingsUtil.isBreakoutLocusDTO(newLocus), true);
      });

      it('returns false if newLocus.info.isBreakout is false', () => {
        const newLocus = {
          info: {
            isBreakout: false,
          },
        };
        assert.equal(MeetingsUtil.isBreakoutLocusDTO(newLocus), false);
      });

      it('returns true if both sessionType is BREAKOUT and info.isBreakout is true', () => {
        const newLocus = {
          controls: {
            breakout: {
              sessionType: 'BREAKOUT',
            },
          },
          info: {
            isBreakout: true,
          },
        };
        assert.equal(MeetingsUtil.isBreakoutLocusDTO(newLocus), true);
      });
    });

    describe('#isMainAssociatedWithBreakout', () => {
      it('returns true when breakout control url matches main locus breakout url', () => {
        const mainLocus = {
          url: 'main-locus-url',
          controls: {
            breakout: {
              url: 'breakout-control-url',
            },
          },
        };
        const breakoutLocus = {
          controls: {
            breakout: {
              url: 'breakout-control-url',
            },
          },
        };

        assert.equal(MeetingsUtil.isMainAssociatedWithBreakout(mainLocus, breakoutLocus), true);
      });

      it('returns true when breakout self device replaces the main locus url', () => {
        const mainLocus = {
          url: 'main-locus-url',
          controls: {},
        };
        const breakoutLocus = {
          controls: {
            breakout: {
              url: 'other-breakout-url',
            },
          },
          self: {
            deviceUrl: 'device-url-1',
            devices: [
              {
                url: 'device-url-1',
                replaces: [{locusUrl: 'main-locus-url'}],
              },
            ],
          },
        };

        assert.equal(MeetingsUtil.isMainAssociatedWithBreakout(mainLocus, breakoutLocus), true);
      });

      it('returns false when breakout locus is not associated with the main locus', () => {
        const mainLocus = {
          url: 'main-locus-url',
          controls: {
            breakout: {
              url: 'breakout-control-url',
            },
          },
        };
        const breakoutLocus = {
          controls: {
            breakout: {
              url: 'different-breakout-url',
            },
          },
          self: {
            deviceUrl: 'device-url-1',
            devices: [
              {
                url: 'device-url-1',
                replaces: [{locusUrl: 'another-main-locus-url'}],
              },
            ],
          },
        };

        assert.equal(MeetingsUtil.isMainAssociatedWithBreakout(mainLocus, breakoutLocus), false);
      });
    });

    describe('#isWholeMeetingEnded', () => {
      [
        {
          description: 'state is INACTIVE with no endMeetingReason',
          fullState: {state: 'INACTIVE'},
          expected: true,
        },
        {
          description: 'state is INACTIVE with endMeetingReason OTHER',
          fullState: {state: 'INACTIVE', endMeetingReason: 'SOME_OTHER_REASON'},
          expected: true,
        },
        {
          description: 'state is INACTIVE with endMeetingReason BREAKOUT_ENDED',
          fullState: {state: 'INACTIVE', endMeetingReason: 'BREAKOUT_ENDED'},
          expected: false,
        },
        {
          description: 'state is not INACTIVE',
          fullState: {state: 'ACTIVE', endMeetingReason: 'SOME_OTHER_REASON'},
          expected: false,
        },
      ].forEach(({description, fullState, expected}) => {
        it(`returns ${expected} when ${description}`, () => {
          assert.equal(MeetingsUtil.isWholeMeetingEnded(fullState), expected);
        });
      });
    });

    describe('#isSelfMovedOrBreakoutEnded', () => {
      [
        {description: 'locus is undefined', locus: undefined, expected: false},
        {
          description: 'self state is JOINED',
          locus: {self: {state: 'JOINED', reason: 'OTHER'}},
          expected: false,
        },
        {
          description: 'self state is LEFT with reason MOVED',
          locus: {self: {state: 'LEFT', reason: 'MOVED'}},
          expected: true,
        },
        {
          description: 'fullState is INACTIVE with BREAKOUT_ENDED',
          locus: {
            self: {state: 'LEFT', reason: 'OTHER'},
            fullState: {state: 'INACTIVE', endMeetingReason: 'BREAKOUT_ENDED'},
          },
          expected: true,
        },
        {
          description: 'fullState is INACTIVE with different endMeetingReason',
          locus: {
            self: {state: 'LEFT', reason: 'OTHER'},
            fullState: {state: 'INACTIVE', endMeetingReason: 'SOME_OTHER_REASON'},
          },
          expected: false,
        },
        {
          description: 'fullState is missing',
          locus: {self: {state: 'LEFT', reason: 'OTHER'}},
          expected: false,
        },
        {
          description: 'endMeetingReason is missing',
          locus: {self: {state: 'LEFT', reason: 'OTHER'}, fullState: {state: 'INACTIVE'}},
          expected: false,
        },
      ].forEach(({description, locus, expected}) => {
        it(`returns ${expected} when ${description}`, () => {
          assert.equal(MeetingsUtil.isSelfMovedOrBreakoutEnded(locus), expected);
        });
      });
    });

    describe('#isOneOnOneCall', () => {
      [
        {description: 'locus is undefined', locus: undefined, expected: false},
        {description: 'fullState is missing', locus: {}, expected: false},
        {description: 'fullState.type is missing', locus: {fullState: {}}, expected: false},
        {description: 'fullState.type is CALL', locus: {fullState: {type: 'CALL'}}, expected: true},
        {
          description: 'fullState.type is SIP_BRIDGE',
          locus: {fullState: {type: 'SIP_BRIDGE'}},
          expected: true,
        },
        {
          description: 'fullState.type is SPACE_SHARE',
          locus: {fullState: {type: 'SPACE_SHARE'}},
          expected: true,
        },
        {
          description: 'fullState.type is MEETING',
          locus: {fullState: {type: 'MEETING'}},
          expected: false,
        },
      ].forEach(({description, locus, expected}) => {
        it(`returns ${expected} when ${description}`, () => {
          assert.equal(MeetingsUtil.isOneOnOneCall(locus), expected);
        });
      });
    });

    describe('#joinedOnThisDevice', () => {
      it('return false if no devices in self', () => {
        const newLocus = {};
        assert.equal(MeetingsUtil.joinedOnThisDevice(null, newLocus, '123'), false);
      });
      it('return true if joined on this device', () => {
        const newLocus = {
          self: {
            devices: [{state: 'JOINED', correlationId: '111', url: '123'}],
          },
        };
        const meeting = {
          correlationId: '111',
        };

        assert.equal(MeetingsUtil.joinedOnThisDevice(meeting, newLocus, '123'), true);
      });
      it('return true if selfMoved on this device', () => {
        const newLocus = {
          self: {
            devices: [{state: 'LEFT', reason: 'MOVED', correlationId: '111', url: '123'}],
          },
        };
        const meeting = {
          correlationId: '111',
        };

        assert.equal(MeetingsUtil.joinedOnThisDevice(meeting, newLocus, '123'), true);
      });
    });

    describe('#handleRoapMercury', () => {
      let envelope;
      let meetingCollection;
      let roapMessageReceived;
      let handleTurnDiscoveryResponse;
      let meeting;

      beforeEach(() => {
        roapMessageReceived = sinon.stub();
        handleTurnDiscoveryResponse = sinon.stub();

        meeting = {
          id: 'meeting-id',
          roapMessageReceived,
          roap: {
            turnDiscovery: {handleTurnDiscoveryResponse},
          },
        };
        envelope = {
          data: {
            message: {
              seq: 'seq',
              messageType: 'messageType',
              tieBreaker: 'tieBreaker',
              errorType: 'errorType',
              errorCause: 'errorCause',
              sdps: [{id: 'sdp-1'}],
            },
            correlationId: 'correlationId',
            eventType: 'locus.message.roap',
          },
        };
        meetingCollection = {
          getByKey: () => meeting,
        };
      });

      it('it sends the correct behaviour metric', () => {
        MeetingsUtil.handleRoapMercury(envelope, meetingCollection);
        assert.calledWith(
          Metrics.sendBehavioralMetric,
          BEHAVIORAL_METRICS.ROAP_MERCURY_EVENT_RECEIVED,
          {
            correlation_id: 'correlationId',
            seq: 'seq',
            message_type: 'messageType',
            error_type: 'errorType',
            error_cause: 'errorCause',
          }
        );
        assert.calledWith(roapMessageReceived, {
          seq: 'seq',
          messageType: 'messageType',
          errorType: 'errorType',
          tieBreaker: 'tieBreaker',
          errorCause: 'errorCause',
          sdp: {id: 'sdp-1'},
        });
      });

      it('calls handleTurnDiscoveryResponse for TURN_DISCOVERY_RESPONSE', () => {
        envelope.data.message.messageType = 'TURN_DISCOVERY_RESPONSE';
        delete envelope.data.message.sdps;
        MeetingsUtil.handleRoapMercury(envelope, meetingCollection);
        assert.calledWith(
          meeting.roap.turnDiscovery.handleTurnDiscoveryResponse,
          {
            seq: 'seq',
            messageType: 'TURN_DISCOVERY_RESPONSE',
            errorType: 'errorType',
            tieBreaker: 'tieBreaker',
            errorCause: 'errorCause',
          },
          'from mercury'
        );
      });
    });
  });

  describe('#isValidBreakoutLocus', () => {
    it('returns false if is not breakout locus', () => {
      const newLocus = {
        controls: {},
      };

      assert.equal(MeetingsUtil.isValidBreakoutLocus(newLocus), false);
    });

    it('returns false if fullState is inactive', () => {
      const newLocus = {
        controls: {
          breakout: {
            sessionType: 'BREAKOUT',
          },
        },
        fullState: {
          state: 'INACTIVE',
        },
      };
      assert.equal(MeetingsUtil.isValidBreakoutLocus(newLocus), false);
    });

    it('returns false if self is not joined', () => {
      const newLocus = {
        controls: {
          breakout: {
            sessionType: 'BREAKOUT',
          },
        },
        fullState: {
          state: 'ACTIVE',
        },
        self: {
          state: 'LEFT',
        },
      };
      assert.equal(MeetingsUtil.isValidBreakoutLocus(newLocus), false);
    });

    it('returns true if self is JOINED and fullState is active', () => {
      const newLocus = {
        controls: {
          breakout: {
            sessionType: 'BREAKOUT',
          },
        },
        fullState: {
          state: 'ACTIVE',
        },
        self: {
          state: 'JOINED',
        },
      };
      assert.equal(MeetingsUtil.isValidBreakoutLocus(newLocus), true);
    });
  });

  describe('#getMediaServer', () => {
    it('returns the contents of o-line lower cased', () => {
      const sdp1 =
        'v=0\r\no=homer 0 1 IN IP4 23.89.67.81\r\ns=-\r\nc=IN IP4 23.89.67.81\r\nb=TIAS:128000\r\nt=0 0\r\na=ice-lite\r\n';
      assert.equal(MeetingsUtil.getMediaServer(sdp1), 'homer');

      const sdp2 =
        'v=0\r\no=HOMER 0 1 IN IP4 23.89.67.81\r\ns=-\r\nc=IN IP4 23.89.67.81\r\nb=TIAS:128000\r\nt=0 0\r\na=ice-lite\r\n';
      assert.equal(MeetingsUtil.getMediaServer(sdp2), 'homer');
    });
  });

  describe('#getCorrelationIdForDevice', () => {
    it('should return correlationId if device with matching url is found', () => {
      const locusSelf = {
        devices: [
          {url: 'deviceUrl1', correlationId: 'correlationId1'},
          {url: 'deviceUrl2', correlationId: 'correlationId2'},
        ],
      };

      const correlationId = MeetingsUtil.getCorrelationIdForDevice('deviceUrl1', locusSelf);
      assert.equal(correlationId, 'correlationId1');
    });

    it('should return false if no device with matching url is found', () => {
      const locusSelf = {
        devices: [
          {url: 'deviceUrl1', correlationId: 'correlationId1'},
          {url: 'deviceUrl2', correlationId: 'correlationId2'},
        ],
      };

      const correlationId = MeetingsUtil.getCorrelationIdForDevice('deviceUrl3', locusSelf);
      assert.equal(correlationId, false);
    });

    it('should return false if device with matching url has no correlationId', () => {
      const locusSelf = {
        devices: [{url: 'deviceUrl1'}, {url: 'deviceUrl2', correlationId: 'correlationId2'}],
      };

      const correlationId = MeetingsUtil.getCorrelationIdForDevice('deviceUrl1', locusSelf);
      assert.equal(correlationId, false);
    });

    it('should return false if locusSelf has no devices', () => {
      const locusSelf = {};

      const correlationId = MeetingsUtil.getCorrelationIdForDevice('deviceUrl1', locusSelf);
      assert.equal(correlationId, false);
    });

    it('should return false if locusSelf is null or undefined', () => {
      let correlationId = MeetingsUtil.getCorrelationIdForDevice('deviceUrl1', null);
      assert.equal(correlationId, false);

      correlationId = MeetingsUtil.getCorrelationIdForDevice('deviceUrl1', undefined);
      assert.equal(correlationId, false);
    });
  });
});
