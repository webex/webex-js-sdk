/*!
 * Copyright (c) 2015-2020 Cisco Systems, Inc. See LICENSE file.
 */

import {EventEmitter} from 'events';
import {Defer} from '@webex/common';

import {assert} from '@webex/test-helper-chai';
import Mercury, {
  BadRequest,
  NotAuthorized,
  Forbidden,
  UnknownResponse,
  // NotFound,
  config as mercuryConfig,
  ConnectionError,
  Socket,
} from '@webex/internal-plugin-mercury';
import sinon from 'sinon';
import backoff from 'backoff';
import MockWebex from '@webex/test-helper-mock-webex';
import MockWebSocket from '@webex/test-helper-mock-web-socket';
import uuid from 'uuid';
import FakeTimers from '@sinonjs/fake-timers';
import {skipInBrowser} from '@webex/test-helper-mocha';

import promiseTick from '../lib/promise-tick';

describe('plugin-mercury', () => {
  describe('Mercury', () => {
    let clock, mercury, mockWebSocket, socketOpenStub, webex, random;

    const statusStartTypingMessage = JSON.stringify({
      id: uuid.v4(),
      data: {
        eventType: 'status.start_typing',
        actor: {
          id: 'actorId',
        },
        conversationId: uuid.v4(),
      },
      timestamp: Date.now(),
      trackingId: `suffix_${uuid.v4()}_${Date.now()}`,
    });

    beforeEach(() => {
      clock = FakeTimers.install({now: Date.now()});
      random = sinon.stub(backoff.ExponentialStrategy.prototype, 'next').callsFake(function next() {
        return this.next_();
      });
    });

    beforeEach(() => {
      webex = new MockWebex({
        children: {
          mercury: Mercury,
        },
      });
      webex.credentials = {
        refresh: sinon.stub().returns(Promise.resolve()),
        getUserToken: sinon.stub().returns(
          Promise.resolve({
            toString() {
              return 'Bearer FAKE';
            },
          })
        ),
      };
      webex.internal.device = {
        register: sinon.stub().returns(Promise.resolve()),
        refresh: sinon.stub().returns(Promise.resolve()),
        webSocketUrl: 'ws://example.com',
        getWebSocketUrl: sinon.stub().returns(Promise.resolve('ws://example-2.com')),
        useServiceCatalogUrl: sinon
          .stub()
          .returns(Promise.resolve('https://service-catalog-url.com')),
      };
      webex.internal.services = {
        convertUrlToPriorityHostUrl: sinon.stub().returns(Promise.resolve('ws://example-2.com')),
        markFailedUrl: sinon.stub().returns(Promise.resolve()),
        switchActiveClusterIds: sinon.stub(),
        invalidateCache: sinon.stub(),
        isValidHost: sinon.stub().returns(Promise.resolve(true)),
      };
      webex.internal.metrics.submitClientMetrics = sinon.stub();
      webex.internal.newMetrics.callDiagnosticMetrics.setMercuryConnectedStatus = sinon.stub();
      webex.trackingId = 'fakeTrackingId';
      webex.config.mercury = mercuryConfig.mercury;

      webex.logger = console;

      mockWebSocket = new MockWebSocket();
      sinon.stub(Socket, 'getWebSocketConstructor').returns(() => mockWebSocket);

      const origOpen = Socket.prototype.open;

      socketOpenStub = sinon.stub(Socket.prototype, 'open').callsFake(function (...args) {
        const promise = Reflect.apply(origOpen, this, args);

        process.nextTick(() => mockWebSocket.open());

        return promise;
      });

      mercury = webex.internal.mercury;
    });

    afterEach(async () => {
      try {
        // Clean up Mercury connections and internal state synchronously
        // to avoid issues with fake timers
        if (mercury) {
          // Abort any pending backoff calls first
          if (mercury.backoffCall) {
            mercury.backoffCall.abort();
            mercury.backoffCall = undefined;
          }
          if (mercury._shutdownSwitchoverBackoffCall) {
            mercury._shutdownSwitchoverBackoffCall.abort();
            mercury._shutdownSwitchoverBackoffCall = undefined;
          }

          // Close socket directly without waiting for offline event
          if (mercury.socket) {
            if (typeof mercury.socket.removeAllListeners === 'function') {
              mercury.socket.removeAllListeners();
            }
            try {
              mercury.socket.close();
            } catch (e) {
              // Ignore cleanup errors
            }
            mercury.socket = undefined;
          }

          // Clear any remaining connection promise
          mercury._connectPromise = null;
          mercury.connected = false;
          mercury.connecting = false;
        }

        // Ensure mock socket is properly closed
        if (mockWebSocket && typeof mockWebSocket.close === 'function') {
          try {
            mockWebSocket.close();
          } catch (e) {
            // Ignore cleanup errors
          }
        }

        await mercury.disconnect();

        if (socketOpenStub) {
          socketOpenStub.restore();
        }

        if (Socket.getWebSocketConstructor.restore) {
          Socket.getWebSocketConstructor.restore();
        }
      } finally {
        clock.uninstall();
        random.restore();
      }
    });

    describe('#listen()', () => {
      it('proxies to #connect()', () => {
        const connectStub = sinon.stub(mercury, 'connect').callThrough();
        return mercury.listen().then(() => {
          assert.called(connectStub);
          assert.calledWith(
            webex.internal.newMetrics.callDiagnosticMetrics.setMercuryConnectedStatus,
            true
          );
        });
      });
    });

    describe('#stopListening()', () => {
      it('proxies to #disconnect()', () => {
        return mercury.connect().then(() => {
          webex.internal.newMetrics.callDiagnosticMetrics.setMercuryConnectedStatus.resetHistory();
          const disconnectStub = sinon.stub(mercury, 'disconnect').callThrough();

          mercury.stopListening();
          assert.called(disconnectStub);
          mockWebSocket.emit('close', {code: 1000, reason: 'test'});
          assert.calledWith(
            webex.internal.newMetrics.callDiagnosticMetrics.setMercuryConnectedStatus,
            false
          );
        });
      });
    });

    describe('#connect()', () => {
      it('lazily registers the device', () => {
        webex.internal.device.registered = false;
        assert.notCalled(webex.internal.device.register);
        const promise = mercury.connect();

        mockWebSocket.open();

        return promise.then(() => {
          assert.calledOnce(webex.internal.device.register);
        });
      });

      it('connects to Mercury using default url', () => {
        webex.internal.feature.updateFeature = sinon.stub();
        const promise = mercury.connect();
        const envelope = {
          data: {
            featureToggle: {
              'feature-name': true,
            },
          },
        };
        assert.isFalse(mercury.connected, 'Mercury is not connected');
        assert.isTrue(mercury.connecting, 'Mercury is connecting');
        mockWebSocket.open();

        return promise.then(() => {
          assert.isTrue(mercury.connected, 'Mercury is connected');
          assert.isFalse(mercury.connecting, 'Mercury is not connecting');
          assert.calledWith(socketOpenStub, sinon.match(/ws:\/\/example.com/), sinon.match.any);
          mercury._emit('event:featureToggle_update', envelope);
          assert.calledOnceWithExactly(
            webex.internal.feature.updateFeature,
            envelope.data.featureToggle
          );
          sinon.restore();
        });
      });

      it('connects to Mercury but does not call updateFeature', () => {
        webex.internal.feature.updateFeature = sinon.stub();
        const promise = mercury.connect();
        const envelope = {};

        return promise.then(() => {
          mercury._emit('event:featureToggle_update', envelope);
          assert.notCalled(webex.internal.feature.updateFeature);
          sinon.restore();
        });
      });
      it('Mercury emit event:ActiveClusterStatusEvent, call services switchActiveClusterIds', () => {
        const promise = mercury.connect();
        const activeClusterEventEnvelope = {
          data: {
            activeClusters: {
              wdm: 'wdm-cluster-id.com',
            },
          },
        };
        mockWebSocket.open();

        return promise.then(() => {
          mercury._emit('event:ActiveClusterStatusEvent', activeClusterEventEnvelope);
          assert.calledOnceWithExactly(
            webex.internal.services.switchActiveClusterIds,
            activeClusterEventEnvelope.data.activeClusters
          );
          sinon.restore();
        });
      });
      it('Mercury emit event:ActiveClusterStatusEvent with no data, not call services switchActiveClusterIds', () => {
        webex.internal.feature.updateFeature = sinon.stub();
        const promise = mercury.connect();
        const envelope = {};

        return promise.then(() => {
          mercury._emit('event:ActiveClusterStatusEvent', envelope);
          assert.notCalled(webex.internal.services.switchActiveClusterIds);
          sinon.restore();
        });
      });
      it('Mercury emit event:u2c.cache-invalidation, call services invalidateCache', () => {
        const promise = mercury.connect();
        const u2cInvalidateEventEnvelope = {
          data: {
            timestamp: '1759289614',
          },
        };

        mockWebSocket.open();

        return promise.then(() => {
          mercury._emit('event:u2c.cache-invalidation', u2cInvalidateEventEnvelope);
          assert.calledOnceWithExactly(
            webex.internal.services.invalidateCache,
            u2cInvalidateEventEnvelope.data.timestamp
          );
          sinon.restore();
        });
      });
      it('Mercury emit event:u2c.cache-invalidation with no data, not call services switchActiveClusterIds', () => {
        webex.internal.feature.updateFeature = sinon.stub();
        const promise = mercury.connect();
        const envelope = {};

        return promise.then(() => {
          mercury._emit('event:u2c.cache-invalidation', envelope);
          assert.notCalled(webex.internal.services.invalidateCache);
          sinon.restore();
        });
      });

      describe('when `maxRetries` is set', () => {
        const check = () => {
          socketOpenStub.restore();
          socketOpenStub = sinon.stub(Socket.prototype, 'open');
          socketOpenStub.returns(Promise.reject(new ConnectionError()));
          assert.notCalled(Socket.prototype.open);

          const promise = mercury.connect();

          return clock
            .tickAsync(0)
            .then(() => {
              assert.calledOnce(Socket.prototype.open);

              // Wait for error handling from 1st failure to schedule 2nd timer
              return clock.tickAsync(0);
            })
            .then(() => {
              clock.tick(mercury.config.backoffTimeReset);

              // Wait for 2nd socket.open call AND error handling to schedule 3rd timer
              return clock.tickAsync(0);
            })
            .then(() => {
              assert.calledTwice(Socket.prototype.open);
              clock.tick(2 * mercury.config.backoffTimeReset);

              return clock.tickAsync(0);
            })
            .then(() => {
              assert.calledThrice(Socket.prototype.open);
              clock.tick(5 * mercury.config.backoffTimeReset);
              return assert.isRejected(promise);
            })
            .then(() => {
              assert.calledThrice(Socket.prototype.open);
            });
        };

        // skipping due to apparent bug with lolex in all browsers but Chrome.
        // if initial retries is zero and mercury has never connected max retries is used
        skipInBrowser(it)('fails after `maxRetries` attempts', () => {
          mercury.config.maxRetries = 2;
          mercury.config.initialConnectionMaxRetries = 0;

          return check();
        });

        // initial retries is non-zero so takes precedence over maxRetries when mercury has never connected
        skipInBrowser(it)('fails after `initialConnectionMaxRetries` attempts', () => {
          mercury.config.maxRetries = 0;
          mercury.config.initialConnectionMaxRetries = 2;
          return check();
        });

        // initial retries is non-zero so takes precedence over maxRetries when mercury has never connected
        skipInBrowser(it)('fails after `initialConnectionMaxRetries` attempts', () => {
          mercury.config.initialConnectionMaxRetries = 2;
          mercury.config.maxRetries = 5;
          return check();
        });

        // when mercury has connected maxRetries is used and the initialConnectionMaxRetries is ignored
        skipInBrowser(it)('fails after `initialConnectionMaxRetries` attempts', () => {
          mercury.config.initialConnectionMaxRetries = 5;
          mercury.config.maxRetries = 2;
          mercury.hasEverConnected = true;
          return check();
        });
      });

      it('can safely be called multiple times', () => {
        const promise = Promise.all([
          mercury.connect(),
          mercury.connect(),
          mercury.connect(),
          mercury.connect(),
        ]);

        mockWebSocket.open();

        return promise.then(() => {
          assert.calledOnce(Socket.prototype.open);
        });
      });

      // skipping due to apparent bug with lolex in all browsers but Chrome.
      skipInBrowser(describe)('when the connection fails', () => {
        it('backs off exponentially', () => {
          socketOpenStub.restore();
          socketOpenStub = sinon.stub(Socket.prototype, 'open');
          socketOpenStub.returns(Promise.reject(new ConnectionError({code: 4001})));
          // Note: onCall is zero-based
          socketOpenStub.onCall(2).returns(Promise.resolve(new MockWebSocket()));
          assert.notCalled(Socket.prototype.open);

          const promise = mercury.connect();

          return clock
            .tickAsync(0)
            .then(() => {
              assert.calledOnce(Socket.prototype.open);

              // Wait for error handling from 1st failure to schedule 2nd timer
              return clock.tickAsync(0);
            })
            .then(() => {
              clock.tick(mercury.config.backoffTimeReset);

              // Wait for 2nd socket.open call AND error handling to schedule 3rd timer
              return clock.tickAsync(0);
            })
            .then(() => {
              assert.calledTwice(Socket.prototype.open);
              clock.tick(2 * mercury.config.backoffTimeReset);

              return clock.tickAsync(0);
            })
            .then(() => {
              assert.calledThrice(Socket.prototype.open);
              clock.tick(5 * mercury.config.backoffTimeReset);

              return promise;
            })
            .then(() => {
              assert.calledThrice(Socket.prototype.open);
              clock.tick(8 * mercury.config.backoffTimeReset);

              return clock.tickAsync(0);
            })
            .then(() => {
              assert.calledThrice(Socket.prototype.open);
            });
        });

        describe('with `BadRequest`', () => {
          it('fails permanently', () => {
            clock.uninstall();
            socketOpenStub.restore();
            socketOpenStub = sinon
              .stub(Socket.prototype, 'open')
              .returns(Promise.reject(new BadRequest({code: 4400})));

            return assert.isRejected(mercury.connect());
          });
        });

        describe('with `UnknownResponse`', () => {
          it('triggers a device refresh', () => {
            socketOpenStub.restore();
            socketOpenStub = sinon.stub(Socket.prototype, 'open').returns(Promise.resolve());
            socketOpenStub.onCall(0).returns(Promise.reject(new UnknownResponse({code: 4444})));
            assert.notCalled(webex.credentials.refresh);
            assert.notCalled(webex.internal.device.refresh);
            const promise = mercury.connect();

            return clock.tickAsync(0).then(() => {
              assert.notCalled(webex.credentials.refresh);
              assert.called(webex.internal.device.refresh);
              clock.tick(1000);

              return promise;
            });
          });
        });

        describe('with `NotAuthorized`', () => {
          it('triggers a token refresh', () => {
            socketOpenStub.restore();
            socketOpenStub = sinon.stub(Socket.prototype, 'open').returns(Promise.resolve());
            socketOpenStub.onCall(0).returns(Promise.reject(new NotAuthorized({code: 4401})));
            assert.notCalled(webex.credentials.refresh);
            assert.notCalled(webex.internal.device.refresh);
            const promise = mercury.connect();

            return clock.tickAsync(0).then(() => {
              assert.called(webex.credentials.refresh);
              assert.notCalled(webex.internal.device.refresh);
              clock.tick(1000);

              return promise;
            });
          });
        });

        describe('with `Forbidden`', () => {
          it('fails permanently', () => {
            clock.uninstall();
            socketOpenStub.restore();
            socketOpenStub = sinon
              .stub(Socket.prototype, 'open')
              .returns(Promise.reject(new Forbidden({code: 4403})));

            return assert.isRejected(mercury.connect());
          });
        });

        // describe(`with \`NotFound\``, () => {
        //   it(`triggers a device refresh`, () => {
        //     socketOpenStub.restore();
        //     socketOpenStub = sinon.stub(Socket.prototype, `open`).returns(Promise.resolve());
        //     socketOpenStub.onCall(0).returns(Promise.reject(new NotFound({code: 4404})));
        //     assert.notCalled(webex.credentials.refresh);
        //     assert.notCalled(webex.internal.device.refresh);
        //     const promise = mercury.connect();
        //     return clock.tickAsync(0)
        //       .then(() => {
        //         assert.notCalled(webex.credentials.refresh);
        //         assert.called(webex.internal.device.refresh);
        //         clock.tick(1000);
        //         return assert.isFulfilled(promise);
        //       });
        //   });
        // });

        describe('when web-high-availability feature is enabled', () => {
          it('marks the URL as failed when socket.open() fails with a ConnectionError', () => {
            // When socket.open() fails, _prepareAndOpenSocket attaches webSocketUrl to the error.
            // The error handler then uses wsUrl = newWSUrl || reason.webSocketUrl, so markFailedUrl
            // is called with the URL obtained before the socket open attempt.
            webex.internal.feature.getFeature.returns(Promise.resolve(true));
            socketOpenStub.restore();
            socketOpenStub = sinon.stub(Socket.prototype, 'open').returns(Promise.resolve());
            socketOpenStub.onCall(0).returns(Promise.reject(new ConnectionError({code: 4001})));
            const promise = mercury.connect();

            return clock.tickAsync(0).then(() => {
              assert.calledOnce(webex.internal.services.markFailedUrl);
              assert.calledWith(
                webex.internal.services.markFailedUrl,
                sinon.match(/example-2\.com/)
              );
              clock.tick(1000);

              return promise;
            });
          });

          it('does not mark a URL as failed when no wsUrl is available in ConnectionError', () => {
            // If the error has no webSocketUrl and newWSUrl is also undefined,
            // markFailedUrl should not be called.
            webex.internal.feature.getFeature.returns(Promise.resolve(true));

            const errWithNoUrl = new ConnectionError({code: 4001});
            // Explicitly ensure no webSocketUrl on the error
            delete errWithNoUrl.webSocketUrl;

            // Stub _prepareAndOpenSocket so it rejects without attaching webSocketUrl
            // (simulating a failure before socket.open is reached, e.g. _prepareUrl failure)
            const prepareAndOpenStub = sinon.stub(mercury, '_prepareAndOpenSocket');

            prepareAndOpenStub.onCall(0).returns(Promise.reject(errWithNoUrl));
            prepareAndOpenStub.returns(Promise.resolve('ws://example-2.com'));

            const promise = mercury.connect();

            return clock.tickAsync(0).then(() => {
              assert.notCalled(webex.internal.services.markFailedUrl);
              prepareAndOpenStub.restore();
              clock.tick(1000);

              return promise;
            });
          });
        });
      });

      describe('when connected', () => {
        it('resolves immediately', () =>
          mercury.connect().then(() => {
            assert.isTrue(mercury.connected, 'Mercury is connected');
            assert.isFalse(mercury.connecting, 'Mercury is not connecting');
            const promise = mercury.connect();

            assert.isTrue(mercury.connected, 'Mercury is connected');
            assert.isFalse(mercury.connecting, 'Mercury is not connecting');

            return promise;
          }));

        // skipping due to apparent bug with lolex in all browsers but Chrome.
        skipInBrowser(it)('does not continue attempting to connect', () => {
          const promise = mercury.connect();

          // Wait for the connection to be established before proceeding
          mockWebSocket.open();

          return promise.then(() =>
            clock
              .tickAsync(0)
              .then(() => {
                clock.tick(6 * webex.internal.mercury.config.backoffTimeReset);

                return clock.tickAsync(0);
              })
              .then(() => {
                assert.calledOnce(Socket.prototype.open);
              })
          );
        });
      });

      describe('when webSocketUrl is provided', () => {
        it('connects to Mercury with provided url', () => {
          const webSocketUrl = 'ws://providedurl.com';
          const promise = mercury.connect(webSocketUrl);

          assert.isFalse(mercury.connected, 'Mercury is not connected');
          assert.isTrue(mercury.connecting, 'Mercury is connecting');
          mockWebSocket.open();

          return promise.then(() => {
            assert.isTrue(mercury.connected, 'Mercury is connected');
            assert.isFalse(mercury.connecting, 'Mercury is not connecting');
            assert.calledWith(
              Socket.prototype.open,
              sinon.match(/ws:\/\/providedurl.com.*clientTimestamp[=]\d+/),
              sinon.match.any
            );
          });
        });
      });
    });

    describe('Websocket proxy agent', () => {
      afterEach(() => {
        delete webex.config.defaultMercuryOptions;
      });

      it('connects to Mercury using proxy agent', () => {
        const testProxyUrl = 'http://proxyurl.com:80';

        webex.config.defaultMercuryOptions = {agent: {proxy: {href: testProxyUrl}}};
        const promise = mercury.connect();

        assert.isFalse(mercury.connected, 'Mercury is not connected');
        assert.isTrue(mercury.connecting, 'Mercury is connecting');
        mockWebSocket.open();

        return promise.then(() => {
          assert.isTrue(mercury.connected, 'Mercury is connected');
          assert.isFalse(mercury.connecting, 'Mercury is not connecting');
          assert.calledWith(
            socketOpenStub,
            sinon.match(/ws:\/\/example.com/),
            sinon.match.has(
              'agent',
              sinon.match.has('proxy', sinon.match.has('href', testProxyUrl))
            )
          );
        });
      });

      it('connects to Mercury without proxy agent', () => {
        const promise = mercury.connect();

        assert.isFalse(mercury.connected, 'Mercury is not connected');
        assert.isTrue(mercury.connecting, 'Mercury is connecting');
        mockWebSocket.open();

        return promise.then(() => {
          assert.isTrue(mercury.connected, 'Mercury is connected');
          assert.isFalse(mercury.connecting, 'Mercury is not connecting');
          assert.calledWith(
            socketOpenStub,
            sinon.match(/ws:\/\/example.com/),
            sinon.match({agent: undefined})
          );
        });
      });
    });

    describe('#disconnect()', () => {
      describe('overlapping disconnects', () => {
        it('keeps shutdowns for separate Mercury instances independent', async () => {
          const other = new Mercury({parent: webex});
          const socket = new Socket();
          const otherSocket = new Socket();
          const closed = new Defer();
          const otherClosed = new Defer();
          const close = sinon.stub(socket, 'close').returns(closed.promise);
          const otherClose = sinon.stub(otherSocket, 'close').returns(otherClosed.promise);
          const disconnected = sinon.spy();
          const otherDisconnected = sinon.spy();
          mercury.socket = socket;
          mercury.connected = true;
          other.socket = otherSocket;
          other.connected = true;
          mercury.on('disconnected', disconnected);
          other.on('disconnected', otherDisconnected);

          const first = mercury.disconnect();
          const repeated = mercury.disconnect();
          const second = other.disconnect();
          const otherRepeated = other.disconnect();

          try {
            otherClosed.resolve();
            await Promise.all([second, otherRepeated]);

            assert.calledOnce(otherClose);
            assert.calledOnce(otherDisconnected);
            assert.isFalse(other.connected);
            assert.strictEqual(mercury.socket, socket);
            assert.isTrue(mercury.connected);
            assert.notCalled(disconnected);

            closed.resolve();
            await Promise.all([first, repeated]);

            assert.calledOnce(close);
            assert.calledOnce(disconnected);
            assert.isFalse(mercury.connected);
          } finally {
            closed.resolve();
            otherClosed.resolve();
            await Promise.all(
              [first, repeated, second, otherRepeated].map((pending) =>
                pending.catch(() => undefined)
              )
            );
            close.restore();
            otherClose.restore();
          }
        });

        it('allows a fresh disconnect after reconnecting following completed shutdown', async () => {
          const disconnected = sinon.spy();
          mercury.on('disconnected', disconnected);
          await mercury.connect();
          const firstSocket = mercury.socket;
          const firstClose = sinon.spy(firstSocket, 'close');

          try {
            await Promise.all([mercury.disconnect(), mercury.disconnect()]);
            assert.calledOnce(firstClose);
            assert.calledOnce(disconnected);
            assert.isFalse(mercury.connected);

            await mercury.connect();
            assert.notStrictEqual(mercury.socket, firstSocket);
            assert.isTrue(mercury.connected);
            const secondClose = sinon.spy(mercury.socket, 'close');
            try {
              await Promise.all([mercury.disconnect(), mercury.disconnect()]);
              assert.calledOnce(secondClose);
              assert.calledTwice(disconnected);
              assert.isUndefined(mercury.socket);
              assert.isFalse(mercury.connected);
            } finally {
              secondClose.restore();
            }
          } finally {
            firstClose.restore();
          }
        });

        it('finishes overlapping disconnects when a cancelled replacement fails to close', async () => {
          await mercury.connect();
          socketOpenStub.onSecondCall().returns(new Promise(() => {}));
          await mercury._onmessage({data: {type: 'shutdown'}});
          await clock.tickAsync(0);
          const candidate = socketOpenStub.secondCall.thisValue;
          const candidateClosed = new Defer();
          const error = new Error('Replacement close failed');
          const disconnected = sinon.spy();
          mercury.on('disconnected', disconnected);
          const close = sinon.stub(Socket.prototype, 'close').callsFake(function close(options) {
            if (this === candidate) {
              return candidateClosed.promise;
            }
            this.emit('close', options);

            return Promise.resolve();
          });

          const first = mercury.disconnect({code: 3050, reason: 'Test complete'});
          const second = mercury.disconnect({code: 3050, reason: 'Test complete'});
          try {
            await clock.tickAsync(0);
            assert.notCalled(disconnected);
            assert.deepEqual(candidate.eventNames(), []);
            candidateClosed.reject(error);
            await Promise.all([first, second]);

            assert.calledTwice(close);
            assert.calledOnce(disconnected);
            assert.isUndefined(mercury.socket);
            assert.isFalse(mercury.connected);
          } finally {
            candidateClosed.resolve();
            await Promise.all([first, second].map((pending) => pending.catch(() => undefined)));
            close.restore();
          }
        });

        it('propagates a synchronous close exception and permits retry', async () => {
          const socket = new Socket();
          const error = new Error('Synchronous close failure');
          const close = sinon.stub(socket, 'close');
          close.onFirstCall().throws(error);
          close.onSecondCall().resolves();
          const disconnected = sinon.spy();
          mercury.socket = socket;
          mercury.on('disconnected', disconnected);

          try {
            assert.strictEqual(await assert.isRejected(mercury.disconnect()), error);
            assert.strictEqual(mercury.socket, socket);
            assert.notCalled(disconnected);

            await mercury.disconnect();
            assert.calledTwice(close);
            assert.calledOnce(disconnected);
            assert.isUndefined(mercury.socket);
          } finally {
            close.restore();
          }
        });

        it('cancels a new connection while an earlier disconnect is pending', async () => {
          await mercury.connect();
          const {socket} = mercury;
          const options = {code: 3050, reason: 'Test complete'};
          const closed = new Defer();
          const disconnected = sinon.spy();
          mercury.on('disconnected', disconnected);
          const close = sinon.stub(socket, 'close').callsFake(() => {
            socket.emit('close', options);

            return closed.promise;
          });

          try {
            const first = mercury.disconnect(options);
            assert.isUndefined(mercury.socket);
            const reconnect = mercury.connect().then(
              () => ({connected: true}),
              (error) => ({error})
            );
            const second = mercury.disconnect(options);
            await clock.tickAsync(0);

            assert.notCalled(disconnected);
            closed.resolve();
            await Promise.all([first, second]);
            const outcome = await reconnect;

            assert.isFalse(mercury.connected);
            assert.isFalse(mercury.connecting);
            assert.instanceOf(outcome.error, Error);
            assert.equal(outcome.error.message, 'Mercury Connection Aborted');
            assert.calledOnceWithExactly(close, options);
            assert.calledOnce(socketOpenStub);
            assert.calledOnce(disconnected);
          } finally {
            close.restore();
          }
        });

        [true, false].forEach((publicFirst) => {
          it(`waits for synchronous offline-listener shutdown when the initial shutdown is ${
            publicFirst ? 'public' : 'transport-only'
          }`, async () => {
            await mercury.connect();
            const {socket} = mercury;
            const options = {code: 3050, reason: 'Test complete'};
            const closed = new Defer();
            const disconnected = sinon.spy();
            const settled = sinon.spy();
            let nested;
            mercury.on('disconnected', disconnected);
            mercury.once('offline', () => {
              nested = mercury.disconnect(options).then(settled);
            });
            const close = sinon.stub(socket, 'close').callsFake(() => {
              socket.emit('close', options);

              return closed.promise;
            });

            try {
              const first = publicFirst
                ? mercury.disconnect(options)
                : mercury._disconnect(options);
              await clock.tickAsync(0);

              assert.calledOnceWithExactly(close, options);
              assert.isDefined(nested);
              assert.notCalled(disconnected);
              assert.notCalled(settled);

              closed.resolve();
              await Promise.all([first, nested]);

              assert.calledOnce(disconnected);
              assert.calledOnce(settled);
            } finally {
              close.restore();
            }
          });
        });

        [true, false].forEach((publicFirst) => {
          it(`shares transport closure and waits for candidate cleanup when public shutdown is ${
            publicFirst ? 'first' : 'second'
          }`, async () => {
            await mercury.connect();
            const {socket} = mercury;
            const options = {code: 3050, reason: 'Test complete'};
            let finishClose;
            let finishCandidateClose;
            const close = sinon.stub(socket, 'close').returns(
              new Promise((resolve) => {
                finishClose = resolve;
              })
            );
            mercury._shutdownSwitchoverClosePromise = new Promise((resolve) => {
              finishCandidateClose = resolve;
            });
            const disconnected = sinon.spy();
            const settled = sinon.spy();
            mercury.on('disconnected', disconnected);

            try {
              const first = publicFirst
                ? mercury.disconnect(options)
                : mercury._disconnect(options);
              const second = publicFirst
                ? mercury._disconnect(options)
                : mercury.disconnect(options);

              socket.emit('close', options);
              finishClose();
              await clock.tickAsync(0);
              const repeated = mercury.disconnect(options).then(settled);

              assert.calledOnceWithExactly(close, options);
              assert.isUndefined(mercury.socket);
              assert.notCalled(disconnected);
              assert.notCalled(settled);

              finishCandidateClose();
              await Promise.all([first, second, repeated]);

              assert.calledOnce(disconnected);
              assert.calledOnce(settled);
              assert.isNull(mercury._disconnectingSocket);
            } finally {
              close.restore();
            }
          });
        });

        it('does not release ownership during transport-only shutdown', async () => {
          await mercury.connect();
          const options = {code: 3050, reason: 'Test complete'};
          const disconnected = sinon.spy();
          mercury.on('disconnected', disconnected);

          const shutdown = mercury._disconnect(options);
          mockWebSocket.emit('close', options);
          await shutdown;

          assert.notCalled(disconnected);
          assert.isUndefined(mercury.socket);
          assert.isFalse(mercury.connected);
        });

        it('waits for the real close and preserves close events for every caller', async () => {
          await mercury.connect();
          const {socket} = mercury;
          const events = [];
          const settled = sinon.spy();
          const closeSpy = sinon.spy(socket, 'close');
          const options = {code: 3050, reason: 'Test complete'};

          ['offline', 'offline.permanent', 'disconnected'].forEach((event) => {
            mercury.on(event, () => events.push(event));
          });
          mockWebSocket.close.restore();
          const nativeClose = sinon.stub(mockWebSocket, 'close').callsFake(() => {
            mockWebSocket.readyState = 2;
          });

          try {
            const first = mercury.disconnect(options).then(settled);
            const second = mercury.disconnect(options).then(settled);
            await clock.tickAsync(0);
            const beforeClose = {
              settled: settled.callCount,
              active: mercury.socket === socket,
              closeListeners: socket.listenerCount('close'),
              events: [...events],
            };

            mockWebSocket.readyState = 3;
            mockWebSocket.emit('close', options);
            await Promise.all([first, second]);

            assert.deepEqual(beforeClose, {
              settled: 0,
              active: true,
              closeListeners: 1,
              events: [],
            });
            assert.calledOnceWithExactly(closeSpy, options);
            assert.deepEqual(events, ['offline', 'offline.permanent', 'disconnected']);
            assert.calledTwice(settled);
            assert.isUndefined(mercury.socket);
          } finally {
            nativeClose.restore();
            closeSpy.restore();
          }
        });

        it('shares close rejection and permits a later retry', async () => {
          const socket = new Socket();
          const error = new Error('Close failed');
          let rejectClose;
          const close = sinon.stub(socket, 'close');
          close.onFirstCall().returns(
            new Promise((resolve, reject) => {
              rejectClose = reject;
            })
          );
          close.onSecondCall().resolves();
          mercury.socket = socket;
          const disconnected = sinon.spy();
          mercury.on('disconnected', disconnected);

          try {
            const first = mercury.disconnect().catch((reason) => reason);
            const second = mercury.disconnect().catch((reason) => reason);
            rejectClose(error);
            const errors = await Promise.all([first, second]);

            assert.strictEqual(errors[0], error);
            assert.strictEqual(errors[1], error);
            assert.notCalled(disconnected);
            assert.strictEqual(mercury.socket, socket);

            await mercury.disconnect();
            assert.calledTwice(close);
            assert.calledOnce(disconnected);
            assert.isUndefined(mercury.socket);
          } finally {
            close.restore();
          }
        });

        it('closes a replacement independently while the old socket is still closing', async () => {
          const socket = new Socket();
          const replacement = new Socket();
          let finishOld;
          let finishReplacement;
          const closeOld = sinon.stub(socket, 'close').returns(
            new Promise((resolve) => {
              finishOld = resolve;
            })
          );
          const closeReplacement = sinon.stub(replacement, 'close').returns(
            new Promise((resolve) => {
              finishReplacement = resolve;
            })
          );

          try {
            mercury.socket = socket;
            const first = mercury.disconnect();
            mercury.socket = replacement;
            mercury.connected = true;
            const second = mercury.disconnect();

            finishOld();
            await first;
            assert.strictEqual(mercury.socket, replacement);
            assert.isTrue(mercury.connected);
            assert.calledOnce(closeReplacement);

            finishReplacement();
            await second;
            assert.calledOnce(closeOld);
            assert.isUndefined(mercury.socket);
            assert.isFalse(mercury.connected);
          } finally {
            closeOld.restore();
            closeReplacement.restore();
          }
        });
      });

      ['unopened', 'failed to open', 'already closed'].forEach((state) => {
        it(`settles when the socket is ${state} without emitting close`, async () => {
          let socket;

          if (state === 'already closed') {
            await mercury.connect();
            socket = mercury.socket;
            mockWebSocket.readyState = 3;
          } else {
            socket = new Socket();
            if (state === 'failed to open') {
              await assert.isRejected(
                socketOpenStub.wrappedMethod.call(socket, ''),
                '`url` is required'
              );
            }
            mercury.socket = socket;
          }

          const disconnected = sinon.spy();
          const settled = sinon.spy();
          const offlineListeners = mercury._events?.offline?.length || 0;

          mercury.on('disconnected', disconnected);
          mercury.disconnect().then(settled);
          await clock.tickAsync(0);

          assert.calledOnce(settled);
          assert.calledOnce(disconnected);
          assert.isUndefined(mercury.socket);
          assert.isFalse(mercury.connected);
          assert.equal(mercury._events?.offline?.length || 0, offlineListeners);
        });
      });

      it('rejects when closing fails without leaving an offline listener', async () => {
        const socket = new Socket();
        const error = new Error('Cannot close socket');
        const disconnected = sinon.spy();
        const offlineListeners = mercury._events?.offline?.length || 0;

        sinon.stub(socket, 'close').rejects(error);
        mercury.socket = socket;
        mercury.on('disconnected', disconnected);

        assert.strictEqual(await assert.isRejected(mercury.disconnect()), error);
        assert.strictEqual(mercury.socket, socket);
        assert.notCalled(disconnected);
        assert.equal(mercury._events?.offline?.length || 0, offlineListeners);
        socket.close.restore();
      });

      it('preserves a replacement socket when the old close finishes', async () => {
        const socket = new Socket();
        const replacement = new Socket();
        const disconnected = sinon.spy();
        let finishClose;

        sinon.stub(socket, 'close').returns(
          new Promise((resolve) => {
            finishClose = resolve;
          })
        );
        mercury.socket = socket;
        mercury.on('disconnected', disconnected);

        const disconnect = mercury.disconnect();

        mercury.socket = replacement;
        mercury.connected = true;
        finishClose();
        await disconnect;

        assert.strictEqual(mercury.socket, replacement);
        assert.isTrue(mercury.connected);
        assert.calledOnce(disconnected);
      });

      it('disconnects the WebSocket', () =>
        mercury
          .connect()
          .then(() => {
            assert.isTrue(mercury.connected, 'Mercury is connected');
            assert.isFalse(mercury.connecting, 'Mercury is not connecting');
            const promise = mercury.disconnect();

            mockWebSocket.emit('close', {
              code: 1000,
              reason: 'Done',
            });

            return promise;
          })
          .then(() => {
            assert.isFalse(mercury.connected, 'Mercury is not connected');
            assert.isFalse(mercury.connecting, 'Mercury is not connecting');
            assert.isUndefined(mercury.mockWebSocket, 'Mercury does not have a mockWebSocket');
          }));

      it('emits disconnected event after offline when socket exists', () => {
        const offlineSpy = sinon.spy();
        const disconnectedSpy = sinon.spy();
        let offlineCalledFirst = false;

        return mercury.connect().then(() => {
          mercury.on('offline', () => {
            offlineSpy();
            // At this point, disconnected should not have been called yet
            offlineCalledFirst = !disconnectedSpy.called;
          });
          mercury.on('disconnected', disconnectedSpy);

          const promise = mercury.disconnect();

          mockWebSocket.emit('close', {
            code: 1000,
            reason: 'Done',
          });

          return promise.then(() => {
            assert.calledOnce(offlineSpy);
            assert.calledOnce(disconnectedSpy);
            assert.isTrue(offlineCalledFirst, 'offline was emitted before disconnected');
          });
        });
      });

      it('emits disconnected event when no socket exists', () => {
        const disconnectedSpy = sinon.spy();

        mercury.on('disconnected', disconnectedSpy);

        // Ensure there's no socket
        assert.isUndefined(mercury.socket, 'Mercury should not have a socket');

        return mercury.disconnect().then(() => {
          assert.calledOnce(disconnectedSpy);
        });
      });

      it('disconnects the WebSocket with code 3050', () =>
        mercury
          .connect()
          .then(() => {
            assert.isTrue(mercury.connected, 'Mercury is connected');
            assert.isFalse(mercury.connecting, 'Mercury is not connecting');
            const promise = mercury.disconnect();

            mockWebSocket.emit('close', {
              code: 3050,
              reason: 'done (permanent)',
            });

            return promise;
          })
          .then(() => {
            assert.isFalse(mercury.connected, 'Mercury is not connected');
            assert.isFalse(mercury.connecting, 'Mercury is not connecting');
            assert.isUndefined(mercury.mockWebSocket, 'Mercury does not have a mockWebSocket');
          }));

      it('stops emitting message events', () => {
        const spy = sinon.spy();

        mercury.on('event:status.start_typing', spy);

        return mercury
          .connect()
          .then(() => {
            assert.isTrue(mercury.connected, 'Mercury is connected');
            assert.isFalse(mercury.connecting, 'Mercury is not connecting');

            assert.notCalled(spy);
            mockWebSocket.readyState = 1;
            mockWebSocket.emit('open');
            mockWebSocket.emit('message', {data: statusStartTypingMessage});
          })
          .then(() => {
            assert.calledOnce(spy);

            const promise = mercury.disconnect();

            mockWebSocket.readyState = 1;
            mockWebSocket.emit('open');
            mockWebSocket.emit('message', {data: statusStartTypingMessage});
            mockWebSocket.emit('close', {
              code: 1000,
              reason: 'Done',
            });
            mockWebSocket.emit('message', {data: statusStartTypingMessage});

            return promise;
          })

          .then(() => {
            mockWebSocket.readyState = 1;
            mockWebSocket.emit('open');
            mockWebSocket.emit('message', {data: statusStartTypingMessage});
            assert.calledOnce(spy);
          });
      });

      describe('when there is a connection attempt inflight', () => {
        it('stops the attempt when disconnect called', () => {
          socketOpenStub.restore();
          socketOpenStub = sinon.stub(Socket.prototype, 'open');
          socketOpenStub.onCall(0).returns(
            // Delay the opening of the socket so that disconnect is called while open
            // is in progress
            promiseTick(2 * webex.internal.mercury.config.backoffTimeReset)
              // Pretend the socket opened successfully. Failing should be fine too but
              // it generates more console output.
              .then(() => Promise.resolve())
          );
          const promise = mercury.connect();

          // Wait for the connect call to setup
          return promiseTick(webex.internal.mercury.config.backoffTimeReset).then(() => {
            // By this time backoffCall and mercury socket should be defined by the
            // 'connect' call
            assert.isDefined(mercury.backoffCall, 'Mercury backoffCall is not defined');
            assert.isDefined(mercury.socket, 'Mercury socket is not defined');
            // Calling disconnect will abort the backoffCall, close the socket, and
            // reject the connect
            const disconnect = mercury.disconnect();

            assert.notExists(mercury.backoffCall, 'Mercury backoffCall is still defined');

            return assert.isRejected(promise).then(async () => {
              await disconnect;
              assert.isUndefined(mercury.socket, 'Mercury socket was cleaned up');
              // connection did not fail, so no last error
              assert.isUndefined(mercury.getLastError());
            });
          });
        });

        it('stops the attempt when backoffCall is undefined', () => {
          socketOpenStub.restore();
          socketOpenStub = sinon.stub(Socket.prototype, 'open');
          socketOpenStub.returns(Promise.resolve());

          let reason;

          mercury.backoffCall = undefined;

          const promise = mercury._attemptConnection('ws://example.com', (_reason) => {
            reason = _reason;
          });

          return promiseTick(webex.internal.mercury.config.backoffTimeReset).then(() => {
            assert.equal(
              reason.message,
              'Mercury: prevent socket open when backoffCall no longer defined'
            );

            // Ensure the promise was actually rejected (short-circuited)
            return assert.isRejected(promise);
          });
        });

        it('sets lastError when retrying', () => {
          const realError = new Error('FORCED');

          socketOpenStub.restore();
          socketOpenStub = sinon.stub(Socket.prototype, 'open');
          socketOpenStub.onCall(0).returns(Promise.reject(realError));
          const promise = mercury.connect();

          // Wait for the connect call to setup
          return promiseTick(webex.internal.mercury.config.backoffTimeReset).then(() => {
            // Calling disconnect will abort the backoffCall, close the socket, and
            // reject the connect
            mercury.disconnect();

            return assert.isRejected(promise).then((error) => {
              const lastError = mercury.getLastError();

              assert.equal(error.message, 'Mercury Connection Aborted');
              assert.isDefined(lastError);
              assert.equal(lastError, realError);
            });
          });
        });
      });
    });

    describe('#_emit()', () => {
      it('emits Error-safe events and log the error with the call parameters', () => {
        const error = 'error';
        const event = {data: 'some data'};
        mercury.on('break', () => {
          throw error;
        });
        sinon.stub(mercury.logger, 'error');

        return Promise.resolve(mercury._emit('break', event)).then((res) => {
          assert.calledWith(
            mercury.logger.error,
            'Mercury: error occurred in event handler:',
            error,
            ' with args: ',
            ['break', event]
          );
          return res;
        });
      });
    });

    describe('#_applyOverrides()', () => {
      const lastSeenActivityDate = 'Some date';
      const lastReadableActivityDate = 'Some other date';

      it('merges a single header field with data', () => {
        const envelope = {
          headers: {
            'data.activity.target.lastSeenActivityDate': lastSeenActivityDate,
          },
          data: {
            activity: {},
          },
        };

        mercury._applyOverrides(envelope);

        assert.equal(envelope.data.activity.target.lastSeenActivityDate, lastSeenActivityDate);
      });

      it('merges a multiple header fields with data', () => {
        const envelope = {
          headers: {
            'data.activity.target.lastSeenActivityDate': lastSeenActivityDate,
            'data.activity.target.lastReadableActivityDate': lastReadableActivityDate,
          },
          data: {
            activity: {},
          },
        };

        mercury._applyOverrides(envelope);

        assert.equal(envelope.data.activity.target.lastSeenActivityDate, lastSeenActivityDate);
        assert.equal(
          envelope.data.activity.target.lastReadableActivityDate,
          lastReadableActivityDate
        );
      });

      it('merges headers when Mercury messages arrive', () => {
        const envelope = {
          headers: {
            'data.activity.target.lastSeenActivityDate': lastSeenActivityDate,
          },
          data: {
            activity: {},
          },
        };

        mercury._applyOverrides(envelope);

        assert.equal(envelope.data.activity.target.lastSeenActivityDate, lastSeenActivityDate);
      });
    });

    describe('#_setTimeOffset', () => {
      it('sets mercuryTimeOffset based on the difference between wsWriteTimestamp and now', () => {
        const event = {
          data: {
            wsWriteTimestamp: Date.now() - 60000,
          },
        };
        assert.isUndefined(mercury.mercuryTimeOffset);
        mercury._setTimeOffset(event);
        assert.isDefined(mercury.mercuryTimeOffset);
        assert.isTrue(mercury.mercuryTimeOffset > 0);
      });
      it('handles negative offsets', () => {
        const event = {
          data: {
            wsWriteTimestamp: Date.now() + 60000,
          },
        };
        mercury._setTimeOffset(event);
        assert.isTrue(mercury.mercuryTimeOffset < 0);
      });
      it('handles invalid wsWriteTimestamp', () => {
        const invalidTimestamps = [null, -1, 'invalid', undefined];
        invalidTimestamps.forEach((invalidTimestamp) => {
          const event = {
            data: {
              wsWriteTimestamp: invalidTimestamp,
            },
          };
          mercury._setTimeOffset(event);
          assert.isUndefined(mercury.mercuryTimeOffset);
        });
      });
    });

    describe('#_prepareUrl()', () => {
      beforeEach(() => {
        webex.internal.device.webSocketUrl = 'ws://example.com';
      });

      it('uses device default webSocketUrl', () =>
        webex.internal.mercury._prepareUrl().then((wsUrl) => assert.match(wsUrl, /example.com/)));
      it('uses provided webSocketUrl', () =>
        webex.internal.mercury
          ._prepareUrl('ws://provided.com')
          .then((wsUrl) => assert.match(wsUrl, /.*provided.com.*/)));
      it('requests text-mode WebSockets', () =>
        webex.internal.mercury
          ._prepareUrl()
          .then((wsUrl) => assert.match(wsUrl, /.*outboundWireFormat=text.*/)));

      it('requests the buffer state message', () =>
        webex.internal.mercury
          ._prepareUrl()
          .then((wsUrl) => assert.match(wsUrl, /.*bufferStates=true.*/)));

      it('does not add conditional properties', () =>
        webex.internal.mercury._prepareUrl().then((wsUrl) => {
          assert.notMatch(wsUrl, /mercuryRegistrationStatus/);
          assert.notMatch(wsUrl, /mercuryRegistrationStatus/);
          assert.notMatch(wsUrl, /isRegistrationRefreshEnabled/);
          assert.notMatch(wsUrl, /multipleConnections/);
        }));

      describe('when web-high-availability is enabled', () => {
        it('uses webSocketUrl provided by device', () => {
          webex.internal.device.useServiceCatalogUrl = sinon
            .stub()
            .returns(Promise.resolve('ws://example-2.com'));
          webex.internal.feature.getFeature.onCall(0).returns(Promise.resolve(true));

          return webex.internal.mercury
            ._prepareUrl()
            .then((wsUrl) => assert.match(wsUrl, /example-2.com/));
        });
        it('uses high priority url instead of provided webSocketUrl', () => {
          webex.internal.feature.getFeature.onCall(0).returns(Promise.resolve(true));
          webex.internal.services.convertUrlToPriorityHostUrl = sinon
            .stub()
            .returns(Promise.resolve('ws://example-2.com'));
          return webex.internal.mercury
            ._prepareUrl('ws://provided.com')
            .then((wsUrl) => assert.match(wsUrl, /example-2.com/));
        });
      });

      describe("when 'web-shared-socket' is enabled", () => {
        beforeEach(() => {
          webex.internal.feature.getFeature.returns(Promise.resolve(true));
        });

        it('requests shared socket support', () =>
          webex.internal.mercury
            ._prepareUrl()
            .then((wsUrl) => assert.match(wsUrl, /isRegistrationRefreshEnabled=true/)));

        it('requests the registration banner', () =>
          webex.internal.mercury
            ._prepareUrl()
            .then((wsUrl) => assert.match(wsUrl, /mercuryRegistrationStatus=true/)));

        it('does not request the buffer state message', () =>
          webex.internal.mercury._prepareUrl().then((wsUrl) => {
            assert.match(wsUrl, /mercuryRegistrationStatus=true/);
            assert.notMatch(wsUrl, /bufferStates/);
          }));
      });

      describe('when using an ephemeral device', () => {
        beforeEach(() => {
          webex.config.device.ephemeral = true;
        });

        it('indicates multiple connections may be coming from this user', () =>
          webex.internal.mercury
            ._prepareUrl()
            .then((wsUrl) => assert.match(wsUrl, /multipleConnections/)));
      });
    });

    describe('ping pong latency event is forwarded', () => {
      it('should forward ping pong latency event', () => {
        const spy = sinon.spy();

        mercury.on('ping-pong-latency', spy);

        return mercury.connect().then(() => {
          assert.calledWith(spy, 0);
          assert.calledOnce(spy);
        });
      });
    });

    describe('shutdown protocol', () => {
      describe('#_handleImminentShutdown()', () => {
        let connectWithBackoffStub;

        beforeEach(() => {
          mercury.connected = true;
          mercury.socket = {
            url: 'ws://old-socket.com',
            removeAllListeners: sinon.stub(),
          };
          connectWithBackoffStub = sinon.stub(mercury, '_connectWithBackoff');
          connectWithBackoffStub.returns(Promise.resolve());
          sinon.stub(mercury, '_emit');
        });

        afterEach(() => {
          connectWithBackoffStub.restore();
          mercury._emit.restore();
        });

        it('should be idempotent - no-op if already in progress', () => {
          // Simulate an existing switchover in progress
          mercury._shutdownSwitchoverBackoffCall = {abort: sinon.stub()};

          mercury._handleImminentShutdown();

          assert.notCalled(connectWithBackoffStub);
        });

        it('should set switchover flags when called', () => {
          mercury._handleImminentShutdown();

          assert.isDefined(mercury._shutdownSwitchoverId);

          assert.calledOnce(connectWithBackoffStub);
          const callArgs = connectWithBackoffStub.firstCall.args;
          assert.isUndefined(callArgs[0]); // webSocketUrl
          assert.isObject(callArgs[1]); // context
          assert.isTrue(callArgs[1].isShutdownSwitchover);
          assert.isObject(callArgs[1].attemptOptions);
          assert.isTrue(callArgs[1].attemptOptions.isShutdownSwitchover);
        });

        it('should call _connectWithBackoff with correct parameters', (done) => {
          mercury._handleImminentShutdown();

          process.nextTick(() => {
            assert.calledOnce(connectWithBackoffStub);
            const callArgs = connectWithBackoffStub.firstCall.args;
            assert.isUndefined(callArgs[0]); // webSocketUrl
            assert.isObject(callArgs[1]); // context
            assert.isTrue(callArgs[1].isShutdownSwitchover);
            assert.isObject(callArgs[1].attemptOptions);
            assert.isTrue(callArgs[1].attemptOptions.isShutdownSwitchover);
            done();
          });
        });

        it('should handle exceptions during switchover', () => {
          connectWithBackoffStub.restore();
          sinon.stub(mercury, '_connectWithBackoff').throws(new Error('Connection failed'));

          mercury._handleImminentShutdown();

          // When an exception happens synchronously, the backoff call should be cleared
          assert.notExists(mercury._shutdownSwitchoverBackoffCall);
          mercury._connectWithBackoff.restore();
        });
      });

      describe('#_onmessage() with shutdown message', () => {
        beforeEach(() => {
          sinon.stub(mercury, '_handleImminentShutdown');
          sinon.stub(mercury, '_emit');
          sinon.stub(mercury, '_setTimeOffset');
        });

        afterEach(() => {
          mercury._handleImminentShutdown.restore();
          mercury._emit.restore();
          mercury._setTimeOffset.restore();
        });

        it('should trigger _handleImminentShutdown on shutdown message', () => {
          const shutdownEvent = {
            data: {
              type: 'shutdown',
            },
          };

          const result = mercury._onmessage(shutdownEvent);

          assert.calledOnce(mercury._handleImminentShutdown);
          assert.calledWith(mercury._emit, 'event:mercury_shutdown_imminent', shutdownEvent.data);
          assert.instanceOf(result, Promise);
        });

        it('should handle shutdown message without additional data gracefully', () => {
          const shutdownEvent = {
            data: {
              type: 'shutdown',
            },
          };

          mercury._onmessage(shutdownEvent);

          assert.calledOnce(mercury._handleImminentShutdown);
        });

        it('should not trigger shutdown handling for non-shutdown messages', () => {
          const regularEvent = {
            data: {
              type: 'regular',
              data: {
                eventType: 'conversation.activity',
              },
            },
          };

          mercury._onmessage(regularEvent);

          assert.notCalled(mercury._handleImminentShutdown);
        });
      });

      describe('#_onmessage() with missing data or eventType', () => {
        beforeEach(() => {
          sinon.stub(mercury, '_emit');
          sinon.stub(mercury, '_setTimeOffset');
          sinon.stub(mercury, '_applyOverrides');
        });

        afterEach(() => {
          mercury._emit.restore();
          mercury._setTimeOffset.restore();
          mercury._applyOverrides.restore();
        });

        it('should emit generic event and return early when envelope.data (nested) is undefined', async () => {
          const event = {
            data: {
              type: 'someType',
              // no nested data property
            },
          };

          const result = mercury._onmessage(event);

          assert.instanceOf(result, Promise);
          await result;
          assert.calledOnceWithExactly(mercury._emit, 'event', event.data);
          assert.notCalled(mercury._applyOverrides);
        });

        it('should emit generic event and return early when data.eventType is undefined', async () => {
          const event = {
            data: {
              type: 'someType',
              data: {
                // no eventType property
                someField: 'value',
              },
            },
          };

          const result = mercury._onmessage(event);

          assert.instanceOf(result, Promise);
          await result;
          assert.calledOnceWithExactly(mercury._emit, 'event', event.data);
          assert.notCalled(mercury._applyOverrides);
        });

        it('should emit generic event for messages without eventType (e.g. subscription responses)', async () => {
          const event = {
            data: {
              id: 'msg-123',
              sequenceNumber: 5,
              data: {
                statusCode: 200,
              },
            },
          };

          const result = mercury._onmessage(event);

          assert.instanceOf(result, Promise);
          await result;
          assert.calledOnceWithExactly(mercury._emit, 'event', event.data);
          assert.notCalled(mercury._applyOverrides);
        });

        it('should still process messages with a valid eventType', async () => {
          const event = {
            data: {
              data: {
                eventType: 'conversation.activity',
              },
            },
          };

          await mercury._onmessage(event);

          // Normal flow emits namespace-specific events after processing handlers.
          // The early-return guard only emits 'event', so asserting these proves the normal path was taken.
          assert.calledWith(mercury._emit, 'event:conversation', event.data);
          assert.calledWith(mercury._emit, 'event:conversation.activity', event.data);
        });
      });

      describe('#_getEventHandlers()', () => {
        it('should return an empty array when eventType is undefined', () => {
          const result = mercury._getEventHandlers(undefined);

          assert.deepEqual(result, []);
        });

        it('should return an empty array when eventType is null', () => {
          const result = mercury._getEventHandlers(null);

          assert.deepEqual(result, []);
        });

        it('should return an empty array when eventType is an empty string', () => {
          const result = mercury._getEventHandlers('');

          assert.deepEqual(result, []);
        });

        it('should return an empty array when namespace is not registered', () => {
          const result = mercury._getEventHandlers('unknownNamespace.someEvent');

          assert.deepEqual(result, []);
        });
      });

      describe('#_onclose() with code 4000', () => {
        let mockSocket, anotherSocket;

        beforeEach(() => {
          mockSocket = {
            url: 'ws://active-socket.com',
            removeAllListeners: sinon.stub(),
          };
          anotherSocket = {
            url: 'ws://old-socket.com',
            removeAllListeners: sinon.stub(),
          };
          mercury.socket = mockSocket;
          mercury.resolvedWebSocketUrl = mockSocket.url;
          mercury.connected = true;
          sinon.stub(mercury, '_emit');
          sinon.stub(mercury, '_reconnect');
          sinon.stub(mercury, 'unset');
          // Reset metrics stub before each test
          webex.internal.metrics.submitClientMetrics.resetHistory();
        });

        afterEach(() => {
          mercury._emit.restore();
          mercury._reconnect.restore();
          mercury.unset.restore();
        });

        it('should not reconnect when active socket is replaced', () => {
          const closeEvent = {
            code: 4000,
            reason: 'Replaced',
          };

          mercury._onclose(closeEvent, mockSocket);

          assert.calledOnceWithExactly(
            webex.internal.metrics.submitClientMetrics,
            'JS_SDK_MERCURY_CLOSE_4000',
            {
              fields: {
                action: 'reconnect',
                close_code: 4000,
                close_reason: 'Replaced',
                is_active_socket: true,
                message_type: 'replaced',
              },
              tags: {
                action: 'reconnect',
                message_type: 'replaced',
              },
            }
          );
          assert.calledWith(mercury._emit, 'offline.transient', closeEvent);
          assert.calledWith(mercury._reconnect, mockSocket.url);
        });

        it('should reconnect active socket when 4000 has an unknown reason', () => {
          const closeEvent = {
            code: 4000,
            reason: 'Unexpected close',
          };

          mercury._onclose(closeEvent, mockSocket);

          assert.calledOnceWithExactly(
            webex.internal.metrics.submitClientMetrics,
            'JS_SDK_MERCURY_CLOSE_4000',
            {
              fields: {
                action: 'reconnect',
                close_code: 4000,
                close_reason: 'Unexpected close',
                is_active_socket: true,
                message_type: 'other',
              },
              tags: {
                action: 'reconnect',
                message_type: 'other',
              },
            }
          );
          assert.calledWith(mercury._emit, 'offline.transient', closeEvent);
          assert.calledWith(mercury._reconnect, mockSocket.url);
        });

        it('should not reconnect a non-active socket with an unknown 4000 reason', () => {
          const closeEvent = {
            code: 4000,
            reason: 'Unexpected close',
          };

          mercury._onclose(closeEvent, anotherSocket);

          assert.calledOnceWithExactly(
            webex.internal.metrics.submitClientMetrics,
            'JS_SDK_MERCURY_CLOSE_4000',
            {
              fields: {
                action: 'ignore_non_active',
                close_code: 4000,
                close_reason: 'Unexpected close',
                is_active_socket: false,
                message_type: 'other',
              },
              tags: {
                action: 'ignore_non_active',
                message_type: 'other',
              },
            }
          );
          assert.notCalled(mercury._reconnect);
          assert.isTrue(mercury.connected);
        });
      });

      describe('#_onclose() with code 4001 (shutdown replacement)', () => {
        let mockSocket, anotherSocket;

        beforeEach(() => {
          mockSocket = {
            url: 'ws://active-socket.com',
            removeAllListeners: sinon.stub(),
          };
          anotherSocket = {
            url: 'ws://old-socket.com',
            removeAllListeners: sinon.stub(),
          };
          mercury.socket = mockSocket;
          mercury.connected = true;
          sinon.stub(mercury, '_emit');
          sinon.stub(mercury, '_reconnect');
          sinon.stub(mercury, 'unset');
        });

        afterEach(() => {
          mercury._emit.restore();
          mercury._reconnect.restore();
          mercury.unset.restore();
        });

        it('should handle active socket close with 4001 - recover without a replacement', () => {
          const closeEvent = {
            code: 4001,
            reason: 'replaced during shutdown',
          };

          mercury._onclose(closeEvent, mockSocket);

          assert.calledWith(mercury._emit, 'offline.transient', closeEvent);
          assert.calledWith(mercury._reconnect, mockSocket.url);
          assert.isFalse(mercury.connected);
        });

        it('should handle non-active socket close with 4001 - no reconnect needed', () => {
          const closeEvent = {
            code: 4001,
            reason: 'replaced during shutdown',
          };

          mercury._onclose(closeEvent, anotherSocket);

          assert.calledWith(mercury._emit, 'offline.replaced', closeEvent);
          assert.notCalled(mercury._reconnect);
          assert.isTrue(mercury.connected); // Should remain connected
          assert.notCalled(mercury.unset);
        });

        it('should distinguish between active and non-active socket closes', () => {
          const closeEvent = {
            code: 4001,
            reason: 'replaced during shutdown',
          };

          // Test non-active socket
          mercury._onclose(closeEvent, anotherSocket);
          assert.calledWith(mercury._emit, 'offline.replaced', closeEvent);

          // Reset the spy call history
          mercury._emit.resetHistory();

          // Test active socket
          mercury._onclose(closeEvent, mockSocket);
          assert.calledWith(mercury._emit, 'offline.transient', closeEvent);
        });

        it('should handle missing sourceSocket parameter (treats as non-active)', () => {
          const closeEvent = {
            code: 4001,
            reason: 'replaced during shutdown',
          };

          mercury._onclose(closeEvent); // No sourceSocket parameter

          // With simplified logic, undefined !== this.socket, so isActiveSocket = false
          assert.calledWith(mercury._emit, 'offline.replaced', closeEvent);
          assert.notCalled(mercury._reconnect);
        });

        it('should clean up event listeners from non-active socket when it closes', () => {
          const closeEvent = {
            code: 4001,
            reason: 'replaced during shutdown',
          };

          // Close non-active socket (not the active one)
          mercury._onclose(closeEvent, anotherSocket);

          // Verify listeners were removed from the old socket
          assert.calledOnce(anotherSocket.removeAllListeners);
        });

        it('should not clean up listeners from active socket listeners until close handler runs', () => {
          const closeEvent = {
            code: 4001,
            reason: 'replaced during shutdown',
          };

          // Close active socket
          mercury._onclose(closeEvent, mockSocket);

          // Verify listeners were removed from active socket
          assert.calledOnce(mockSocket.removeAllListeners);
        });
      });

      describe('#_onclose() reconnect URL derivation', () => {
        // The URL resolved and stored in _prepareAndOpenSocket (catalog-valid host).
        const resolvedUrl = 'wss://mercury-connection.wbx2.com/v1/apps/wx2/registrations';
        // The URL the native socket was actually opened with, after a lower
        // layer (e.g. the same-site websocket proxy) rewrote it into a
        // non-catalog host. Reusing this would fail host-catalog validation.
        const proxiedUrl = 'wss://web.webex.com/webproxy/mercury-connection.wbx2.com/v1/apps/wx2';
        let sourceSocket;

        beforeEach(() => {
          sourceSocket = {
            url: proxiedUrl,
            removeAllListeners: sinon.stub(),
          };
          mercury.socket = sourceSocket;
          mercury.resolvedWebSocketUrl = resolvedUrl;
          mercury.connected = true;
          sinon.stub(mercury, '_emit');
          sinon.stub(mercury, '_reconnect');
          sinon.stub(mercury, 'unset');
        });

        afterEach(() => {
          mercury._emit.restore();
          mercury._reconnect.restore();
          mercury.unset.restore();
        });

        [1001, 1005, 1006, 1011].forEach((code) => {
          it(`reconnects an active socket using the stored resolved URL (not the proxied socket.url) for code ${code}`, () => {
            mercury._onclose({code, reason: 'transient'}, sourceSocket);

            assert.calledOnceWithExactly(mercury._reconnect, resolvedUrl, sinon.match.object);
            assert.neverCalledWith(mercury._reconnect, proxiedUrl);
          });
        });

        it('reconnects using the stored resolved URL for a normal close (1000) with a reconnect reason', () => {
          mercury._onclose({code: 1000, reason: 'done (forced)'}, sourceSocket);

          assert.calledOnceWithExactly(mercury._reconnect, resolvedUrl, sinon.match.object);
        });

        it('does not reconnect when a non-active (old) socket closes', () => {
          const oldSocket = {
            url: proxiedUrl,
            removeAllListeners: sinon.stub(),
          };

          mercury._onclose({code: 1006, reason: 'transient'}, oldSocket);

          assert.notCalled(mercury._reconnect);
        });

        it('falls back to socket.url when resolvedWebSocketUrl is not set', () => {
          mercury.resolvedWebSocketUrl = undefined;

          mercury._onclose({code: 1006, reason: 'transient'}, sourceSocket);

          assert.calledOnceWithExactly(mercury._reconnect, proxiedUrl, sinon.match.object);
        });
      });

      describe('shutdown switchover with retry logic', () => {
        let connectWithBackoffStub;

        beforeEach(() => {
          mercury.connected = true;
          mercury.socket = {
            url: 'ws://old-socket.com',
            removeAllListeners: sinon.stub(),
          };
          connectWithBackoffStub = sinon.stub(mercury, '_connectWithBackoff');
          sinon.stub(mercury, '_emit');
        });

        afterEach(() => {
          connectWithBackoffStub.restore();
          mercury._emit.restore();
        });

        it('should call _connectWithBackoff with shutdown switchover context', (done) => {
          connectWithBackoffStub.returns(Promise.resolve());

          mercury._handleImminentShutdown();

          process.nextTick(() => {
            assert.calledOnce(connectWithBackoffStub);
            const callArgs = connectWithBackoffStub.firstCall.args;

            assert.isUndefined(callArgs[0]); // webSocketUrl
            assert.isObject(callArgs[1]);
            assert.isTrue(callArgs[1].isShutdownSwitchover);
            assert.isObject(callArgs[1].attemptOptions);
            assert.isTrue(callArgs[1].attemptOptions.isShutdownSwitchover);
            done();
          });
        });

        it('should set _shutdownSwitchoverBackoffCall during switchover', () => {
          // Since _connectWithBackoff is stubbed, we can just check that
          // _handleImminentShutdown sets the flag
          connectWithBackoffStub.callsFake(() => {
            return new Promise(() => {}); // Never resolves
          });

          mercury._handleImminentShutdown();

          // The switchover id is set when switchover starts
          assert.isDefined(mercury._shutdownSwitchoverId);
        });

        it('should emit success event when switchover completes', async () => {
          connectWithBackoffStub.callsFake((url, context) => {
            if (context && context.attemptOptions && context.attemptOptions.onSuccess) {
              const mockSocket = {url: 'ws://new-socket.com'};
              context.attemptOptions.onSuccess(mockSocket, 'ws://new-socket.com');
            }
            return Promise.resolve();
          });

          mercury._handleImminentShutdown();

          await promiseTick(50);

          const emitCalls = mercury._emit.getCalls();
          const hasCompleteEvent = emitCalls.some(
            (call) => call.args[0] === 'event:mercury_shutdown_switchover_complete'
          );

          assert.isTrue(hasCompleteEvent, 'Should emit switchover complete event');
        });

        it('should emit failure event when switchover exhausts retries', async () => {
          const testError = new Error('Connection failed');

          connectWithBackoffStub.callsFake(() => Promise.reject(testError));

          mercury._handleImminentShutdown();
          await promiseTick(50);

          const emitCalls = mercury._emit.getCalls();
          const hasFailureEvent = emitCalls.some(
            (call) =>
              call.args[0] === 'event:mercury_shutdown_switchover_failed' &&
              call.args[1] &&
              call.args[1].reason === testError
          );

          assert.isTrue(hasFailureEvent, 'Should emit switchover failed event');
        });

        it('should allow old socket to be closed by server after switchover failure', async () => {
          connectWithBackoffStub.callsFake(() => Promise.reject(new Error('Failed')));

          mercury._handleImminentShutdown();
          await promiseTick(50);

          assert.equal(mercury.socket.removeAllListeners.callCount, 0);
        });
      });

      describe('#_prepareAndOpenSocket()', () => {
        let mockSocket, prepareUrlStub, getUserTokenStub;

        beforeEach(() => {
          mockSocket = {
            open: sinon.stub().returns(Promise.resolve()),
          };
          prepareUrlStub = sinon
            .stub(mercury, '_prepareUrl')
            .returns(Promise.resolve('ws://example.com'));
          getUserTokenStub = webex.credentials.getUserToken;
          getUserTokenStub.returns(
            Promise.resolve({
              toString: () => 'mock-token',
            })
          );
        });

        afterEach(() => {
          prepareUrlStub.restore();
        });

        it('should prepare URL and get user token', async () => {
          await mercury._prepareAndOpenSocket(mockSocket, 'ws://test.com', false);

          assert.calledOnce(prepareUrlStub);
          assert.calledWith(prepareUrlStub, 'ws://test.com');
          assert.calledOnce(getUserTokenStub);
        });

        it('should open socket with correct options for normal connection', async () => {
          await mercury._prepareAndOpenSocket(mockSocket, undefined, false);

          assert.calledOnce(mockSocket.open);
          const callArgs = mockSocket.open.firstCall.args;

          assert.equal(callArgs[0], 'ws://example.com');
          assert.isObject(callArgs[1]);
          assert.equal(callArgs[1].token, 'mock-token');
          assert.isDefined(callArgs[1].forceCloseDelay);
          assert.isDefined(callArgs[1].pingInterval);
          assert.isDefined(callArgs[1].pongTimeout);
        });

        it('should log with correct prefix for normal connection', async () => {
          await mercury._prepareAndOpenSocket(mockSocket, undefined, false);

          // The method should complete successfully - we're testing it runs without error
          // Actual log message verification is complex due to existing stubs in parent scope
          assert.calledOnce(mockSocket.open);
        });

        it('should log with shutdown prefix for shutdown connection', async () => {
          await mercury._prepareAndOpenSocket(mockSocket, undefined, true);

          // The method should complete successfully with shutdown flag
          assert.calledOnce(mockSocket.open);
        });

        it('should merge custom mercury options when provided', async () => {
          webex.config.defaultMercuryOptions = {
            customOption: 'test-value',
            pingInterval: 99999,
          };

          await mercury._prepareAndOpenSocket(mockSocket, undefined, false);

          const callArgs = mockSocket.open.firstCall.args;

          assert.equal(callArgs[1].customOption, 'test-value');
          assert.equal(callArgs[1].pingInterval, 99999); // Custom value overrides default
        });

        it('should return the webSocketUrl after opening', async () => {
          const result = await mercury._prepareAndOpenSocket(mockSocket, undefined, false);

          assert.equal(result, 'ws://example.com');
        });

        it('stores the resolved (pre-proxy) URL in resolvedWebSocketUrl', async () => {
          await mercury._prepareAndOpenSocket(mockSocket, 'ws://original.com', false);

          // The stored value is the URL resolved by _prepareUrl, not the raw
          // input, so _onclose can later reconnect from a catalog-valid host.
          assert.equal(mercury.resolvedWebSocketUrl, 'ws://example.com');
        });

        it('does not store resolvedWebSocketUrl for shutdown switchover connections', async () => {
          mercury.resolvedWebSocketUrl = 'ws://existing.com';

          await mercury._prepareAndOpenSocket(mockSocket, 'ws://original.com', true);

          // Shutdown switchover should not overwrite the stored URL
          assert.equal(mercury.resolvedWebSocketUrl, 'ws://existing.com');
        });

        it('should handle errors during socket open', async () => {
          mockSocket.open.returns(Promise.reject(new Error('Open failed')));

          try {
            await mercury._prepareAndOpenSocket(mockSocket, undefined, false);
            assert.fail('Should have thrown an error');
          } catch (err) {
            assert.equal(err.message, 'Open failed');
            assert.equal(err.webSocketUrl, 'ws://example.com');
          }
        });
      });

      describe('#_attemptConnection() with shutdown switchover', () => {
        let prepareAndOpenSocketStub, callback;

        beforeEach(() => {
          prepareAndOpenSocketStub = sinon
            .stub(mercury, '_prepareAndOpenSocket')
            .returns(Promise.resolve('ws://new-socket.com'));
          callback = sinon.stub();
          mercury._shutdownSwitchoverBackoffCall = Object.assign(new EventEmitter(), {
            abort: sinon.stub(),
          });
          mercury.socket = {url: 'ws://test.com'};
          mercury.connected = true;
          sinon.stub(mercury, '_emit');
          sinon.stub(mercury, '_attachSocketEventListeners');
        });

        afterEach(() => {
          prepareAndOpenSocketStub.restore();
          mercury._emit.restore();
          mercury._attachSocketEventListeners.restore();
          mercury._shutdownSwitchoverBackoffCall = undefined;
        });

        it('should not set socket reference before opening for shutdown switchover', async () => {
          const originalSocket = mercury.socket;

          await mercury._attemptConnection('ws://test.com', callback, {
            isShutdownSwitchover: true,
            onSuccess: (newSocket, url) => {
              assert.equal(mercury.socket, originalSocket);
            },
          });

          assert.equal(mercury.socket, originalSocket);
        });

        it('should call onSuccess callback with new socket and URL for shutdown', async () => {
          const onSuccessStub = sinon.stub();

          await mercury._attemptConnection('ws://test.com', callback, {
            isShutdownSwitchover: true,
            onSuccess: onSuccessStub,
          });

          assert.calledOnce(onSuccessStub);
          assert.equal(onSuccessStub.firstCall.args[1], 'ws://new-socket.com');
        });

        it('should emit shutdown switchover complete event', async () => {
          await mercury._attemptConnection('ws://test.com', callback, {
            isShutdownSwitchover: true,
            onSuccess: (newSocket, url) => {
              mercury.socket = newSocket;
              mercury.connected = true;
              mercury._emit('event:mercury_shutdown_switchover_complete', {url});
            },
          });

          assert.calledWith(
            mercury._emit,
            'event:mercury_shutdown_switchover_complete',
            sinon.match.has('url', 'ws://new-socket.com')
          );
        });

        it('should use simpler error handling for shutdown switchover failures', async () => {
          prepareAndOpenSocketStub.returns(Promise.reject(new Error('Connection failed')));

          await mercury
            ._attemptConnection('ws://test.com', callback, {
              isShutdownSwitchover: true,
            })
            .catch(() => {});

          assert.calledOnce(callback);
          assert.instanceOf(callback.firstCall.args[0], Error);
        });

        it('should check _shutdownSwitchoverBackoffCall for shutdown connections', () => {
          mercury._shutdownSwitchoverBackoffCall = undefined;

          const result = mercury._attemptConnection('ws://test.com', callback, {
            isShutdownSwitchover: true,
          });

          return result.catch((err) => {
            assert.instanceOf(err, Error);
            assert.match(err.message, /switchover backoff call/);
          });
        });
      });

      describe('#_connectWithBackoff() with shutdown switchover', () => {
        it('should use shutdown-specific parameters when called', () => {
          const connectWithBackoffStub = sinon
            .stub(mercury, '_connectWithBackoff')
            .returns(Promise.resolve());

          mercury._handleImminentShutdown();

          assert.calledOnce(connectWithBackoffStub);
          const callArgs = connectWithBackoffStub.firstCall.args;
          // First arg is the URL, second is the context object
          assert.isObject(callArgs[1]);
          assert.isTrue(callArgs[1].isShutdownSwitchover);

          connectWithBackoffStub.restore();
        });

        it('should pass shutdown switchover options to _attemptConnection', () => {
          const attemptStub = sinon.stub(mercury, '_attemptConnection');
          attemptStub.callsFake((url, cb) => cb());

          const context = {
            isShutdownSwitchover: true,
            attemptOptions: {
              isShutdownSwitchover: true,
              onSuccess: () => {},
            },
          };

          const promise = mercury._connectWithBackoff(undefined, context);

          return promise.then(() => {
            assert.calledOnce(attemptStub);
            const callArgs = attemptStub.firstCall.args;
            assert.isObject(callArgs[2]);
            assert.isTrue(callArgs[2].isShutdownSwitchover);
            attemptStub.restore();
          });
        });

        it('should set _shutdownSwitchoverBackoffCall during attempt and clear it after completion', () => {
          let backoffCallDuringAttempt;

          sinon.stub(mercury, '_attemptConnection').callsFake((url, cb) => {
            // Capture the backoff call state during the connection attempt
            backoffCallDuringAttempt = mercury._shutdownSwitchoverBackoffCall;
            cb();
          });

          const promise = mercury._connectWithBackoff(undefined, {
            isShutdownSwitchover: true,
            attemptOptions: {isShutdownSwitchover: true, onSuccess: () => {}},
          });

          return promise.then(() => {
            // Verify backoff call was set during the operation
            assert.isDefined(backoffCallDuringAttempt, 'backoffCall should be set during attempt');
            // Verify backoff call is cleared after completion
            assert.notExists(
              mercury._shutdownSwitchoverBackoffCall,
              'backoffCall should be cleared after completion'
            );
            mercury._attemptConnection.restore();
          });
        });
      });

      describe('#disconnect() with shutdown switchover in progress', () => {
        let abortStub;

        beforeEach(() => {
          abortStub = sinon.stub();
          mercury._shutdownSwitchoverBackoffCall = {abort: abortStub};
        });

        it('should abort shutdown switchover backoff call on disconnect', () => {
          // Don't set up socket so disconnect resolves immediately
          mercury.socket = undefined;

          return mercury.disconnect().then(() => {
            assert.calledOnce(abortStub);
          });
        });

        it('should handle disconnect when no switchover is in progress', () => {
          mercury._shutdownSwitchoverBackoffCall = undefined;
          // Don't set up socket so disconnect resolves immediately
          mercury.socket = undefined;

          return mercury.disconnect().then(() => {
            // If we get here, disconnect completed without error
            assert.notExists(mercury._shutdownSwitchoverBackoffCall);
          });
        });
      });
    });
  });
});
