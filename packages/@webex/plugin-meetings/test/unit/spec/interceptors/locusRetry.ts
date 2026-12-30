/*!
 * Copyright (c) 2015-2020 Cisco Systems, Inc. See LICENSE file.
 */

/* eslint-disable camelcase */
import 'jsdom-global/register';
import {assert} from '@webex/test-helper-chai';
import { expect } from "@webex/test-helper-chai";
import MockWebex from '@webex/test-helper-mock-webex';
import {LocusRetryStatusInterceptor} from "@webex/plugin-meetings/src/interceptors";
import {WebexHttpError} from '@webex/webex-core';
import Meetings from '@webex/plugin-meetings';
import sinon from 'sinon';
import {defaults as requestDefaults, HttpStatusInterceptor} from '@webex/http-core';

describe('plugin-meetings', () => {
    describe('Interceptors', () => {
      describe('LocusRetryStatusInterceptor', () => {
        let interceptor, webex;
        beforeEach(() => {
            webex = new MockWebex({
                children: {
                    meeting: Meetings,
                  },
            });
            interceptor = Reflect.apply(LocusRetryStatusInterceptor.create, {
                sessionId: 'mock-webex_uuid',
              }, []);
          });
        describe('#onResponseError', () => {
            const options = {
                method: 'POST',
                headers: {
                    trackingid: 'test',
                    'retry-after': 1000,
                },
                uri: `https://locus-test.webex.com/locus/api/v1/loci/call`,
                body: 'foo'
                };

            const hashTreeOptions = {
              method: 'GET',
              headers: {
                trackingid: 'test',
                'retry-after': 1000,
              },
              uri: `https://locus-test.webex.com/locus/api/v1/loci/12345/session/abc/datasets/main/hashtree`,
              body: undefined,
            };

            const syncOptions = {
              method: 'POST',
              headers: {
                trackingid: 'test',
                'retry-after': 1000,
              },
              uri: `https://locus-test.webex.com/locus/api/v1/loci/12345/session/abc/datasets/main/sync`,
              body: 'foo',
            };

            const reason1 = new WebexHttpError.MethodNotAllowed({
                statusCode: 403,
                options: {
                    headers: {
                        trackingid: 'test',
                        'retry-after': 1000,
                    },
                    uri: `https://locus-test.webex.com/locus/api/v1/loci/call`,
                    },
                body: {
                    error: 'POST not allwed',
                },
                });
            const reason2 = new WebexHttpError.MethodNotAllowed({
                statusCode: 503,
                options: {
                    headers: {
                        trackingid: 'test',
                        'retry-after': 1000,
                    },
                    uri: `https://locus-test.webex.com/locus/api/v1/loci/call`,
                    },
                body: {
                    error: 'Service Unavailable',
                    },
                });

            it('rejects when not locus service unavailable error', () => {
                return assert.isRejected(interceptor.onResponseError(options, reason1));
            });

            it('calls handleRetryRequestLocusServiceError with correct retry time when locus service unavailable error', () => {
              interceptor.webex.request = sinon.stub().returns(Promise.resolve());
              const handleRetryStub = sinon.stub(
                interceptor,
                'handleRetryRequestLocusServiceError'
              );
              handleRetryStub.returns(Promise.resolve());

              return interceptor.onResponseError(options, reason2).then(() => {
                assert.calledOnceWithExactly(handleRetryStub, options, 2000);
              });
            });

            [
              {header: '5', delay: 5000},
              {header: 3, delay: 3000},
              {header: '1.5', delay: 1500},
              {header: '7200', delay: 7200000},
              {header: undefined, delay: 2000},
              {header: '', delay: 2000},
              {header: '0', delay: 2000},
              {header: '-5', delay: 2000},
              {header: 'invalid', delay: 2000},
              {header: 'Infinity', delay: 2000},
              {header: 'Thu, 26 Nov 2026 23:40:00 GMT', delay: 2000},
            ].forEach(({header, delay}) => {
              [429, 503].forEach((statusCode) => {
                it(`retries HTTP ${statusCode} after ${delay}ms for response Retry-After ${String(header)}`, async () => {
                  const clock = sinon.useFakeTimers();
                  const response = {body: 'retry succeeded'};
                  const requestStub = sinon.stub().resolves(response);
                  interceptor.webex.request = requestStub;
                  const reason = {
                    statusCode,
                    headers: {'retry-after': header},
                  };

                  try {
                    const promise = interceptor.onResponseError(options, reason);
                    clock.tick(delay - 1);
                    assert.notCalled(requestStub);
                    clock.tick(1);
                    assert.calledOnceWithExactly(requestStub, {
                      method: options.method,
                      uri: options.uri,
                      body: options.body,
                      hasRetriedLocusRequest: true,
                    });
                    assert.strictEqual(await promise, response);
                  } finally {
                    clock.restore();
                  }
                });
              });
            });

            [429, 503].forEach((statusCode) => {
              it(`passes ${statusCode} to the LLM channel for a Data Channel recovery registration`, async () => {
                const recoveryOptions = {
                  ...options,
                  uri: 'https://proxy.example.com/rewritten/locus/meeting/registrations',
                  isLlmReassignment: true,
                  signal: new AbortController().signal,
                };
                const reason = new WebexHttpError({statusCode, options: recoveryOptions, body: {}});
                const retry = sinon.stub(interceptor, 'handleRetryRequestLocusServiceError');

                await assert.isRejected(interceptor.onResponseError(recoveryOptions, reason), reason);
                assert.notCalled(retry);
              });
            });

            it('still retries a Locus request carrying a signal without the reassignment flag', async () => {
              const signaledOptions = {...options, signal: new AbortController().signal};
              const retry = sinon.stub(interceptor, 'handleRetryRequestLocusServiceError').resolves();

              const reason = {statusCode: 503, headers: {'retry-after': '1'}};

              await interceptor.onResponseError(signaledOptions, reason);

              assert.calledOnceWithExactly(retry, signaledOptions, 1000);
            });

            [429, 500, 502, 503, 504].forEach((statusCode) => {
              it(`does not retry /hashtree requests on ${statusCode}`, () => {
                const reason = new WebexHttpError.MethodNotAllowed({
                  statusCode,
                  options: {
                    headers: {trackingid: 'test', 'retry-after': 1000},
                    uri: hashTreeOptions.uri,
                  },
                  body: {error: `Fake ${statusCode}`},
                });

                const handleRetryStub = sinon.stub(
                  interceptor,
                  'handleRetryRequestLocusServiceError'
                );
                handleRetryStub.returns(Promise.resolve());

                return interceptor.onResponseError(hashTreeOptions, reason).then(
                  () => assert.fail('Expected promise to be rejected'),
                  (err) => {
                    expect(err).to.equal(reason);
                    expect(handleRetryStub.called).to.be.false;
                    handleRetryStub.restore();
                  }
                );
              });

              it(`does not retry /sync requests on ${statusCode}`, () => {
                const reason = new WebexHttpError.MethodNotAllowed({
                  statusCode,
                  options: {
                    headers: {trackingid: 'test', 'retry-after': 1000},
                    uri: syncOptions.uri,
                  },
                  body: {error: `Fake ${statusCode}`},
                });

                const handleRetryStub = sinon.stub(
                  interceptor,
                  'handleRetryRequestLocusServiceError'
                );
                handleRetryStub.returns(Promise.resolve());

                return interceptor.onResponseError(syncOptions, reason).then(
                  () => assert.fail('Expected promise to be rejected'),
                  (err) => {
                    expect(err).to.equal(reason);
                    expect(handleRetryStub.called).to.be.false;
                    handleRetryStub.restore();
                  }
                );
              });
            });

            it('still retries other locus requests on 429', () => {
              const reason429 = new WebexHttpError.MethodNotAllowed({
                statusCode: 429,
                options: {
                  headers: {trackingid: 'test', 'retry-after': 1000},
                  uri: options.uri,
                },
                body: {error: 'Too Many Requests'},
              });

              interceptor.webex.request = sinon.stub().returns(Promise.resolve());
              const handleRetryStub = sinon.stub(
                interceptor,
                'handleRetryRequestLocusServiceError'
              );
              handleRetryStub.returns(Promise.resolve());

              return interceptor.onResponseError(options, reason429).then(() => {
                expect(handleRetryStub.calledOnce).to.be.true;
                handleRetryStub.restore();
              });
            });

            it('still retries other locus requests on 503', () => {
              interceptor.webex.request = sinon.stub().returns(Promise.resolve());
              const handleRetryStub = sinon.stub(
                interceptor,
                'handleRetryRequestLocusServiceError'
              );
              handleRetryStub.returns(Promise.resolve());

              return interceptor.onResponseError(options, reason2).then(() => {
                expect(handleRetryStub.calledOnce).to.be.true;
                handleRetryStub.restore();
              });
            });

            [
              [429, WebexHttpError.TooManyRequests],
              [503, WebexHttpError.ServiceUnavailable],
            ].forEach(([statusCode, ErrorType]) => {
              it(`rejects the HTTP ${statusCode} error after a locus retry is exhausted`, async () => {
                const reason = new ErrorType({
                  statusCode,
                  options: {
                    headers: {trackingid: 'test', 'retry-after': 1000},
                    uri: options.uri,
                  },
                  body: {message: 'Locus request failed'},
                });
                const handleRetryStub = sinon
                  .stub(interceptor, 'handleRetryRequestLocusServiceError')
                  .resolves();

                await interceptor.onResponseError(options, reason);

                return interceptor.onResponseError({...options, hasRetriedLocusRequest: true}, reason).then(
                  () => assert.fail('Expected promise to be rejected'),
                  (error) => {
                    expect(error).to.equal(reason);
                    handleRetryStub.restore();
                  }
                );
              });
            });

            [
              {firstStatus: 429, secondStatus: 429, reverseOrder: false},
              {firstStatus: 503, secondStatus: 503, reverseOrder: true},
              {firstStatus: 429, secondStatus: 503, reverseOrder: false},
              {firstStatus: 503, secondStatus: 429, reverseOrder: true},
            ].forEach(({firstStatus, secondStatus, reverseOrder}) => {
              it(`keeps concurrent ${firstStatus}/${secondStatus} retry budgets independent (reverse=${reverseOrder})`, async () => {
                // Give each original request its own delay and final replay error.
                const clock = sinon.useFakeTimers();
                const firstOptions = {...options, body: 'first'};
                const secondOptions = {...options, body: 'second'};
                const firstError = {statusCode: firstStatus, headers: {'retry-after': '1'}};
                const secondError = {statusCode: secondStatus, headers: {'retry-after': '2'}};
                const finalErrors = [
                  {statusCode: secondStatus},
                  {statusCode: firstStatus},
                ];

                // Hold replay responses so their completion order can be controlled independently.
                const replays = [];
                const requestStub = sinon.stub().callsFake((replayOptions) => {
                  return new Promise((resolve, reject) => {
                    replays.push(() =>
                      interceptor.onResponseError(replayOptions, finalErrors[replayOptions.body === 'first' ? 0 : 1])
                        .then(resolve, reject)
                    );
                  });
                });
                interceptor.webex.request = requestStub;

                try {
                  // Both original failures must be allowed to schedule a retry.
                  const results = [
                    interceptor.onResponseError(firstOptions, firstError).catch((error) => error),
                    interceptor.onResponseError(secondOptions, secondError).catch((error) => error),
                  ];

                  // Only the first request replays at one second, carrying its retry marker.
                  clock.tick(999);
                  assert.notCalled(requestStub);
                  clock.tick(1);
                  assert.calledOnceWithExactly(requestStub, {
                    method: options.method, uri: options.uri, body: 'first', hasRetriedLocusRequest: true,
                  });

                  // The second request retains its own allowance and replays at two seconds.
                  clock.tick(1000);
                  assert.strictEqual(requestStub.callCount, 2);
                  assert.calledWithExactly(requestStub, {
                    method: options.method, uri: options.uri, body: 'second', hasRetriedLocusRequest: true,
                  });

                  // Fail both replays in the selected order; each original promise gets its own error.
                  if (reverseOrder) replays.reverse();
                  replays.forEach((replay) => replay());
                  assert.deepEqual(await Promise.all(results), finalErrors);

                  // Neither failed replay may schedule another attempt.
                  clock.tick(10000);
                  assert.strictEqual(requestStub.callCount, 2);
                } finally {
                  clock.restore();
                }
              });
            });

            it('allows a new request to retry after another retry succeeds', async () => {
              const clock = sinon.useFakeTimers();
              const requestStub = sinon.stub().resolves('success');
              interceptor.webex.request = requestStub;
              const reason = {statusCode: 429, headers: {'retry-after': '1'}};

              try {
                // Complete the first request's retry successfully.
                const first = interceptor.onResponseError(options, reason);
                clock.tick(1000);
                assert.strictEqual(await first, 'success');

                // A later original request must still have its own retry allowance.
                const second = interceptor.onResponseError(options, reason);
                clock.tick(1000);
                assert.strictEqual(await second, 'success');
                assert.strictEqual(requestStub.callCount, 2);
              } finally {
                clock.restore();
              }
            });

            [200, 503].forEach((retryStatus) => {
              it(`preserves the retry marker through the HTTP pipeline when replay returns ${retryStatus}`, async () => {
                // Mock only the transport: return 429 initially, then the selected replay outcome.
                const clock = sinon.useFakeTimers();
                const requests = [];
                const transport = sinon.stub().callsFake((requestOptions) => {
                  requests.push(requestOptions);
                  return Promise.resolve({
                    statusCode: requests.length === 1 ? 429 : retryStatus,
                    headers: {'retry-after': '1'},
                    body: 'response',
                    options: requestOptions,
                  });
                });

                // Use the real options/defaults and response-interceptor pipeline for both attempts.
                interceptor.webex.request = requestDefaults({
                  interceptors: [interceptor, HttpStatusInterceptor.create()],
                  request: transport,
                });

                try {
                  // Observe the final status whether the original promise resolves or rejects.
                  const result = interceptor.webex.request({
                    method: options.method,
                    uri: options.uri,
                    headers: {trackingid: 'test'},
                    body: options.body,
                  }).then(
                    (response) => ({statusCode: response.statusCode}),
                    (error) => ({statusCode: error.statusCode})
                  );

                  // The initial 429 must not replay before its one-second Retry-After expires.
                  await clock.tickAsync(999);
                  assert.calledOnce(transport);

                  // The replay completes the original promise and carries the marker through the pipeline.
                  await clock.tickAsync(1);
                  assert.deepEqual(await result, {statusCode: retryStatus});
                  assert.strictEqual(requests.length, 2);
                  assert.isUndefined(requests[0].hasRetriedLocusRequest);
                  assert.isTrue(requests[1].hasRetriedLocusRequest);

                  // The marker is local metadata, not part of the headers or body passed to transport.
                  assert.deepEqual(requests.map(({headers, body}) => ({headers, body})), [
                    {headers: {trackingid: 'test'}, body: 'foo'},
                    {headers: {}, body: 'foo'},
                  ]);

                  // Even a replayed 503 must finish here rather than schedule a third attempt.
                  await clock.tickAsync(10000);
                  assert.strictEqual(requests.length, 2);
                } finally {
                  clock.restore();
                }
              });
            });

            describe('URI parsing edge cases', () => {
              const make503Reason = (uri) =>
                new WebexHttpError.MethodNotAllowed({
                  statusCode: 503,
                  options: {headers: {trackingid: 'test', 'retry-after': 1000}, uri},
                  body: {error: 'Service Unavailable'},
                });

              const makeOptions = (uri) => ({
                method: 'GET',
                headers: {trackingid: 'test', 'retry-after': 1000},
                uri,
                body: undefined,
              });

              [
                'https://locus.webex.com/locus/api/v1/loci/123/session/abc/datasets/main/hashtree?rootHash=xyz',
                'https://locus.webex.com/locus/api/v1/loci/123/session/abc/datasets/main/sync?seq=5',
              ].forEach((uri) => {
                it(`skips retry even with query params: ${uri.split('/').pop()}`, () => {
                  const opts = makeOptions(uri);
                  const reason = make503Reason(uri);
                  const stub = sinon
                    .stub(interceptor, 'handleRetryRequestLocusServiceError')
                    .returns(Promise.resolve());

                  return interceptor.onResponseError(opts, reason).then(
                    () => assert.fail('Expected promise to be rejected'),
                    (err) => {
                      expect(err).to.equal(reason);
                      expect(stub.called).to.be.false;
                      stub.restore();
                    }
                  );
                });
              });

              [
                'https://locus.webex.com/locus/api/v1/loci/123/hashtree-v2',
                'https://locus.webex.com/locus/api/v1/loci/123/syncData',
                'https://locus.webex.com/locus/api/v1/loci/123/async',
                'https://locus.webex.com/locus/api/v1/loci/123/hashtree/metadata',
              ].forEach((uri) => {
                it(`still retries when path only partially matches: ${uri
                  .split('/')
                  .pop()}`, () => {
                  const opts = makeOptions(uri);
                  const reason = make503Reason(uri);
                  interceptor.webex.request = sinon.stub().returns(Promise.resolve());
                  const stub = sinon
                    .stub(interceptor, 'handleRetryRequestLocusServiceError')
                    .returns(Promise.resolve());

                  return interceptor.onResponseError(opts, reason).then(() => {
                    expect(stub.calledOnce).to.be.true;
                    stub.restore();
                  });
                });
              });

              it('still retries when /hashtree is on a non-locus host', () => {
                const uri = 'https://other-service.webex.com/api/v1/hashtree';
                const opts = makeOptions(uri);
                const reason = make503Reason(uri);

                return interceptor.onResponseError(opts, reason).then(
                  () => assert.fail('Expected promise to be rejected'),
                  (err) => {
                    expect(err).to.equal(reason);
                  }
                );
              });

              it('still retries when URI is malformed', () => {
                const uri = 'not-a-valid-url';
                const opts = makeOptions(uri);
                const reason = make503Reason(uri);

                return interceptor.onResponseError(opts, reason).then(
                  () => assert.fail('Expected promise to be rejected'),
                  (err) => {
                    expect(err).to.equal(reason);
                  }
                );
              });
            });
        });

        describe('#handleRetryRequestLocusServiceError', () => {
            const options = {
                method: 'POST',
                headers: {
                    trackingid: 'test',
                },
                uri: `https://locus-test.webex.com/locus/api/v1/loci/call`,
                body: 'foo'
                };
            const retryAfterTime = 2000;

            it('returns the correct resolved value when the request is successful', () => {
                const mockResponse = 'mock response'
                interceptor.webex.request = sinon.stub().returns(Promise.resolve(mockResponse));

                return interceptor.handleRetryRequestLocusServiceError(options, retryAfterTime)
                  .then((response) => {
                    expect(response).to.equal(mockResponse);
                  });
              });

            it('rejects the promise when the request is unsuccessful', () => {
              const rejectionReason = 'Service Unavaialble after retry';

              interceptor.webex.request = sinon.stub().returns(Promise.reject(rejectionReason));

              return interceptor.handleRetryRequestLocusServiceError(options, retryAfterTime)
                .catch((error) => {
                  expect(error).to.equal(rejectionReason);
                });
            });

            it('retries the request after the specified time', () => {
                let clock;
                clock = sinon.useFakeTimers();
                const mockResponse = 'mock response'

                interceptor.webex.request = sinon.stub().returns(Promise.resolve(mockResponse));
                const promise = interceptor.handleRetryRequestLocusServiceError(options, retryAfterTime);

                clock.tick(retryAfterTime);

                return promise.then(() => {
                    expect(interceptor.webex.request.calledOnce).to.be.true;
                    });
            });
        });
    });
    });
});
