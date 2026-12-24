/*!
 * Copyright (c) 2015-2020 Cisco Systems, Inc. See LICENSE file.
 */
import sinon from 'sinon';
import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import {DeviceUrlInterceptor} from '@webex/internal-plugin-device';
import {AuthInterceptor, Services, ServicesV2} from '@webex/webex-core';

describe('plugin-device', () => {
  describe('DeviceUrlInterceptor', () => {
    let fixture;
    let interceptor;
    let waitForService;
    let getServiceFromUrl;
    let options;

    beforeEach(() => {
      interceptor = new DeviceUrlInterceptor();

      fixture = {
        api: 'example-api',
        resource: '/example/resource/',
        service: 'example',
        serviceUrl: 'https://www.example-service.com/',
        uri: 'https://www.example-uri.com/',
      };

      interceptor.webex = {
        internal: {
          device: {
            url: fixture.uri,
          },
          services: {
            waitForService: sinon.stub().resolves(fixture.serviceUrl),
            getServiceFromUrl: sinon.stub().returns({name: fixture.service}),
          },
        },
      };

      waitForService = interceptor.webex.internal.services.waitForService;
      getServiceFromUrl = interceptor.webex.internal.services.getServiceFromUrl;

      options = {};
    });

    describe('#onRequest()', () => {
      it.each([
        ['v2', ServicesV2],
        ['v1', Services],
      ])(
        'passes through a cached-device request after a postauth catalog 403 in services %s',
        async (_version, ServicesImplementation) => {
          const clock = sinon.useFakeTimers();

          try {
            const webex = new MockWebex({children: {services: ServicesImplementation}});
            const {device, metrics, services} = webex.internal;
            const authInterceptor = new AuthInterceptor({webex});
            const catalogError = Object.assign(new Error('U2C catalog denied access'), {
              statusCode: 403,
            });
            const request = {uri: fixture.uri};

            device.url = 'https://wdm.example.com/devices/cached-device';
            metrics.submitClientMetrics = sinon.stub();
            webex.config.services = {servicesNotNeedValidation: []};
            webex.request.callsFake((requestOptions) =>
              authInterceptor.onResponseError(requestOptions, catalogError)
            );
            interceptor.webex = webex;

            await services.updateCatalog('preauth', {
              serviceLinks: {},
              hostCatalog: {},
              services: [],
            });
            await assert.isRejected(services.updateServices(), catalogError.message);
            assert.calledOnceWithMatch(webex.request, {service: 'u2c', resource: '/catalog'});

            const postauthResult = services
              .waitForPostauthService('wcc-api-gateway')
              .catch((error) => error);
            const [result, postauthError] = await Promise.all([
              interceptor.onRequest(request),
              postauthResult,
              clock.tickAsync(5000),
            ]);

            assert.strictEqual(result, request);
            assert.isUndefined(result.headers);
            assert.include(postauthError, {reason: 'access_denied', statusCode: 403});
          } finally {
            clock.restore();
          }
        }
      );

      describe('when `cisco-device-url` header is are already set', () => {
        it('should return the options unchanged', () => {
          interceptor.webex.internal.device.url = undefined;
          options = {
            headers: {
              'cisco-device-url': fixture.url,
            },
            ...options,
          };

          return interceptor
            .onRequest({...options})
            .then((results) => assert.deepEqual(results, options));
        });

        describe('when `cisco-device-url` header exists but is not set', () => {
          it('should return the options unchanged', () => {
            interceptor.webex.internal.device.url = undefined;
            options = {
              headers: {
                'cisco-device-url': undefined,
              },
              ...options,
            };

            return interceptor
              .onRequest({...options})
              .then((results) => assert.deepEqual(results, options));
          });
        });

        describe('when service does not exist', () => {
          it('should return the options', () => {
            interceptor.webex.internal.device.url = 'http://device-url.com/';
            interceptor.webex.internal.services.waitForService = sinon
              .stub()
              .resolves('http://example-url.com/');
            interceptor.webex.internal.services.getServiceFromUrl = sinon.stub().returns();

            return interceptor
              .onRequest({...options})
              .then((results) => assert.deepEqual(results, options));
          });
        });
      });

      describe('adds cisco-device-url to the request header for service catalog services', () => {
        it('when only the service property is provided', () => {
          options.service = fixture.service;

          interceptor.onRequest(options).then((results) => {
            assert.calledWith(waitForService, {
              service: options.service,
              url: undefined,
            });
            assert.calledWith(getServiceFromUrl, fixture.serviceUrl);
            assert.isDefined(options.headers['cisco-device-url']);
            assert.equal(results.headers['cisco-device-url'], fixture.uri);
          });
        });

        it('when only the uri property is provided', () => {
          options = {
            uri: fixture.uri,
            ...options,
          };

          interceptor.onRequest(options).then((results) => {
            assert.calledWith(waitForService, {
              service: undefined,
              url: options.uri,
            });
            assert.calledWith(getServiceFromUrl, fixture.serviceUrl);
            assert.isDefined(results.headers['cisco-device-url']);
            assert.equal(results.headers['cisco-device-url'], fixture.uri);
          });
        });

        it('when both the service and uri properties are provided', () => {
          options = {
            services: fixture.service,
            uri: fixture.uri,
            ...options,
          };

          interceptor.onRequest(options).then((results) => {
            assert.calledWith(waitForService, {
              service: options.service,
              url: options.uri,
            });
            assert.calledWith(getServiceFromUrl, fixture.serviceUrl);
            assert.isDefined(results.headers['cisco-device-url']);
            assert.equal(results.headers['cisco-device-url'], fixture.uri);
          });
        });

        describe('does not add cisco-device-url due to invalid service name', () => {
          it('service is `idbroker` and returns the original object', () => {
            getServiceFromUrl.returns({name: 'idbroker'});

            options = {
              services: fixture.service,
              uri: fixture.uri,
              ...options,
            };

            interceptor.onRequest(options).then((results) => {
              assert.calledWith(waitForService, {
                service: options.service,
                url: options.uri,
              });
              assert.calledWith(getServiceFromUrl, fixture.serviceUrl);
              assert.isUndefined(results.headers);
            });
          });

          it('service is `oauth` returns the original object', () => {
            getServiceFromUrl.returns({name: 'saml'});

            options = {
              services: fixture.service,
              uri: fixture.uri,
              ...options,
            };

            interceptor.onRequest(options).then((results) => {
              assert.calledWith(waitForService, {
                service: options.service,
                url: options.uri,
              });
              assert.calledWith(getServiceFromUrl, fixture.serviceUrl);
              assert.isUndefined(results.headers);
            });
          });

          it('service is `saml` returns the original object', () => {
            getServiceFromUrl.returns({name: 'saml'});

            options = {
              services: fixture.service,
              uri: fixture.uri,
              ...options,
            };

            interceptor.onRequest(options).then((results) => {
              assert.calledWith(waitForService, {
                service: options.service,
                url: options.uri,
              });
              assert.calledWith(getServiceFromUrl, fixture.serviceUrl);
              assert.isUndefined(results.headers);
            });
          });
        });

        describe('waitForService returns a rejection', () => {
          beforeEach(() => {
            waitForService.rejects();
          });

          it('returns an error', () => {
            const promise = interceptor.onRequest(options);

            assert.isRejected(promise);
          });
        });
      });
    });
  });
});
