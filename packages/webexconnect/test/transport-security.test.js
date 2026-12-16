/**
 * Transport-security tests for the Webex Connect SDK.
 *
 * The SDK is WSS/HTTPS only: there is no plaintext fallback left in the client.
 * These tests exercise the real code paths that used to perform the downgrade —
 * the load-time transport defaults, the server policy handler, the connect-time
 * guard, and the Paho WebSocket URI builder — so a fallback cannot come back
 * unnoticed.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const sinon = require('sinon');
const {assert} = require('@webex/test-helper-chai');

const IMI_SOURCE = fs.readFileSync(path.resolve(__dirname, '../src/IMIClient.js'), 'utf8');
const PAHO_SOURCE = fs.readFileSync(path.resolve(__dirname, '../src/mqttws31.js'), 'utf8');
const SW_SOURCE = fs.readFileSync(path.resolve(__dirname, '../sw/sw.js'), 'utf8');

const SECURE_BROKER_PORT = 8884;

// Load IMIClient.js into a fresh sandbox for the given page context and return it.
// `location`/`isSecureContext` are what the SDK reads to decide whether the page
// it was loaded into is allowed to connect at all.
function loadIMI(page) {
  const env = page || {};
  const sandbox = {
    navigator: {
      userAgent: '',
      appName: 'Netscape',
      appVersion: '5.0',
      maxTouchPoints: 0,
      language: 'en-US',
    },
    window: {},
    document: {
      head: {childNodes: []},
      createElement: () => ({}),
      getElementsByTagName: () => [{appendChild() {}}],
    },
    self: {},
    console: {log() {}, debug() {}, error: sinon.stub(), warn() {}, info() {}},
    location: {
      href: env.href || 'https://app.example.com/',
      protocol: env.protocol || 'https:',
      origin: env.origin || 'https://app.example.com',
    },
    firebase: undefined,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
  };

  sandbox.globalThis = sandbox;
  sandbox.window.navigator = sandbox.navigator;
  if (env.isSecureContext !== undefined) {
    sandbox.window.isSecureContext = env.isSecureContext;
  }

  const context = vm.createContext(sandbox);

  try {
    vm.runInContext(IMI_SOURCE, context, {filename: 'IMIClient.js'});
  } catch (e) {
    // Later top-level browser code may reference globals we didn't stub; everything
    // under test is defined before that point.
  }

  return context;
}

// Load mqttws31.js with a WebSocket stub that records every URL it is opened with,
// so we can assert on the wire scheme the client actually uses.
function loadPaho() {
  const openedUrls = [];
  const sandbox = {
    console: {log() {}, error() {}},
    setTimeout: () => 0,
    clearTimeout: () => {},
    WebSocket: function (url) {
      openedUrls.push(url);
    },
  };
  sandbox.self = sandbox;

  const context = vm.createContext(sandbox);
  vm.runInContext(PAHO_SOURCE, context, {filename: 'mqttws31.js'});

  return {Paho: context.Paho, openedUrls};
}

// Runs fn and returns whatever it threw, so the thrown SDK error object can be
// inspected directly (these are plain objects, not Error instances).
function captureThrow(fn) {
  try {
    fn();
  } catch (e) {
    return e;
  }

  return undefined;
}

describe('@webex/webexconnect transport security', () => {
  afterEach(() => {
    sinon.restore();
  });

  describe('load-time transport defaults', () => {
    test.each([
      ['https page', {protocol: 'https:'}],
      ['http page', {protocol: 'http:', href: 'http://app.example.com/', origin: 'http://app.example.com'}],
    ])('%s defaults to the secure broker port', (name, page) => {
      const context = loadIMI(page);

      assert.strictEqual(context.port, SECURE_BROKER_PORT);
    });

    test('no isSSL flag is left for anything to branch on', () => {
      const context = loadIMI();

      assert.isUndefined(context.isSSL);
    });
  });

  describe('IMI._isSecureHostContext', () => {
    test.each([
      ['https page', {protocol: 'https:'}, true],
      ['http page', {protocol: 'http:'}, false],
      ['http://localhost (a secure context)', {protocol: 'http:', isSecureContext: true}, true],
      ['https page reported as insecure', {protocol: 'https:', isSecureContext: false}, false],
    ])('%s -> %s', (name, page, expected) => {
      assert.strictEqual(loadIMI(page).IMI._isSecureHostContext(), expected);
    });
  });

  describe('IMI._isSecureEndpoint', () => {
    test.each([
      ['https://rtm.example.com/rtmsAPI', true],
      ['HTTPS://rtm.example.com/rtmsAPI', true],
      ['http://rtm.example.com/rtmsAPI', false],
      ['//rtm.example.com/rtmsAPI', false],
      ['rtm.example.com', false],
      [undefined, false],
    ])('%s -> %s', (url, expected) => {
      assert.strictEqual(loadIMI().IMI._isSecureEndpoint(url), expected);
    });
  });

  describe('server policy handling', () => {
    // The broker policy is resolved for every verifyPolicy response. A plaintext
    // broker advertised by the server must never change the port we dial.
    test.each([
      [
        'secured policy with an advertised wss port',
        {securedconnection: '1'},
        {wss: '9001', ws: '1884'},
        {secure: true, port: 9001},
      ],
      [
        'secured policy without an advertised port',
        {securedconnection: '1'},
        {},
        {secure: true, port: SECURE_BROKER_PORT},
      ],
      [
        'policy omitting securedconnection is not a downgrade',
        {},
        {},
        {secure: true, port: SECURE_BROKER_PORT},
      ],
      [
        'insecure policy advertising the plaintext broker',
        {securedconnection: '0'},
        {ws: '1884'},
        {secure: false, port: SECURE_BROKER_PORT},
      ],
      [
        'insecure policy still resolves the wss port',
        {securedconnection: '0'},
        {wss: '9001', ws: '1884'},
        {secure: false, port: 9001},
      ],
      [
        'unparseable wss port falls back to the secure default',
        {securedconnection: '1'},
        {wss: 'not-a-port'},
        {secure: true, port: SECURE_BROKER_PORT},
      ],
    ])('%s', (name, features, broker, expected) => {
      assert.deepEqual(loadIMI().IMI._resolveBrokerPolicy(features, broker), expected);
    });

    // Defaults are applied before the policy is resolved, so they must not overwrite a
    // flag the server sent. Overwriting an explicit "0" would skip the rejection and
    // clear an existing latch.
    test.each([
      ['an empty policy gets both defaults', {}, {realtimemessaging: '1', securedconnection: '1'}],
      [
        'an explicit insecure flag survives defaulting',
        {securedconnection: '0'},
        {realtimemessaging: '1', securedconnection: '0'},
      ],
      [
        'an explicit secure flag survives defaulting',
        {securedconnection: '1'},
        {realtimemessaging: '1', securedconnection: '1'},
      ],
      [
        'nothing is defaulted when realtimemessaging is present',
        {realtimemessaging: '0'},
        {realtimemessaging: '0'},
      ],
      [
        'an insecure flag is untouched alongside realtimemessaging',
        {realtimemessaging: '1', securedconnection: '0'},
        {realtimemessaging: '1', securedconnection: '0'},
      ],
    ])('%s', (name, features, expected) => {
      assert.deepEqual(loadIMI().IMI._applyPolicyDefaults(features), expected);
    });

    test('defaulting does not mutate the response', () => {
      const context = loadIMI();
      const features = {securedconnection: '0'};

      context.IMI._applyPolicyDefaults(features);

      assert.deepEqual(features, {securedconnection: '0'});
    });

    test('an insecure policy omitting realtimemessaging is still rejected', () => {
      const {IMI} = loadIMI();

      const features = IMI._applyPolicyDefaults({securedconnection: '0'});

      assert.deepEqual(IMI._resolveBrokerPolicy(features, {ws: '1884'}), {
        secure: false,
        port: SECURE_BROKER_PORT,
      });
    });

    test('an insecure policy is rejected loudly and latched', () => {
      const context = loadIMI();
      const imiconnect = context.IMI.IMIconnect;

      const error = imiconnect._rejectInsecurePolicy();

      assert.isTrue(imiconnect.isInsecurePolicy);
      assert.strictEqual(error.code, context.IMI.ICErrorCodes.InsecureConnection.code);
      assert.calledOnceWithExactly(context.console.error, 'IMIconnect:', error.description);
    });
  });

  describe('session teardown on policy rejection', () => {
    function messagingInstance(context) {
      const messaging = context.IMI.ICMessaging.getInstance();
      messaging.messagecallback = {
        onConnectionStatusChanged: sinon.stub(),
        onMessageReceived: sinon.stub(),
      };
      messaging.connectionStatus = context.IMI.ICConnectionStatus.Connecting;

      return messaging;
    }

    // The connected path writes to storage that only exists after a full startup();
    // every status transition under test happens before that write.
    function broadcast(messaging, type) {
      captureThrow(() => messaging._onBroadcastReceived({detail: {type}}));
    }

    test('a connection still being opened is torn down, not left running', () => {
      const context = loadIMI();
      const messaging = messagingInstance(context);

      messaging._abortInsecureSession();

      assert.strictEqual(messaging.connectionStatus, context.IMI.ICConnectionStatus.Error);
      assert.isTrue(messaging.isDisconnected);
      assert.calledOnceWithExactly(
        messaging.messagecallback.onConnectionStatusChanged,
        context.IMI.ICConnectionStatus.Error
      );
    });

    test('a late ConnectionEstablished cannot revive a rejected session', () => {
      const context = loadIMI();
      const messaging = messagingInstance(context);
      context.IMI.IMIconnect.isInsecurePolicy = true;

      broadcast(messaging, context.IMI.EventType.ConnectionEstablished);

      assert.strictEqual(messaging.connectionStatus, context.IMI.ICConnectionStatus.Error);
      assert.isTrue(messaging.isDisconnected);
    });

    test('ConnectionEstablished still connects under a secure policy', () => {
      const context = loadIMI();
      const messaging = messagingInstance(context);
      context.IMI.IMIconnect.isInsecurePolicy = false;

      broadcast(messaging, context.IMI.EventType.ConnectionEstablished);

      assert.strictEqual(messaging.connectionStatus, context.IMI.ICConnectionStatus.Connected);
    });
  });

  describe('IMIconnect._assertSecureTransport', () => {
    test('allows a secure page under a secure policy', () => {
      const imiconnect = loadIMI({protocol: 'https:'}).IMI.IMIconnect;

      assert.isUndefined(captureThrow(() => imiconnect._assertSecureTransport()));
    });

    test.each([
      ['an http page', {protocol: 'http:'}, false],
      ['a policy that disabled secured connections', {protocol: 'https:'}, true],
    ])('rejects %s at connect time', (name, page, insecurePolicy) => {
      const context = loadIMI(page);
      const imiconnect = context.IMI.IMIconnect;
      imiconnect.isInsecurePolicy = insecurePolicy;

      const thrown = captureThrow(() => imiconnect._assertSecureTransport());

      assert.isDefined(thrown);
      assert.strictEqual(thrown.code, context.IMI.ICErrorCodes.InsecureConnection.code);
      assert.isString(thrown.description);
    });
  });

  describe('IMIconnect._assertSecureEndpoints', () => {
    const secureConfig = () => ({
      apis: {
        authdomain: 'https://rtm.example.com/rtmsAPI',
        safariRegisterURL: 'https://rtm.example.com/apnpweb/',
      },
      sw: {config: {serverUrl: 'https://rtm.example.com'}},
    });

    test('accepts an all-https configuration', () => {
      const imiconnect = loadIMI().IMI.IMIconnect;

      assert.isUndefined(captureThrow(() => imiconnect._assertSecureEndpoints(secureConfig())));
    });

    test('accepts a configuration that omits the optional endpoints', () => {
      const imiconnect = loadIMI().IMI.IMIconnect;

      assert.isUndefined(
        captureThrow(() =>
          imiconnect._assertSecureEndpoints({apis: {authdomain: 'https://rtm.example.com/rtmsAPI'}})
        )
      );
    });

    test.each([
      ['authdomain', (config) => { config.apis.authdomain = 'http://rtm.example.com/rtmsAPI'; }],
      ['safariRegisterURL', (config) => { config.apis.safariRegisterURL = 'http://rtm.example.com/apnpweb/'; }],
      ['sw serverUrl', (config) => { config.sw.config.serverUrl = 'http://rtm.example.com'; }],
      ['missing authdomain', (config) => { delete config.apis.authdomain; }],
    ])('rejects a plaintext %s', (name, makeInsecure) => {
      const context = loadIMI();
      const config = secureConfig();
      makeInsecure(config);

      const thrown = captureThrow(() => context.IMI.IMIconnect._assertSecureEndpoints(config));

      assert.isDefined(thrown);
      assert.strictEqual(thrown.code, context.IMI.ICErrorCodes.InsecureConnection.code);
    });
  });

  describe('Paho MQTT client URIs', () => {
    test('builds a wss URI from host and port', () => {
      const {Paho} = loadPaho();

      const client = new Paho.MQTT.Client('broker.example.com', SECURE_BROKER_PORT, 'client-id');

      assert.strictEqual(client._getURI(), 'wss://broker.example.com:8884/mqtt');
    });

    test('accepts a wss URI', () => {
      const {Paho} = loadPaho();

      const client = new Paho.MQTT.Client('wss://broker.example.com:8884/mqtt', 'client-id');

      assert.strictEqual(client._getURI(), 'wss://broker.example.com:8884/mqtt');
    });

    test('rejects a ws URI', () => {
      const {Paho} = loadPaho();

      assert.throws(() => new Paho.MQTT.Client('ws://broker.example.com:1884/mqtt', 'client-id'));
    });

    test('rejects ws hosts passed to connect', () => {
      const {Paho} = loadPaho();
      const client = new Paho.MQTT.Client('broker.example.com', SECURE_BROKER_PORT, 'client-id');

      assert.throws(() => client.connect({hosts: ['ws://broker.example.com:1884/mqtt']}));
    });

    test('opens the socket over wss', () => {
      const {Paho, openedUrls} = loadPaho();
      const client = new Paho.MQTT.Client('broker.example.com', SECURE_BROKER_PORT, 'client-id');

      client.connect({onFailure() {}});

      assert.deepEqual(openedUrls, ['wss://broker.example.com:8884/mqtt']);
    });
  });

  // Belt and braces: the fallbacks were deleted, not disabled, so no plaintext
  // transport literal or plaintext broker port should exist in the shipped source.
  describe('no plaintext transport remains in the sources', () => {
    test.each([
      ['src/IMIClient.js', IMI_SOURCE],
      ['src/mqttws31.js', PAHO_SOURCE],
      ['sw/sw.js', SW_SOURCE],
    ])('%s', (name, source) => {
      assert.notMatch(source, /["'`]ws:\/\//);
      assert.notMatch(source, /\b1884\b/);
      assert.notMatch(source, /\bisSSL\b/);
      assert.notMatch(source, /\buseSSL\b/);
    });
  });
});
