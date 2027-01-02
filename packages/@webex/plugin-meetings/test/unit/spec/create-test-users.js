/* eslint-env mocha */
import {assert} from '@webex/test-helper-chai';
import sinon from 'sinon';

const testUser = require('@webex/test-helper-test-users');
const testUsers = require('@webex/test-users');
const createTestUsers = require('../../utils/create-test-users');

const EXTRA_SCOPES = 'meeting:schedules_read meeting:schedules_write';

// Test credentials are synthetic. These tests never contact CIG or Identity.
describe('meeting test-user scope provisioning', () => {
  const envKeys = [
    'IDENTITY_BASE_URL',
    'WEBEX_SITE',
    'WEBEX_TEST_USERS_ORG_ADMIN_AUTHORIZATION',
    'WEBEX_TEST_USERS_ORG_ADMIN_USER',
    'WEBEX_TEST_USERS_ORG_ADMIN_PASSWORD',
  ];
  let originalEnv;
  let user;
  let options;
  let create;
  let login;
  let preferredSite;

  beforeEach(() => {
    originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    envKeys.forEach((key) => {
      delete process.env[key];
    });
    process.env.IDENTITY_BASE_URL = 'https://identity.example.com';
    user = {
      id: 'fixture-user',
      emailAddress: 'fixture@example.com',
      password: 'fixture-password',
      token: {authorization: 'Bearer initial-fixture-token'},
    };
    options = {
      count: 1,
      config: {
        scope: 'spark:kms',
        clientId: 'fixture-client',
        clientSecret: 'fixture-secret',
        orgId: 'fixture-org',
        webexSite: 'fixture.webex.com',
        orgAdminAuthorization: 'Bearer fixture-admin',
        licenseIds: ['fixture-license'],
      },
    };
    create = sinon.stub(testUser, 'create').resolves([user]);
    preferredSite = sinon.stub(testUsers, 'setPreferredSite').resolves();
    login = sinon.stub(testUsers, 'loginTestUser').resolves({
      authorization: 'Bearer refreshed-fixture-token',
      scope: `spark:kms meeting:preferences_read ${EXTRA_SCOPES}`,
    });
  });

  afterEach(() => {
    sinon.restore();
    envKeys.forEach((key) => {
      if (originalEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnv[key];
    });
  });

  it('requests scheduling scopes only after site provisioning', async () => {
    options.config.postProvisionScopes = EXTRA_SCOPES;
    await createTestUsers(options);

    assert.equal(create.firstCall.args[0].config.scope, 'spark:kms meeting:preferences_read');
    assert.callOrder(create, preferredSite, login);
    assert.calledOnceWithExactly(login, {
      clientId: 'fixture-client',
      clientSecret: 'fixture-secret',
      cigServiceUrl: undefined,
      email: 'fixture@example.com',
      password: 'fixture-password',
      orgId: 'fixture-org',
      scopes: `spark:kms meeting:preferences_read ${EXTRA_SCOPES}`,
    });
    assert.equal(user.token.authorization, 'Bearer refreshed-fixture-token');
  });

  it('leaves scheduling scopes out of ordinary meeting-user tokens', async () => {
    await createTestUsers(options);

    assert.equal(login.firstCall.args[0].scopes, 'spark:kms meeting:preferences_read');
  });

  it('reports a failed scheduling-scope login and preserves the cleanup token', async () => {
    options.config.postProvisionScopes = EXTRA_SCOPES;
    const originalToken = user.token;
    login.rejects(Object.assign(new Error('synthetic OAuth failure'), {statusCode: 502}));

    await assert.isRejected(
      createTestUsers(options),
      /Cannot obtain post-provisioning scopes.*meeting:schedules_write.*502/
    );

    assert.strictEqual(user.token, originalToken);
    assert.calledOnce(login);
  });

  it('rejects a downscoped token and preserves the cleanup token', async () => {
    options.config.postProvisionScopes = EXTRA_SCOPES;
    const originalToken = user.token;
    login.resolves({
      authorization: 'Bearer downscoped-fixture-token',
      scope: 'meeting:schedules_read',
    });

    await assert.isRejected(
      createTestUsers(options),
      'did not grant scopes: meeting:schedules_write'
    );

    assert.strictEqual(user.token, originalToken);
  });

  it('requires meeting-site provisioning before requesting extra scopes', async () => {
    options.config = {scope: 'spark:kms', postProvisionScopes: EXTRA_SCOPES};

    await assert.isRejected(
      createTestUsers(options),
      'Post-provisioning scopes require meeting-site provisioning'
    );

    assert.notCalled(create);
    assert.notCalled(login);
  });
});
