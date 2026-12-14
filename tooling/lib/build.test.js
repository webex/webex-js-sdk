/*!
 * Copyright (c) 2015-2020 Cisco Systems, Inc. See LICENSE file.
 */

const {describe, it} = require('node:test');
const {EventEmitter} = require('events');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const sinon = require('sinon');
const {assert} = require('@webex/test-helper-chai');

const filename = path.join(__dirname, 'build.js');
const source = fs.readFileSync(filename, 'utf8');

function fixture(spawnError) {
  const child = new EventEmitter();

  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  let notifyStarted;
  const started = new Promise((resolve) => {
    notifyStarted = resolve;
  });
  const spawn = sinon.stub().callsFake(() => {
    notifyStarted();
    if (spawnError) throw spawnError;

    return child;
  });
  const exec = sinon.stub().resolves({stdout: 'fixture bridge output'});
  const writeFile = sinon.stub().resolves();
  const mocks = {
    child_process: {spawn},
    'fs-extra': {writeFile},
    '../lib/async': {
      exec,
      rimraf: sinon.stub().resolves(),
      glob: sinon.stub().resolves([]),
    },
    '../util/package': {},
  };
  const sandbox = {
    exports: {},
    require: (name) => (Object.hasOwn(mocks, name) ? mocks[name] : require(name)),
    process: {env: {NODE_ENV: 'production'}, platform: process.platform, cwd: () => '/fixture'},
    console: {log: sinon.stub()},
  };

  // Exercise the real module without deleting bundles or starting a child process.
  vm.runInNewContext(source, sandbox, {filename});

  return {buildSamples: sandbox.exports.buildSamples, child, started, spawn, exec, writeFile};
}

describe('sample build completion', () => {
  it('waits for webpack before building the bridge and writing the sample index', async () => {
    const {buildSamples, child, started, spawn, exec, writeFile} = fixture();
    const building = buildSamples();

    await started;
    assert.calledOnceWithExactly(spawn, 'webpack', ['--color', '--mode', 'production'], {
      stdio: 'pipe',
      shell: process.platform === 'win32',
    });
    assert.notCalled(exec);
    assert.notCalled(writeFile);

    child.emit('close', 0);
    await building;

    assert.calledOnceWithExactly(
      exec,
      'yarn workspace @webex/web-extension-bridge run build:samples'
    );
    assert.calledOnceWithExactly(writeFile, 'docs/samples/index.html', sinon.match.string);
  });

  for (const {description, spawnError, fail, expected} of [
    {
      description: 'a nonzero webpack exit',
      fail: (child) => child.emit('close', 2),
      expected: /webpack exited with code 2/,
    },
    {
      description: 'webpack termination by a signal',
      fail: (child) => child.emit('close', null, 'SIGTERM'),
      expected: /webpack terminated by SIGTERM/,
    },
    {
      description: 'an asynchronous spawn error followed by close',
      fail: (child) => {
        child.emit('error', new Error('fixture spawn failure'));
        child.emit('close', 0);
      },
      expected: /fixture spawn failure/,
    },
    {
      description: 'a synchronous spawn error',
      spawnError: new Error('fixture synchronous spawn failure'),
      expected: /fixture synchronous spawn failure/,
    },
  ]) {
    it(`rejects ${description} without continuing sample generation`, async () => {
      const {buildSamples, child, started, exec, writeFile} = fixture(spawnError);
      const rejected = assert.isRejected(buildSamples(), expected);

      await started;
      if (fail) fail(child);
      await rejected;

      assert.notCalled(exec);
      assert.notCalled(writeFile);
    });
  }
});
