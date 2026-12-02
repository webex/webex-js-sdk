/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Jest port (W03) of the retired Mocha suite's interceptor spec (deleted in W12).
 *
 * The test user is provisioned and removed explicitly with @webex/test-users, because
 * @webex/test-helper-test-users registers a Mocha `after` hook at import time. Creation keeps the
 * legacy helper's retry and `WEBEX_SCOPE` default; removal mirrors its cleanup.
 */

import {afterAll, beforeAll, describe, expect, it, jest} from '@jest/globals';
import '@webex/internal-plugin-device';

import WebexCore from '@webex/webex-core';
import retry from '@webex/test-helper-retry';
import {createTestUser, removeTestUser} from '@webex/test-users';
import type {TestUserObject} from '@webex/test-users';

const USER_LIFECYCLE_TIMEOUT_MS = 120000;

describe('http-core', () => {
  describe('interceptor', () => {
    let user: TestUserObject;
    let webex: WebexCore;

    beforeAll(async () => {
      if (!process.env.WEBEX_CLIENT_ID || !process.env.WEBEX_CLIENT_SECRET) {
        throw new Error('WEBEX_CLIENT_ID and WEBEX_CLIENT_SECRET must be defined');
      }

      user = await retry(() => createTestUser({scopes: process.env.WEBEX_SCOPE}));
      await new Promise((resolve) => {
        setTimeout(resolve, 3000);
      });
      webex = new WebexCore({credentials: user.token});
      await webex.internal.device.register();
      await webex.internal.services.waitForCatalog('postauth', 10);
    }, USER_LIFECYCLE_TIMEOUT_MS);

    afterAll(async () => {
      if (webex) {
        await webex.internal.device.unregister().catch((reason) => {
          console.warn('failed to unregister test device', reason);
        });
        await webex.credentials.invalidate();
      }

      if (!user) {
        return;
      }

      if (user.token && !user.token.authorization) {
        Reflect.deleteProperty(user, 'token');
      }

      await removeTestUser(user).catch((reason) => {
        console.warn('failed to delete test user', reason);
      });
    }, USER_LIFECYCLE_TIMEOUT_MS);

    describe('logOptions', () => {
      let originalFlag: string | undefined;

      beforeAll(() => {
        originalFlag = process.env.ENABLE_VERBOSE_NETWORK_LOGGING;
        process.env.ENABLE_VERBOSE_NETWORK_LOGGING = 'true';
      });

      afterAll(() => {
        // The legacy toggle assigned the string "false", which is truthy, so verbose logging stayed
        // on for the rest of the run. Restore the original value instead.
        if (originalFlag === undefined) {
          delete process.env.ENABLE_VERBOSE_NETWORK_LOGGING;
        } else {
          process.env.ENABLE_VERBOSE_NETWORK_LOGGING = originalFlag;
        }
      });

      it('calls logger plugin', async () => {
        // The logged options include the test user's Authorization header, so keep them out of
        // test output while still observing the call. Some interceptors resolve no webex logger and
        // fall back to console (src/lib/interceptor.ts), so silence that path as well.
        const info = jest.spyOn(webex.logger, 'info').mockImplementation(() => {});

        jest.spyOn(console, 'info').mockImplementation(() => {});

        await webex.request({
          service: 'hydra',
          resource: 'people/me',
        });

        expect(info).toHaveBeenCalled();
      });
    });
  });
});
