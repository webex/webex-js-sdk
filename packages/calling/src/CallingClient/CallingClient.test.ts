import {Mutex} from 'async-mutex';
import * as Media from '@webex/internal-media-core';
import {LOGGER} from '../Logger/types';
import {
  getTestUtilsWebex,
  getMockRequestTemplate,
  getMobiusDiscoveryResponse,
} from '../common/testUtil';
import {
  CallType,
  RegistrationStatus,
  ServiceIndicator,
  ALLOWED_SERVICES,
  HTTP_METHODS,
  WebexRequestPayload,
} from '../common/types';
/* eslint-disable dot-notation */
import {
  CALLING_CLIENT_EVENT_KEYS,
  CallSessionEvent,
  MOBIUS_EVENT_KEYS,
  MOBIUS_SOCKET_DISCONNECT_REASON,
  SessionType,
} from '../Events/types';
import log from '../Logger';
import {CallingClient, createClient} from './CallingClient';
import {ICallingClient} from './types';
import * as utils from '../common/Utils';
import {getCallManager} from './calling/callManager';
import {
  CALLING_CLIENT_FILE,
  DISCOVERY_URL,
  NETWORK_FLAP_TIMEOUT,
  REGISTRATION_FILE,
  CALLING_USER_AGENT,
  CISCO_DEVICE_URL,
  SPARK_USER_AGENT,
  URL_ENDPOINT,
} from './constants';
import {MOCK_MULTIPLE_SESSIONS_EVENT, MOCK_SESSION_EVENT} from './callRecordFixtures';
import {ILine} from './line/types';
import {
  regionBody,
  regionPayload,
  primaryUrl,
  discoveryPayload,
  registrationPayload,
  mockEUServiceHosts,
  mockIntServiceHosts,
  mockEUIntServiceHosts,
  mockCatalogEU,
  mockCatalogUSInt,
  mockCatalogUS,
  mockCatalogEUInt,
  mockUSServiceHosts,
} from './callingClientFixtures';
import Line from './line';
import * as LineModule from './line';
import {filterMobiusUris, normalizeMobiusUris} from '../common/Utils';
import {URL} from './registration/registerFixtures';
import {ICall} from './calling/types';
import {ServiceHost} from '../SDKConnector/types';
import {METHOD_START_MESSAGE} from '../common/constants';
import {METRIC_EVENT, CONNECTION_ACTION, METRIC_TYPE} from '../Metrics/types';
import {getMetricManager} from '../Metrics';
import windowsChromiumIceWarmup from './windowsChromiumIceWarmupUtils';
import {APIRequest} from './utils/request';

jest.mock('../mobius-socket', () => ({
  getMobiusSocketInstance: jest.fn().mockReturnValue({
    sendWssRequest: jest.fn(),
    connect: jest.fn(),
    isConnected: jest.fn().mockReturnValue(false),
    on: jest.fn(),
    off: jest.fn(),
  }),
}));

global.crypto = {
  randomUUID: () => '12345678-1234-5678-1234-567812345678',
} as unknown as Crypto;

jest.spyOn(utils, 'uploadLogs').mockResolvedValue(undefined);

describe('CallingClient Tests', () => {
  // Common initializers

  const handleErrorSpy = jest.spyOn(utils, 'handleCallingClientErrors');
  const setLoggerSpy = jest.spyOn(Media, 'setLogger');
  const webex = getTestUtilsWebex();
  webex.internal.services['_hostCatalog'] = mockCatalogUS;
  webex.internal.services.getMobiusClusters = jest.fn().mockReturnValue(mockUSServiceHosts);
  const defaultServiceIndicator = ServiceIndicator.CALLING;
  const callManager = getCallManager(webex, defaultServiceIndicator);

  const infoSpy = jest.spyOn(log, 'info');
  const logSpy = jest.spyOn(log, 'log');
  const warnSpy = jest.spyOn(log, 'warn');

  const originalProcessNextTick = process.nextTick;
  function flushPromises() {
    return new Promise((resolve) => {
      originalProcessNextTick(resolve);
    });
  }

  beforeEach(() => {
    APIRequest.resetInstance();
    APIRequest.getInstance({webex});
  });

  describe('CallingClient pick Mobius cluster using Service Host Tests', () => {
    afterAll(() => {
      callManager.removeAllListeners();
      webex.internal.services['_serviceUrls']['mobius'] =
        'https://mobius.aintgen-a-1.int.infra.webex.com/api/v1';
      webex.internal.services['_hostCatalog'] = mockCatalogUS;
    });

    it('should use default mobius service host when Service URL is invalid', async () => {
      webex.internal.services._hostCatalog = mockCatalogUS;
      webex.internal.services._serviceUrls.mobius = 'invalid-url';

      const callingClient = await createClient(webex, {logger: {level: LOGGER.INFO}});
      expect(setLoggerSpy).toHaveBeenCalledTimes(1);
      expect(callingClient['mobiusClusters']).toStrictEqual(mockUSServiceHosts);
    });

    it('should set mobiusServiceHost correctly when URL is valid', async () => {
      webex.internal.services._hostCatalog = mockCatalogEU;
      webex.internal.services.getMobiusClusters = jest.fn().mockReturnValue(mockEUServiceHosts);
      webex.internal.services['_serviceUrls']['mobius'] =
        'https://mobius-eu-central-1.prod.infra.webex.com/api/v1';

      const callingClient = await createClient(webex, {logger: {level: LOGGER.INFO}});

      expect(callingClient['mobiusHost']).toBe(
        'https://mobius-eu-central-1.prod.infra.webex.com/api/v1'
      );
      expect(callingClient['mobiusClusters']).toStrictEqual(mockEUServiceHosts);
    });
  });

  describe('ServiceData tests', () => {
    let callingClient: ICallingClient | undefined;

    afterEach(() => {
      callManager.removeAllListeners();
      callingClient = undefined;
    });

    /**
     * No input sdk config to callingClient, it should default to service type
     * calling and empty domain value.
     */
    it('Verify valid calling serviceData with no input sdk config', async () => {
      expect(async () => {
        callingClient = await createClient(webex);
        expect(callingClient).toBeTruthy();
      }).not.toThrow(Error);
    });

    /**
     * Input sdk config to callingClient with serviceData carrying empty string for
     * both indicator and domain in it.
     *
     * It should default to service type calling and empty domain value.
     *
     */
    it('Verify invalid empty service indicator, empty domain', async () => {
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const serviceDataObj: any = {indicator: '', domain: ''};

      expect(async () => {
        callingClient = await createClient(webex, {serviceData: serviceDataObj});
        expect(callingClient).toBeTruthy();
      }).not.toThrow(Error);
    });

    /**
     * Input sdk config to callingClient with serviceData carrying invalid value for indicator
     * and valid domain type string for domain field in it.
     *
     * It should throw error and abort execution as indicator value is invalid.
     *
     * INDICATOR value MUST MATCH with one of the values in ServiceIndicator enum.
     */
    it('Verify invalid service indicator, valid domain', async () => {
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const serviceDataObj: any = {indicator: 'test', domain: 'test.example.com'};

      try {
        callingClient = await createClient(webex, {serviceData: serviceDataObj});
      } catch (e) {
        expect(e.message).toEqual(
          'Invalid service indicator, Allowed values are: calling, contactcenter and guestcalling'
        );
      }
      expect.assertions(1);
    });

    /**
     * Input sdk config to callingClient with serviceData carrying valid value for indicator
     * 'calling', but an invalid domain type string for domain field in it.
     *
     * It should throw error and abort execution as domain value is invalid.
     *
     * DOMAIN field for service type calling is allowed to be empty but if it carries a non-empty
     * string then it must be of valid domain type.
     */
    it('CALLING: verify invalid service domain', async () => {
      const serviceDataObj = {indicator: ServiceIndicator.CALLING, domain: 'test'};

      try {
        callingClient = await createClient(webex, {serviceData: serviceDataObj});
      } catch (e) {
        expect(e.message).toEqual('Invalid service domain.');
      }
      expect.assertions(1);
    });

    /**
     * Input sdk config to callingClient with serviceData carrying valid value for indicator
     * 'calling', and an empty string for domain field in it.
     *
     * Execution should proceed properly and createRegistration should be called with same serviceData.
     *
     * DOMAIN field for service type 'calling' is allowed to be empty.
     */
    it('CALLING: verify valid empty service domain', async () => {
      const serviceDataObj = {indicator: ServiceIndicator.CALLING, domain: ''};

      expect(async () => {
        callingClient = await createClient(webex, {serviceData: serviceDataObj});
        expect(callingClient).toBeTruthy();
      }).not.toThrow(Error);
    });

    it('ContactCenter: uses config domain and does not fetch RTMS domain from catalog', async () => {
      const serviceDataObj = {
        indicator: ServiceIndicator.CONTACT_CENTER,
        domain: 'test.example.com',
      };

      webex.internal.services.get = jest.fn();
      callingClient = await createClient(webex, {serviceData: serviceDataObj});
      expect(callingClient).toBeTruthy();
      expect(webex.internal.services.get).not.toHaveBeenCalled();
    });

    /**
     * Input sdk config to callingClient with serviceData carrying valid value for indicator
     * 'contactcenter' , and a valid domain type string for domain field in it.
     */
    it('ContactCenter: fetches RTMS domain from catalog when config domain is empty', async () => {
      const serviceDataObj = {indicator: ServiceIndicator.CONTACT_CENTER, domain: ''};

      webex.internal.services.get = jest
        .fn()
        .mockReturnValue('https://cc-rtms.example.com/calling/web/rtms');

      callingClient = await createClient(webex, {serviceData: serviceDataObj});
      expect(callingClient).toBeTruthy();
      expect(webex.internal.services.get).toHaveBeenCalledWith('wcc-calling-rtms-domain');
    });

    it('ContactCenter: init fails when config domain is empty and catalog fetch fails', async () => {
      const serviceDataObj = {indicator: ServiceIndicator.CONTACT_CENTER, domain: ''};
      const createLineSpy = jest.spyOn(CallingClient.prototype as any, 'createLine');

      webex.internal.services.get = jest.fn(() => {
        throw new Error('catalog unavailable');
      });

      await expect(createClient(webex, {serviceData: serviceDataObj})).rejects.toThrow(
        'Invalid service domain.'
      );
      expect(createLineSpy).not.toHaveBeenCalled();

      createLineSpy.mockRestore();
    });

    it('Get current log level', async () => {
      callingClient = await createClient(webex, {logger: {level: LOGGER.INFO}});
      expect(callingClient).toBeTruthy();
      expect(callingClient.getLoggingLevel).toBeTruthy();
      expect(callingClient.getLoggingLevel()).toEqual(LOGGER.INFO);
    });
  });

  describe('Mobius Server discovery tests', () => {
    let callingClient;
    const defaultMobiusServiceUrl = webex.internal.services._serviceUrls.mobius;
    const usMobiusServiceLink = 'https://mobius-us-east-1.prod.infra.webex.com/api/v1';
    const usRegionPayload = {
      statusCode: 200,
      body: {
        ...regionBody,
        clientRegion: 'US-EAST',
        countryCode: 'US',
        regionCode: 'US-EAST',
      },
    };
    const networkBlockedPayload = {statusCode: 500};

    afterEach(() => {
      jest.clearAllTimers();
      jest.clearAllMocks();
      webex.internal.services._serviceUrls.mobius = defaultMobiusServiceUrl;
      webex.internal.services.getMobiusClusters = jest.fn().mockReturnValue(mockUSServiceHosts);
      callingClient.removeAllListeners();
      callManager.removeAllListeners();
      callingClient = undefined;
      jest.useRealTimers();
    });

    it('verify successful mobius server url discovery', async () => {
      webex.request.mockResolvedValueOnce(regionPayload).mockResolvedValueOnce(discoveryPayload);

      callingClient = await createClient(webex, {logger: {level: LOGGER.INFO}});

      expect(webex.request).toBeCalledTimes(2);
      expect(callingClient.primaryMobiusUris).toEqual([primaryUrl]);
      expect(handleErrorSpy).not.toBeCalled();

      expect(webex.request).nthCalledWith(1, {
        method: 'GET',
        uri: `${DISCOVERY_URL}`,
        addAuthHeader: false,
        headers: {
          [SPARK_USER_AGENT]: null,
        },
      });

      expect(webex.request).nthCalledWith(2, {
        method: 'GET',
        ...getMockRequestTemplate(),
        uri: `${callingClient['mobiusHost']}${URL_ENDPOINT}?regionCode=${regionBody.clientRegion}&countryCode=${regionBody.countryCode}`,
      });
    });

    it('when region discovery succeeds but region based mobius url discovery fails with final error', async () => {
      const failurePayload = {
        statusCode: 401,
      };

      webex.request.mockResolvedValueOnce(regionPayload).mockRejectedValueOnce(failurePayload);

      callingClient = await createClient(webex, {logger: {level: LOGGER.INFO}});

      expect(handleErrorSpy).toBeCalledWith(failurePayload, expect.anything(), {
        file: CALLING_CLIENT_FILE,
        method: 'getMobiusServers',
      });
      expect(webex.request).toBeCalledTimes(2);

      expect(callingClient.primaryMobiusUris).toEqual([
        `${callingClient['mobiusHost']}${URL_ENDPOINT}`,
      ]);

      expect(webex.request).nthCalledWith(1, {
        method: 'GET',
        uri: `${DISCOVERY_URL}`,
        addAuthHeader: false,
        headers: {
          [SPARK_USER_AGENT]: null,
        },
      });

      expect(warnSpy).toBeCalledWith(
        `Couldn't resolve the region and country code. Defaulting to the catalog entries to discover mobius servers`,
        expect.objectContaining({
          file: CALLING_CLIENT_FILE,
          method: 'getMobiusServers',
        })
      );
    });

    it('Verify successful mobius server url discovery after initializing callingClient through a config', async () => {
      infoSpy.mockReset();
      webex.request.mockResolvedValueOnce(discoveryPayload);

      callingClient = await createClient(webex, {
        discovery: {
          region: 'AP-SOUTHEAST',
          country: 'IN',
        },
        logger: {
          level: LOGGER.INFO,
        },
      });

      expect(callingClient.primaryMobiusUris).toEqual([primaryUrl]);

      expect(infoSpy).toHaveBeenCalledWith(METHOD_START_MESSAGE, {
        file: 'CallingClient',
        method: 'getMobiusServers',
      });

      expect(webex.request).toBeCalledOnceWith({
        ...getMockRequestTemplate(),
        uri: `${callingClient['mobiusHost']}${URL_ENDPOINT}?regionCode=${regionBody.clientRegion}&countryCode=${regionBody.countryCode}`,
        method: 'GET',
      });

      expect(handleErrorSpy).not.toHaveBeenCalled();
    });

    it('US account connects using the U2C serviceLinks mobius URL and does not query catalog clusters', async () => {
      webex.internal.services._serviceUrls.mobius = usMobiusServiceLink;
      webex.internal.services.getMobiusClusters = jest.fn().mockReturnValue(mockUSServiceHosts);

      webex.request.mockResolvedValueOnce(usRegionPayload).mockResolvedValueOnce(discoveryPayload);

      callingClient = await createClient(webex, {logger: {level: LOGGER.INFO}});

      expect(webex.request).toBeCalledTimes(2);
      expect(callingClient['mobiusHost']).toBe(usMobiusServiceLink);
      expect(webex.request).nthCalledWith(2, {
        method: 'GET',
        ...getMockRequestTemplate(),
        uri: `${usMobiusServiceLink}${URL_ENDPOINT}?regionCode=US-EAST&countryCode=US`,
      });

      const requestedUris = webex.request.mock.calls.map(([{uri}]) => uri);
      expect(requestedUris.some((uri) => uri?.includes('mobius-eu-central-1'))).toBe(false);
      expect(requestedUris.some((uri) => uri?.includes('mobius-ca-central-1'))).toBe(false);
      expect(callingClient.primaryMobiusUris).toEqual([primaryUrl]);
    });

    it('SDK config for a different region still uses the U2C mobius link as host and connects to the config cluster', async () => {
      webex.internal.services._serviceUrls.mobius = usMobiusServiceLink;
      webex.internal.services.getMobiusClusters = jest.fn().mockReturnValue(mockUSServiceHosts);

      const euDiscoveryPayload = {
        statusCode: 200,
        body: {
          primary: {
            region: 'EU-CENTRAL',
            uris: ['https://mobius-fra.webex.com/api/v1'],
          },
          backup: {
            region: 'EU-WEST',
            uris: ['https://mobius-lon.webex.com/api/v1'],
          },
        },
      };

      webex.request.mockResolvedValueOnce(euDiscoveryPayload);

      callingClient = await createClient(webex, {
        discovery: {
          region: 'EU-CENTRAL',
          country: 'DE',
        },
        logger: {level: LOGGER.INFO},
      });

      expect(webex.request).toBeCalledOnceWith({
        method: 'GET',
        ...getMockRequestTemplate(),
        uri: `${usMobiusServiceLink}${URL_ENDPOINT}?regionCode=EU-CENTRAL&countryCode=DE`,
      });
      expect(callingClient['mobiusHost']).toBe(usMobiusServiceLink);
      expect(callingClient.primaryMobiusUris).toEqual([
        'https://mobius-fra.webex.com/api/v1/calling/web/',
      ]);
      expect(handleErrorSpy).not.toHaveBeenCalled();
    });

    it('when the U2C service link has no region, discovery uses SDK config region and country', async () => {
      const regionlessServiceLink = 'https://mobius.webex.com/api/v1';
      webex.internal.services._serviceUrls.mobius = regionlessServiceLink;
      webex.internal.services.getMobiusClusters = jest.fn().mockReturnValue(mockUSServiceHosts);

      const apDiscoveryPayload = {
        statusCode: 200,
        body: {
          primary: {
            region: 'AP-SOUTHEAST',
            uris: ['https://mobius-sin.webex.com/api/v1'],
          },
          backup: {
            region: 'AP-NORTHEAST',
            uris: ['https://mobius-nrt.webex.com/api/v1'],
          },
        },
      };

      webex.request.mockResolvedValueOnce(apDiscoveryPayload);

      callingClient = await createClient(webex, {
        discovery: {
          region: 'AP-SOUTHEAST',
          country: 'SG',
        },
        logger: {level: LOGGER.INFO},
      });

      const requestedUris = webex.request.mock.calls.map(([{uri}]) => uri);
      expect(requestedUris.some((uri) => uri?.includes(DISCOVERY_URL))).toBe(false);
      expect(webex.request).toBeCalledOnceWith({
        method: 'GET',
        ...getMockRequestTemplate(),
        uri: `${regionlessServiceLink}${URL_ENDPOINT}?regionCode=AP-SOUTHEAST&countryCode=SG`,
      });
      expect(callingClient['mobiusHost']).toBe(regionlessServiceLink);
      expect(callingClient.primaryMobiusUris).toEqual([
        'https://mobius-sin.webex.com/api/v1/calling/web/',
      ]);
    });

    it('when the primary U2C mobius link is blocked, discovery walks remaining catalog clusters', async () => {
      webex.internal.services._serviceUrls.mobius = usMobiusServiceLink;
      webex.internal.services.getMobiusClusters = jest.fn().mockReturnValue(mockUSServiceHosts);

      webex.request
        .mockResolvedValueOnce(usRegionPayload)
        .mockRejectedValueOnce(networkBlockedPayload)
        .mockRejectedValueOnce(networkBlockedPayload)
        .mockResolvedValueOnce(discoveryPayload);

      callingClient = await createClient(webex, {logger: {level: LOGGER.INFO}});

      expect(webex.request).toBeCalledTimes(4);
      expect(webex.request).nthCalledWith(2, {
        method: 'GET',
        ...getMockRequestTemplate(),
        uri: `${usMobiusServiceLink}${URL_ENDPOINT}?regionCode=US-EAST&countryCode=US`,
      });
      expect(webex.request).nthCalledWith(3, {
        method: 'GET',
        ...getMockRequestTemplate(),
        uri: `https://mobius-ca-central-1.prod.infra.webex.com/api/v1${URL_ENDPOINT}?regionCode=US-EAST&countryCode=US`,
      });
      expect(webex.request).nthCalledWith(4, {
        method: 'GET',
        ...getMockRequestTemplate(),
        uri: `https://mobius-eu-central-1.prod.infra.webex.com/api/v1${URL_ENDPOINT}?regionCode=US-EAST&countryCode=US`,
      });
      expect(callingClient['mobiusHost']).toBe(
        'https://mobius-eu-central-1.prod.infra.webex.com/api/v1'
      );
      expect(callingClient.primaryMobiusUris).toEqual([primaryUrl]);
    });

    const regionDiscoveryCases = [
      {
        name: 'uses the region and country pair when both are present',
        regionFields: {clientRegion: 'US-EAST', countryCode: 'US', regionCode: 'EU-CENTRAL'},
        expectedQuery: '?regionCode=US-EAST&countryCode=US',
      },
      {
        name: 'uses regionCode as the region when clientRegion is absent',
        regionFields: {clientRegion: undefined, countryCode: 'US', regionCode: 'EU-CENTRAL'},
        expectedQuery: '?regionCode=EU-CENTRAL&countryCode=US',
      },
      {
        name: 'defaults to the catalog when country is absent even though regionCode is present',
        regionFields: {clientRegion: undefined, countryCode: undefined, regionCode: 'EU-CENTRAL'},
        expectedQuery: undefined,
      },
      {
        name: 'defaults to the catalog when only country is absent',
        regionFields: {clientRegion: 'US-EAST', countryCode: undefined, regionCode: 'EU-CENTRAL'},
        expectedQuery: undefined,
      },
      {
        name: 'defaults to the catalog when none of the region fields are present',
        regionFields: {clientRegion: undefined, countryCode: undefined, regionCode: undefined},
        expectedQuery: undefined,
      },
    ];

    it.each(regionDiscoveryCases)(
      'region discovery $name',
      async ({regionFields, expectedQuery}) => {
        webex.request.mockResolvedValueOnce({
          statusCode: 200,
          body: {...regionBody, ...regionFields},
        });

        /* Only queue a discovery response when the region fields are good enough to query
         * for one; an unconsumed `once` response would leak into the next test.
         */
        if (expectedQuery) {
          webex.request.mockResolvedValueOnce(discoveryPayload);
        }

        callingClient = await createClient(webex, {logger: {level: LOGGER.INFO}});

        if (expectedQuery) {
          expect(webex.request).toBeCalledTimes(2);
          expect(webex.request).nthCalledWith(2, {
            method: 'GET',
            ...getMockRequestTemplate(),
            uri: `${callingClient['mobiusHost']}${URL_ENDPOINT}${expectedQuery}`,
          });
          expect(callingClient.primaryMobiusUris).toEqual([primaryUrl]);
          expect(handleErrorSpy).not.toBeCalled();
        } else {
          expect(webex.request).toBeCalledTimes(1);
          expect(callingClient.primaryMobiusUris).toEqual([
            `${callingClient['mobiusHost']}${URL_ENDPOINT}`,
          ]);
          expect(warnSpy).toBeCalledWith(
            `Couldn't resolve the region and country code. Defaulting to the catalog entries to discover mobius servers`,
            expect.objectContaining({
              file: CALLING_CLIENT_FILE,
              method: 'getMobiusServers',
            })
          );
        }
      }
    );

    it('resolves regionCode as the client region in logs and metrics when clientRegion is absent', async () => {
      const submitRegionInfoMetricSpy = jest.spyOn(
        getMetricManager(webex, defaultServiceIndicator),
        'submitRegionInfoMetric'
      );

      webex.request
        .mockResolvedValueOnce({
          statusCode: 200,
          body: {
            ...regionBody,
            clientRegion: undefined,
            countryCode: 'US',
            regionCode: 'EU-CENTRAL',
          },
        })
        .mockResolvedValueOnce(discoveryPayload);

      callingClient = await createClient(webex, {logger: {level: LOGGER.INFO}});

      expect(logSpy).toBeCalledWith(
        expect.stringContaining(
          'Successfully fetched Client region info: EU-CENTRAL, countryCode: US'
        ),
        {
          file: CALLING_CLIENT_FILE,
          method: 'getClientRegionInfo',
        }
      );
      expect(logSpy).toBeCalledWith(
        'Found Region: EU-CENTRAL and country: US, going to fetch Mobius server',
        {
          file: CALLING_CLIENT_FILE,
          method: 'getMobiusServers',
        }
      );

      /* The metric reports the raw response fields, so regionCode stays distinguishable
       * from a genuinely reported clientRegion.
       */
      expect(submitRegionInfoMetricSpy).toBeCalledWith(
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.anything(),
        undefined,
        'US',
        expect.anything(),
        'EU-CENTRAL'
      );

      submitRegionInfoMetricSpy.mockRestore();
    });
  });

  describe('Testing each cluster present withing host catalog', () => {
    const mobiusCluster = [
      'mobius-eu-central-1.prod.infra.webex.com',
      'mobius-us-east-1.int.infra.webex.com',
      'mobius-eu-central-1.int.infra.webex.com',
    ];

    const checkCluster = async (
      mockServiceHosts: ServiceHost[],
      mockCatalog: Record<string, ServiceHost[]>
    ) => {
      webex.internal.services._hostCatalog = mockCatalog;
      webex.internal.services.getMobiusClusters = jest.fn().mockReturnValue(mockServiceHosts);
      const callingClient = await createClient(webex, {logger: {level: LOGGER.INFO}});

      expect(callingClient['mobiusClusters']).toStrictEqual(mockServiceHosts);
    };

    it.each(mobiusCluster)('%s', async (clusterName) => {
      switch (clusterName) {
        case 'mobius-eu-central-1.prod.infra.webex.com':
          checkCluster(mockEUServiceHosts, mockCatalogEU);
          break;
        case 'mobius-us-east-1.int.infra.webex.com':
          checkCluster(mockIntServiceHosts, mockCatalogUSInt);
          break;
        case 'mobius-eu-central-1.int.infra.webex.com':
          checkCluster(mockEUIntServiceHosts, mockCatalogEUInt);
          break;
        default:
          break;
      }
    });
  });

  describe('Line creation tests', () => {
    let callingClient;
    let line;

    beforeEach(async () => {
      callingClient = await createClient(webex);
      line = Object.values(callingClient.lineDict)[0];
    });

    afterEach(() => {
      jest.clearAllTimers();
      jest.clearAllMocks();
      callingClient.removeAllListeners();
      callManager.removeAllListeners();
      callingClient = undefined;
      jest.useRealTimers();
    });

    it('verify line dict successfully created', () => {
      expect(callingClient.lineDict).toBeTruthy();
      expect(line).toBeTruthy();
      expect(Object.keys(callingClient.lineDict).length).toEqual(1);
    });

    it('verify getLines response', () => {
      expect(callingClient.getLines).toBeTruthy();
      expect(callingClient.getLines()).toEqual(callingClient.lineDict);
    });
  });

  describe('createLine transport URI selection', () => {
    let callingClient;
    let lineCtorSpy: jest.SpyInstance;

    const primaryHttp = ['https://primary.example.com/api/v1/calling/web/'];
    const backupHttp = ['https://backup.example.com/api/v1/calling/web/'];
    const primaryWss = ['wss://primary.example.com/api/v1/calling/web/'];
    const backupWss = ['wss://backup.example.com/api/v1/calling/web/'];

    beforeEach(async () => {
      // createClient builds a real Line; stub the constructor afterwards so the explicit
      // createLine() call below records the URIs passed to Line without registering for real.
      callingClient = await createClient(webex, {logger: {level: LOGGER.INFO}});
      callingClient.primaryMobiusUris = primaryHttp;
      callingClient.backupMobiusUris = backupHttp;
      lineCtorSpy = jest
        .spyOn(LineModule, 'default')
        .mockImplementation(() => ({lineId: 'mock-line-id'} as unknown as Line));
    });

    afterEach(() => {
      lineCtorSpy.mockRestore();
      jest.clearAllMocks();
      callingClient.removeAllListeners();
      callManager.removeAllListeners();
      callingClient = undefined;
    });

    const getLineUris = () => {
      const ctorArgs = lineCtorSpy.mock.calls[0];

      return {primary: ctorArgs[3], backup: ctorArgs[4]};
    };

    it('uses normalized WSS URIs for both groups when socket is enabled and WSS URIs are present', () => {
      jest.spyOn(callingClient['apiRequest'], 'isSocketEnabled').mockReturnValue(true);
      callingClient.primaryWssMobiusUris = primaryWss;
      callingClient.backupWssMobiusUris = backupWss;

      callingClient['createLine']();

      const {primary, backup} = getLineUris();
      expect(primary).toEqual(normalizeMobiusUris(primaryWss));
      expect(backup).toEqual(normalizeMobiusUris(backupWss));
    });

    it('falls back to HTTP URIs for a group with no WSS URL even when the socket is enabled', () => {
      jest.spyOn(callingClient['apiRequest'], 'isSocketEnabled').mockReturnValue(true);
      // Primary has no WSS URL (HTTP fallback expected) while backup does.
      callingClient.primaryWssMobiusUris = [];
      callingClient.backupWssMobiusUris = backupWss;

      callingClient['createLine']();

      const {primary, backup} = getLineUris();
      expect(primary).toEqual(primaryHttp);
      expect(backup).toEqual(normalizeMobiusUris(backupWss));
    });

    it('uses HTTP URIs for both groups when the socket is enabled but no WSS URLs are present', () => {
      jest.spyOn(callingClient['apiRequest'], 'isSocketEnabled').mockReturnValue(true);
      callingClient.primaryWssMobiusUris = [];
      callingClient.backupWssMobiusUris = [];

      callingClient['createLine']();

      const {primary, backup} = getLineUris();
      expect(primary).toEqual(primaryHttp);
      expect(backup).toEqual(backupHttp);
    });

    it('uses HTTP URIs for both groups when the socket is disabled', () => {
      jest.spyOn(callingClient['apiRequest'], 'isSocketEnabled').mockReturnValue(false);
      callingClient.primaryWssMobiusUris = primaryWss;
      callingClient.backupWssMobiusUris = backupWss;

      callingClient['createLine']();

      const {primary, backup} = getLineUris();
      expect(primary).toEqual(primaryHttp);
      expect(backup).toEqual(backupHttp);
    });
  });

  describe('connectToMobiusSocket', () => {
    let callingClient;
    let connectSpy: jest.SpyInstance;

    const primaryWss = [
      'wss://primary-1.example.com/api/v1/calling/web/',
      'wss://primary-2.example.com/api/v1/calling/web/',
    ];
    const backupWss = ['wss://backup.example.com/api/v1/calling/web/'];

    beforeEach(async () => {
      callingClient = await createClient(webex, {logger: {level: LOGGER.INFO}});
      connectSpy = jest.spyOn(callingClient['apiRequest'], 'connectToMobiusSocket');
      warnSpy.mockClear();
    });

    afterEach(() => {
      jest.clearAllMocks();
      callingClient.removeAllListeners();
      callManager.removeAllListeners();
      callingClient = undefined;
    });

    it('skips the socket connection and warns when no primary WSS URIs are available', async () => {
      callingClient.primaryWssMobiusUris = [];
      callingClient.backupWssMobiusUris = backupWss;

      await callingClient['connectToMobiusSocket']();

      expect(connectSpy).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        'No WSS URIs available from Mobius discovery for primary, skipping socket connection',
        {file: CALLING_CLIENT_FILE, method: 'connectToMobiusSocket'}
      );
    });

    it('connects using the first reachable primary WSS URI and stops on success', async () => {
      callingClient.primaryWssMobiusUris = primaryWss;
      connectSpy.mockResolvedValue(undefined);

      await callingClient['connectToMobiusSocket']();

      expect(connectSpy).toHaveBeenCalledTimes(1);
      expect(connectSpy).toHaveBeenCalledWith(primaryWss[0]);
    });

    it('tries each primary WSS URI and warns when all attempts fail', async () => {
      callingClient.primaryWssMobiusUris = primaryWss;
      connectSpy.mockRejectedValue(new Error('connect failed'));

      await callingClient['connectToMobiusSocket']();

      expect(connectSpy).toHaveBeenCalledTimes(primaryWss.length);
      expect(connectSpy).toHaveBeenNthCalledWith(1, primaryWss[0]);
      expect(connectSpy).toHaveBeenNthCalledWith(2, primaryWss[1]);
      expect(warnSpy).toHaveBeenCalledWith('All primary WSS URI connection attempts failed', {
        file: CALLING_CLIENT_FILE,
        method: 'connectToMobiusSocket',
      });
    });

    it('does not attempt backup WSS URIs when primary WSS URIs are absent', async () => {
      callingClient.primaryWssMobiusUris = [];
      callingClient.backupWssMobiusUris = backupWss;

      await callingClient['connectToMobiusSocket']();

      expect(connectSpy).not.toHaveBeenCalled();
    });
  });

  describe('Connectivity and Mercury event handlers', () => {
    let callingClient: ICallingClient;
    let line;
    let reg;
    let windowEventSpy: jest.SpyInstance;
    let deRegSpy;
    let restoreSpy;
    let restartRegisterSpy;
    let registerSpy;
    let metricSpy;

    beforeEach(async () => {
      jest.useFakeTimers();
      webex.request
        .mockResolvedValueOnce(regionPayload)
        .mockResolvedValueOnce(discoveryPayload)
        .mockResolvedValueOnce(registrationPayload);

      windowEventSpy = jest.spyOn(window, 'addEventListener');
      callingClient = await createClient(webex, {logger: {level: LOGGER.INFO}});
      line = Object.values(callingClient.lineDict)[0] as ILine;
      reg = line.registration;
      await line.register();

      deRegSpy = jest.spyOn(reg, 'deregister');
      restoreSpy = jest.spyOn(reg, 'restorePreviousRegistration');
      restartRegisterSpy = jest.spyOn(reg, 'restartRegistration');
      registerSpy = jest.spyOn(reg, 'attemptRegistrationWithServers');
      metricSpy = jest.spyOn(callingClient['metricManager'], 'submitConnectionMetrics');
    });

    afterEach(() => {
      jest.clearAllTimers();
      jest.clearAllMocks();
      callingClient.removeAllListeners();
      callingClient['callManager'].callCollection = {};
      callManager.removeAllListeners();
      callingClient = undefined;
      jest.useRealTimers();
    });

    it('window offline handler sets networkDown and clears keepalive when network is unreachable', async () => {
      const g = global;
      g.fetch = jest.fn().mockRejectedValueOnce(new Error('network fail'));

      const clearKeepaliveSpy = jest.spyOn(reg, 'clearKeepaliveTimer');

      const offlineCb = windowEventSpy.mock.calls[1][1];
      await offlineCb();

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Network connectivity probe failed'),
        {
          file: CALLING_CLIENT_FILE,
          method: 'pingExternal',
        }
      );
      expect(callingClient['isNetworkDown']).toBe(true);
      expect(clearKeepaliveSpy).toHaveBeenCalled();
    });

    it('window offline handler does not clear keepalive when network is reachable', async () => {
      const g = global;
      g.fetch = jest.fn().mockResolvedValueOnce({});

      const clearKeepaliveSpy = jest.spyOn(reg, 'clearKeepaliveTimer');

      const offlineCb = windowEventSpy.mock.calls[1][1];
      await offlineCb();

      expect(g.fetch).toHaveBeenCalledWith(
        'https://www.google.com/generate_204',
        expect.any(Object)
      );
      expect(callingClient['isNetworkDown']).toBe(false);
      expect(clearKeepaliveSpy).not.toHaveBeenCalled();
    });

    it('window online handler sets networkUpTimestamp and logs', async () => {
      const onlineCb = windowEventSpy.mock.calls[0][1];
      await onlineCb();

      expect(callingClient['networkUpTimestamp']).toEqual(expect.any(String));
      expect(infoSpy).toHaveBeenCalledWith(METHOD_START_MESSAGE, {
        file: CALLING_CLIENT_FILE,
        method: 'handleNetworkOnline',
      });
    });

    it('mercury offline submits metrics and sets timestamp', async () => {
      const mercuryOfflineCb = webex.internal.mercury.on.mock.calls[1][1];
      await mercuryOfflineCb();

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Mercury down, waiting for connection to be up'),
        {
          file: CALLING_CLIENT_FILE,
          method: 'handleMercuryOffline',
        }
      );
      expect(callingClient['mercuryDownTimestamp']).toEqual(expect.any(String));
      expect(metricSpy).toHaveBeenCalledWith(
        METRIC_EVENT.CONNECTION_ERROR,
        CONNECTION_ACTION.MERCURY_DOWN,
        METRIC_TYPE.BEHAVIORAL,
        expect.any(String),
        ''
      );
    });

    it('handles reconnection with no active calls after network flap, once mercury comes back up', async () => {
      const handleConnectionRestoreSpy = jest.spyOn(reg, 'handleConnectionRestoration');

      callingClient['isNetworkDown'] = true;
      callingClient['networkDownTimestamp'] = '2023-01-01T00:00:00.000Z';
      callingClient['networkUpTimestamp'] = '2023-01-01T00:01:00.000Z';

      const mercuryOnlineCb = webex.internal.mercury.on.mock.calls[2][1];
      await mercuryOnlineCb();

      // Run the interval once
      jest.advanceTimersByTime(NETWORK_FLAP_TIMEOUT + 100);

      await flushPromises();

      expect(handleConnectionRestoreSpy).toHaveBeenCalledWith(true);
      expect(logSpy).toHaveBeenCalledWith(
        'Network is up again, re-registering with Webex Calling if needed',
        {
          file: REGISTRATION_FILE,
          method: 'handleConnectionRestoration',
        }
      );
      expect(deRegSpy).toHaveBeenCalledWith();
      expect(restoreSpy).toHaveBeenCalledWith('handleConnectionRestoration');
      expect(restartRegisterSpy).toHaveBeenCalledWith('handleConnectionRestoration');
      expect(registerSpy).toHaveBeenCalledWith('handleConnectionRestoration', [
        reg.getActiveMobiusUrl(),
      ]);
      expect(registerSpy).toHaveBeenCalledWith('handleConnectionRestoration', [primaryUrl]);
      expect(metricSpy).toHaveBeenCalledWith(
        METRIC_EVENT.CONNECTION_ERROR,
        CONNECTION_ACTION.NETWORK_FLAP,
        METRIC_TYPE.BEHAVIORAL,
        '2023-01-01T00:00:00.000Z',
        '2023-01-01T00:01:00.000Z'
      );
    });

    it('no reconnection for idle registration with no active calls after network flap, once mercury comes back up', async () => {
      const handleConnectionRestoreSpy = jest.spyOn(reg, 'handleConnectionRestoration');

      callingClient['isNetworkDown'] = true;
      callingClient['networkDownTimestamp'] = '2023-01-01T00:00:00.000Z';
      callingClient['networkUpTimestamp'] = '2023-01-01T00:01:00.000Z';
      reg.setStatus(RegistrationStatus.IDLE);

      const mercuryOnlineCb = webex.internal.mercury.on.mock.calls[2][1];
      await mercuryOnlineCb();

      // Run the interval once
      jest.advanceTimersByTime(NETWORK_FLAP_TIMEOUT + 100);

      await flushPromises();

      expect(handleConnectionRestoreSpy).not.toHaveBeenCalledWith(true);
      expect(logSpy).not.toHaveBeenCalledWith(
        'Network is up again, re-registering with Webex Calling if needed',
        {
          file: REGISTRATION_FILE,
          method: 'handleConnectionRestoration',
        }
      );
      expect(deRegSpy).not.toHaveBeenCalledWith();
      expect(restoreSpy).not.toHaveBeenCalledWith('handleConnectionRestoration');
      expect(restartRegisterSpy).not.toHaveBeenCalledWith('handleConnectionRestoration');
      expect(registerSpy).not.toHaveBeenCalledWith('handleConnectionRestoration', [
        reg.getActiveMobiusUrl(),
      ]);
      expect(registerSpy).not.toHaveBeenCalledWith('handleConnectionRestoration', [primaryUrl]);
      expect(metricSpy).toHaveBeenCalledWith(
        METRIC_EVENT.CONNECTION_ERROR,
        CONNECTION_ACTION.NETWORK_FLAP,
        METRIC_TYPE.BEHAVIORAL,
        '2023-01-01T00:00:00.000Z',
        '2023-01-01T00:01:00.000Z'
      );
    });

    it('handle calls status check once mercury comes back up after a network flap', async () => {
      callingClient['isNetworkDown'] = true;
      const call = callingClient['callManager'].createCall();
      const callKeepaliveSpy = jest
        .spyOn(call, 'postStatus')
        .mockRejectedValueOnce(new Error('keepalive fail'));
      const deleteSpy = jest.spyOn(call, 'delete');
      expect(Object.keys(callingClient['callManager'].getActiveCalls()).length).toBe(1);

      const mercuryOnlineCb = webex.internal.mercury.on.mock.calls[2][1];
      await mercuryOnlineCb();

      expect(callKeepaliveSpy).toHaveBeenCalled();

      await flushPromises();

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Call Keepalive failed'), {
        file: CALLING_CLIENT_FILE,
        method: 'checkCallStatus',
      });
      expect(call['callStateMachine'].state.value).toBe('S_CALL_CLEARED');
      expect(deleteSpy).toHaveBeenCalled();

      expect(Object.keys(reg.callManager.getActiveCalls()).length).toBe(0);
      expect(metricSpy).toHaveBeenCalledWith(
        METRIC_EVENT.CONNECTION_ERROR,
        CONNECTION_ACTION.NETWORK_FLAP,
        METRIC_TYPE.BEHAVIORAL,
        expect.any(String),
        expect.any(String)
      );
    });

    it('handle calls status check once mercury comes back up with stable network', async () => {
      const call = callingClient['callManager'].createCall();
      const callKeepaliveSpy = jest
        .spyOn(call, 'postStatus')
        .mockRejectedValueOnce(new Error('keepalive fail'));
      const deleteSpy = jest.spyOn(call, 'delete');
      expect(Object.keys(callingClient['callManager'].getActiveCalls()).length).toBe(1);

      const mercuryOnlineCb = webex.internal.mercury.on.mock.calls[2][1];
      await mercuryOnlineCb();

      expect(callKeepaliveSpy).toHaveBeenCalled();

      await flushPromises();

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Call Keepalive failed'), {
        file: CALLING_CLIENT_FILE,
        method: 'checkCallStatus',
      });
      expect(call['callStateMachine'].state.value).toBe('S_CALL_CLEARED');
      expect(deleteSpy).toHaveBeenCalled();

      expect(Object.keys(reg.callManager.getActiveCalls()).length).toBe(0);
      expect(metricSpy).toHaveBeenCalledWith(
        METRIC_EVENT.CONNECTION_ERROR,
        CONNECTION_ACTION.MERCURY_UP,
        METRIC_TYPE.BEHAVIORAL,
        expect.any(String),
        expect.any(String)
      );
    });
  });

  // Calling related test cases
  describe('Calling tests', () => {
    const mutex = new Mutex();
    const userId = webex.internal.device.userId;
    const clientDeviceUri = webex.internal.device.url;
    const mobiusUris = filterMobiusUris(getMobiusDiscoveryResponse(), URL);
    const primaryMobiusUris = jest.fn(() => mobiusUris.primary);
    const backupMobiusUris = jest.fn(() => mobiusUris.backup);

    let callingClient;
    let line: Line;

    beforeAll(async () => {
      callingClient = await createClient(webex);
      line = new Line(
        userId,
        clientDeviceUri,
        mutex,
        primaryMobiusUris(),
        backupMobiusUris(),
        LOGGER.INFO
      );
      const calls = Object.values(callManager.getActiveCalls());
      calls.forEach((call) => {
        call.end();
      });
    });

    afterAll(() => {
      callingClient.removeAllListeners();
      callManager.removeAllListeners();
    });

    it('verify calling client object', () => {
      expect(callingClient.getSDKConnector().getWebex().internal.device.userId).toBe(
        '8a67806f-fc4d-446b-a131-31e71ea5b0e9'
      );
    });

    it('returns undefined when there is no connected call', () => {
      line.register();
      line.makeCall({address: '123456', type: CallType.URI});
      expect(callingClient.getConnectedCall()).toEqual(undefined);
    });

    it('returns the connected call', () => {
      line.register();
      const mockCall = line.makeCall({address: '1234', type: CallType.URI});
      const mockCall2 = line.makeCall({address: '5678', type: CallType.URI});
      // Connected call
      mockCall['connected'] = true;
      mockCall['earlyMedia'] = false;
      mockCall['callStateMachine'].state.value = 'S_CALL_ESTABLISHED';

      // Held call
      mockCall2['connected'] = true;
      mockCall2['held'] = true;
      mockCall2['earlyMedia'] = false;
      mockCall2['callStateMachine'].state.value = 'S_CALL_HOLD';

      const mockActiveCalls: Record<string, ICall> = {
        mockCorrelationId: mockCall as ICall,
        mockCorrelationId2: mockCall2 as ICall,
      };

      jest.spyOn(callManager, 'getActiveCalls').mockReturnValue(mockActiveCalls);
      expect(callingClient.getConnectedCall()).toEqual(mockCall);
    });
    it('returns all active calls', () => {
      callingClient.lineDict = {
        mockDeviceId: {lineId: 'mockLineId'} as ILine,
        mockDeviceId2: {lineId: 'mockLineId2'} as ILine,
      };

      const mockCall = line.makeCall({address: '1234', type: CallType.URI});
      const mockCall2 = line.makeCall({address: '5678', type: CallType.URI});
      const mockCall3 = line.makeCall({address: '9101', type: CallType.URI});

      mockCall.lineId = 'mockLineId';
      mockCall2.lineId = 'mockLineId2';
      mockCall3.lineId = 'mockLineId2';

      const mockActiveCalls: Record<string, ICall> = {
        mockCorrelationId: mockCall as ICall,
        mockCorrelationId2: mockCall2 as ICall,
        mockCorrelationId3: mockCall3 as ICall,
      };

      jest.spyOn(callManager, 'getActiveCalls').mockReturnValue(mockActiveCalls);
      expect(callingClient.getActiveCalls()).toEqual({
        mockLineId: [mockCall],
        mockLineId2: [mockCall2, mockCall3],
      });
    });
  });

  describe('Call Session Event test', () => {
    const mockOn = webex.internal.mercury.on;
    let callingClient: ICallingClient;

    beforeEach(async () => {
      callingClient = await createClient(webex, {logger: {level: LOGGER.INFO}});
    });

    afterEach(() => {
      callingClient.removeAllListeners();
      callManager.removeAllListeners();
    });

    it('verify the recent user session event ', (done) => {
      expect.assertions(2);
      callingClient.on(CALLING_CLIENT_EVENT_KEYS.USER_SESSION_INFO, (event: CallSessionEvent) => {
        expect(event.data).toEqual(MOCK_SESSION_EVENT.data);
        done();
      });

      expect(mockOn.mock.calls[0][0]).toEqual(MOBIUS_EVENT_KEYS.CALL_SESSION_EVENT_INCLUSIVE);
      const callSessionCallback = mockOn.mock.calls[0][1];

      callSessionCallback(MOCK_SESSION_EVENT);
    });

    it('drop the recent user session if there is no webex calling type', (done) => {
      expect.assertions(2);
      callingClient.on(CALLING_CLIENT_EVENT_KEYS.USER_SESSION_INFO, (event: CallSessionEvent) => {
        expect(event.data.userSessions.userSessions.length).toEqual(1);
        done();
      });

      expect(mockOn.mock.calls[0][0]).toEqual(MOBIUS_EVENT_KEYS.CALL_SESSION_EVENT_INCLUSIVE);
      const callSessionCallback = mockOn.mock.calls[0][1];

      callSessionCallback(MOCK_MULTIPLE_SESSIONS_EVENT);
    });

    it('rejects malformed userSessions payload', async () => {
      const userSessionInfoSpy = jest.fn();
      callingClient.on(CALLING_CLIENT_EVENT_KEYS.USER_SESSION_INFO, userSessionInfoSpy);

      const callSessionCallback = mockOn.mock.calls[0][1];

      await callSessionCallback({
        id: 'id',
        data: {userSessions: {userSessions: 'not-an-array', statusCode: 0}},
        timestamp: 12345,
        trackingId: 'tracking-id',
      });
      expect(userSessionInfoSpy).not.toHaveBeenCalled();
    });

    it('removes all non-WEBEX_CALLING sessions', (done) => {
      expect.assertions(1);
      callingClient.on(CALLING_CLIENT_EVENT_KEYS.USER_SESSION_INFO, (event: CallSessionEvent) => {
        const sessions = event.data.userSessions.userSessions;
        expect(sessions.every((s) => s.sessionType === SessionType.WEBEX_CALLING)).toBe(true);
        done();
      });

      const callSessionCallback = mockOn.mock.calls[0][1];
      callSessionCallback({
        id: 'id',
        data: {
          userSessions: {
            userSessions: [
              {sessionType: SessionType.SPARK},
              {sessionType: SessionType.WEBEX_CALLING},
              {sessionType: SessionType.SPARK},
              {sessionType: SessionType.WEBEX_CALLING},
            ],
            statusCode: 0,
          },
          eventType: MOBIUS_EVENT_KEYS.CALL_SESSION_EVENT_INCLUSIVE,
        },
        timestamp: 12345,
        trackingId: 'tracking-id',
      });
    });

    it('emits for single WEBEX_CALLING session', (done) => {
      expect.assertions(2);
      callingClient.on(CALLING_CLIENT_EVENT_KEYS.USER_SESSION_INFO, (event: CallSessionEvent) => {
        expect(event.data.userSessions.userSessions.length).toEqual(1);
        expect(event.data.userSessions.userSessions[0].sessionType).toEqual(
          SessionType.WEBEX_CALLING
        );
        done();
      });

      const callSessionCallback = mockOn.mock.calls[0][1];
      callSessionCallback({
        id: 'id',
        data: {
          userSessions: {
            userSessions: [{sessionType: SessionType.WEBEX_CALLING}],
            statusCode: 0,
          },
          eventType: MOBIUS_EVENT_KEYS.CALL_SESSION_EVENT_INCLUSIVE,
        },
        timestamp: 12345,
        trackingId: 'tracking-id',
      });
    });

    it('does not mutate the original Mercury event when filtering non-WEBEX_CALLING sessions', async () => {
      const mixedEvent = {
        id: 'id',
        data: {
          userSessions: {
            userSessions: [
              {sessionType: SessionType.SPARK},
              {sessionType: SessionType.WEBEX_CALLING},
            ],
            statusCode: 0,
          },
          eventType: MOBIUS_EVENT_KEYS.CALL_SESSION_EVENT_INCLUSIVE,
        },
        timestamp: 12345,
        trackingId: 'tracking-id',
      };

      const originalLength = mixedEvent.data.userSessions.userSessions.length;
      const callSessionCallback = mockOn.mock.calls[0][1];

      await callSessionCallback(mixedEvent);

      expect(mixedEvent.data.userSessions.userSessions).toHaveLength(originalLength);
    });
  });

  describe('Mobius async_event routing', () => {
    let callingClient: ICallingClient;
    let asyncEventCallback;
    let mobiusSocketMock;

    beforeEach(async () => {
      webex.internal.device.features.developer.get = jest.fn().mockReturnValue({value: true});
      APIRequest.resetInstance();
      APIRequest.getInstance({webex});

      mobiusSocketMock = (
        jest.requireMock('../mobius-socket') as {
          getMobiusSocketInstance: (w: unknown) => unknown;
        }
      ).getMobiusSocketInstance(webex) as {
        on: jest.Mock;
        off: jest.Mock;
      };
      (mobiusSocketMock.on as jest.Mock).mockClear();
      (mobiusSocketMock.off as jest.Mock).mockClear();

      callingClient = await createClient(webex, {
        logger: {level: LOGGER.INFO},
      });

      const asyncEventOnCall = (mobiusSocketMock.on as jest.Mock).mock.calls.find(
        (call) => call[0] === 'event:async_event'
      );
      asyncEventCallback = asyncEventOnCall[1];
    });

    afterEach(() => {
      callingClient.removeAllListeners();
      callManager.removeAllListeners();
      webex.internal.device.features.developer.get = jest.fn().mockReturnValue({value: false});
    });

    it('routes mobius.* async events to callManager', async () => {
      const callEventSpy = jest
        .spyOn(callingClient['callManager'], 'dequeueWsEvents')
        .mockImplementation(() => undefined);

      await asyncEventCallback({
        type: 'async_event',
        data: {
          eventType: 'mobius.call',
          callId: 'fcf86aa5-5539-4c9f-8b72-667786ae9b6c',
          callUrl: 'https://mobius-a.wbx2.com/api/v1/calling/web/devices/d1/calls/c1',
          deviceId: 'd1',
          correlationId: 'corr-1',
        },
      });

      expect(callEventSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'async_event',
          data: expect.objectContaining({
            eventType: 'mobius.call',
          }),
        })
      );
    });
  });

  describe('Mobius socket connection events', () => {
    let callingClient: ICallingClient;
    let mobiusSocketMock;

    const getSocketHandlerFor = (eventName: string) => {
      const onCall = (mobiusSocketMock.on as jest.Mock).mock.calls.find(
        (call) => call[0] === eventName
      );

      return onCall[1];
    };

    beforeEach(async () => {
      webex.internal.device.features.developer.get = jest.fn().mockReturnValue({value: true});
      APIRequest.resetInstance();
      APIRequest.getInstance({webex});

      mobiusSocketMock = (
        jest.requireMock('../mobius-socket') as {
          getMobiusSocketInstance: (w: unknown) => unknown;
        }
      ).getMobiusSocketInstance(webex) as {
        on: jest.Mock;
        off: jest.Mock;
        isConnected: jest.Mock;
      };
      (mobiusSocketMock.on as jest.Mock).mockClear();
      (mobiusSocketMock.off as jest.Mock).mockClear();
      (mobiusSocketMock.isConnected as jest.Mock).mockReturnValue(false);

      callingClient = await createClient(webex, {
        logger: {level: LOGGER.INFO},
      });
    });

    afterEach(() => {
      callingClient.removeAllListeners();
      callManager.removeAllListeners();
      webex.internal.device.features.developer.get = jest.fn().mockReturnValue({value: false});
    });

    it('emits MOBIUS_SOCKET_CONNECTED when the socket comes online', () => {
      const listener = jest.fn();
      callingClient.on(CALLING_CLIENT_EVENT_KEYS.MOBIUS_SOCKET_CONNECTED, listener);

      getSocketHandlerFor('online')();

      expect(listener).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['offline.permanent', MOBIUS_SOCKET_DISCONNECT_REASON.PERMANENT],
      ['offline.transient', MOBIUS_SOCKET_DISCONNECT_REASON.TRANSIENT],
      ['offline.replaced', MOBIUS_SOCKET_DISCONNECT_REASON.REPLACED],
    ])(
      'emits MOBIUS_SOCKET_DISCONNECTED with the matching reason when %s fires',
      (eventName, reason) => {
        const listener = jest.fn();
        callingClient.on(CALLING_CLIENT_EVENT_KEYS.MOBIUS_SOCKET_DISCONNECTED, listener);

        getSocketHandlerFor(eventName as string)();

        expect(listener).toHaveBeenCalledTimes(1);
        expect(listener).toHaveBeenCalledWith({reason});
      }
    );

    it.each([true, false])(
      'isMobiusSocketConnected() reflects the underlying socket state (%s) when WSS is enabled',
      (connected) => {
        (mobiusSocketMock.isConnected as jest.Mock).mockReturnValue(connected);

        expect(callingClient.isMobiusSocketConnected()).toBe(connected);
      }
    );
  });

  describe('getDevices', () => {
    let callingClient: ICallingClient;
    const primaryMobius = 'https://mobius.primary/api/v1/calling/web/';
    const backupMobius = 'https://mobius.backup/api/v1/calling/web/';

    beforeEach(async () => {
      callingClient = await createClient(webex, {logger: {level: LOGGER.INFO}});
      callingClient.primaryMobiusUris = [primaryMobius];
      callingClient.backupMobiusUris = [backupMobius];
      (webex.request as jest.Mock).mockClear();
    });

    afterEach(() => {
      callingClient.removeAllListeners();
    });

    it('fetches devices for the provided userId', async () => {
      const devices = [
        {
          deviceId: 'device-1',
          uri: 'https://mobius.test/api/v1/calling/web/devices/device-1',
          status: 'ACTIVE',
          lastSeen: '2024-01-01T00:00:00Z',
          addresses: [],
          clientDeviceUri: 'client-device-uri',
        },
      ];

      const responsePayload = <WebexRequestPayload>(<unknown>{
        statusCode: 200,
        body: {userId: 'user-123', devices},
      });

      (webex.request as jest.Mock).mockResolvedValue(responsePayload);

      const response = await callingClient.getDevices('user-123');

      expect(webex.request).toHaveBeenCalledWith({
        uri: 'https://mobius.primary/api/v1/calling/web/devices?userid=user-123',
        method: HTTP_METHODS.GET,
        service: ALLOWED_SERVICES.MOBIUS,
        headers: {
          [CISCO_DEVICE_URL]: webex.internal.device.url,
          [SPARK_USER_AGENT]: CALLING_USER_AGENT,
        },
      });

      expect(response).toEqual(devices);
    });

    it('falls back to backup Mobius when primary fails', async () => {
      const devices = [
        {
          deviceId: 'device-2',
          uri: 'https://mobius.backup/api/v1/calling/web/devices/device-2',
          status: 'ACTIVE',
          lastSeen: '2024-01-01T00:00:00Z',
          addresses: [],
          clientDeviceUri: 'client-device-uri',
        },
      ];

      const failurePayload = {
        statusCode: 404,
      };

      const responsePayload = <WebexRequestPayload>(<unknown>{
        statusCode: 200,
        body: {userId: 'user-123', devices},
      });

      (webex.request as jest.Mock)
        .mockRejectedValueOnce(failurePayload)
        .mockResolvedValueOnce(responsePayload);

      const response = await callingClient.getDevices('user-123');

      const requestCalls = (webex.request as jest.Mock).mock.calls;
      expect(requestCalls[0][0]).toEqual({
        uri: 'https://mobius.primary/api/v1/calling/web/devices?userid=user-123',
        method: HTTP_METHODS.GET,
        service: ALLOWED_SERVICES.MOBIUS,
        headers: {
          [CISCO_DEVICE_URL]: webex.internal.device.url,
          [SPARK_USER_AGENT]: CALLING_USER_AGENT,
        },
      });

      expect(requestCalls[1][0]).toEqual({
        uri: 'https://mobius.backup/api/v1/calling/web/devices?userid=user-123',
        method: HTTP_METHODS.GET,
        service: ALLOWED_SERVICES.MOBIUS,
        headers: {
          [CISCO_DEVICE_URL]: webex.internal.device.url,
          [SPARK_USER_AGENT]: CALLING_USER_AGENT,
        },
      });

      expect(response).toEqual(devices);
    });
  });

  describe('windowsChromiumIceWarmup', () => {
    let origRTCPeerConnection: any;

    beforeAll(() => {
      origRTCPeerConnection = global.RTCPeerConnection;
      // Minimal mock for RTCPeerConnection
      global.RTCPeerConnection = class {
        static instances: any[] = [];
        iceGatheringState = 'complete';
        localDescription = null;
        remoteDescription = null;
        onicecandidate: ((e: any) => void) | null = null;
        constructor() {
          (this.constructor as any).instances.push(this);
        }

        createDataChannel() {
          return {};
        }

        addTransceiver() {
          return {};
        }

        createOffer() {
          return Promise.resolve({sdp: 'offer', type: 'offer'});
        }

        setLocalDescription(desc: any) {
          this.localDescription = desc;

          return Promise.resolve();
        }

        setRemoteDescription(desc: any) {
          this.remoteDescription = desc;

          return Promise.resolve();
        }

        createAnswer() {
          return Promise.resolve({sdp: 'answer', type: 'answer'});
        }

        addIceCandidate() {
          return Promise.resolve();
        }

        close() {}
        addEventListener() {}
        removeEventListener() {}
      };
    });

    afterAll(() => {
      global.RTCPeerConnection = origRTCPeerConnection;
    });

    it('should complete without throwing', async () => {
      await expect(windowsChromiumIceWarmup({})).resolves.not.toThrow();
    });
  });
});
