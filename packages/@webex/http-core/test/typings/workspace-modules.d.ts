/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Types for the JavaScript-only workspace packages the http-core tests import. Each declares only
 * the members the tests use, as their sources document them. This file has no top-level import, so
 * these are ambient module declarations rather than augmentations.
 */

declare module '@webex/env-config-legacy';

declare module '@webex/test-helper-make-local-url' {
  /**
   * `http://localhost:<FIXTURE_PORT><resource>` in Node (or with `full`); `/fixtures<resource>` in a
   * browser.
   */
  export default function makeLocalUrl(resource: string, options?: {full?: boolean}): string;
}

declare module '@webex/test-helper-retry' {
  /** Calls `fn` until it resolves, backing off between attempts. */
  export default function retry<T>(fn: () => T | Promise<T>): Promise<T>;
}

declare module '@webex/test-users' {
  export interface AccessTokenObject {
    access_token: string;
    expires_in: number;
    token_type: string;
    refresh_token?: string;
    refresh_token_expires_in?: number;
    expires?: string;
    refresh_token_expires?: string;
    authorization?: string;
  }

  export interface TestUserObject {
    id: string;
    email: string;
    emailAddress: string;
    displayName: string;
    password: string;
    orgId: string;
    token?: AccessTokenObject;
  }

  export function createTestUser(options?: {scopes?: string}): Promise<TestUserObject>;
  export function removeTestUser(user: TestUserObject): Promise<unknown>;
}

declare module '@webex/webex-core' {
  /** The members of a WebexCore instance that the interceptor integration suite uses. */
  export default class WebexCore {
    constructor(attributes: {credentials?: unknown});

    credentials: {invalidate(): Promise<unknown>};

    internal: {
      device: {register(): Promise<unknown>; unregister(): Promise<unknown>};
      services: {waitForCatalog(serviceGroup: string, timeout?: number): Promise<unknown>};
    };

    logger: {info(...args: unknown[]): void};

    request(options: {service: string; resource: string}): Promise<unknown>;
  }
}

declare module '@webex/webex-core/src/interceptors/webex-tracking-id' {
  const WebexTrackingIdInterceptor: {create(): import('@webex/http-core').Interceptor};

  export default WebexTrackingIdInterceptor;
}

declare module '@webex/webex-core/src/interceptors/webex-user-agent' {
  const WebexUserAgentInterceptor: {create(): import('@webex/http-core').Interceptor};

  export default WebexUserAgentInterceptor;
}
