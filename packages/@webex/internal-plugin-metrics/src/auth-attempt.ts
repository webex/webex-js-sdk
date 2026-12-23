/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */

import type {ClientEvent} from '@webex/event-dictionary-ts';

type LoginInfo = NonNullable<ClientEvent['loginInfo']>;

export type AuthAttemptData = Readonly<{
  activeCorrelationId: string;
  signInSignUpType: NonNullable<LoginInfo['signInSignUpType']>;
  method?: LoginInfo['method'];
  oauthProvider?: ClientEvent['oauthProvider'];
  sendAuthAnalyzerEvents?: boolean;
}>;

export type AuthAttemptPatch = Partial<
  Pick<AuthAttemptData, 'signInSignUpType' | 'method' | 'oauthProvider'>
>;

/**
 * Copy the supported attempt data.
 * @param {AuthAttemptData} data - The attempt data to copy.
 * @returns {AuthAttemptData} The frozen snapshot.
 */
function createSnapshot(data: AuthAttemptData): AuthAttemptData {
  const {activeCorrelationId, signInSignUpType, method, oauthProvider, sendAuthAnalyzerEvents} =
    data;

  return Object.freeze({
    activeCorrelationId,
    signInSignUpType,
    ...(method !== undefined && {method}),
    ...(method === 'social' && oauthProvider !== undefined && {oauthProvider}),
    ...(sendAuthAnalyzerEvents !== undefined && {sendAuthAnalyzerEvents}),
  });
}

/** Stores one authentication attempt for an SDK instance. */
export default class AuthAttempt {
  private current?: AuthAttemptData;

  /**
   * Replace the active attempt.
   * @param {AuthAttemptData} data - Data for the new attempt.
   * @returns {AuthAttemptData} The new snapshot.
   */
  begin(data: AuthAttemptData): AuthAttemptData {
    this.current = createSnapshot(data);

    return this.current;
  }

  /**
   * Read the active attempt.
   * @returns {AuthAttemptData | undefined} The current snapshot if an attempt is active.
   */
  snapshot(): AuthAttemptData | undefined {
    return this.current;
  }

  /**
   * Change the metadata for the matching attempt.
   * @param {string} id - The expected correlation ID.
   * @param {AuthAttemptPatch} patch - The fields to change.
   * @returns {AuthAttemptData | undefined} The snapshot if the ID matches.
   */
  update(id: string, patch: AuthAttemptPatch): AuthAttemptData | undefined {
    const {current} = this;

    if (!current || current.activeCorrelationId !== id) {
      return undefined;
    }

    const next = createSnapshot({
      ...current,
      signInSignUpType: patch.signInSignUpType ?? current.signInSignUpType,
      method: Object.prototype.hasOwnProperty.call(patch, 'method') ? patch.method : current.method,
      oauthProvider: Object.prototype.hasOwnProperty.call(patch, 'oauthProvider')
        ? patch.oauthProvider
        : current.oauthProvider,
    });

    if (
      next.signInSignUpType === current.signInSignUpType &&
      next.method === current.method &&
      next.oauthProvider === current.oauthProvider
    ) {
      return current;
    }

    this.current = next;

    return next;
  }

  /**
   * Clear the matching attempt and return its snapshot.
   * @param {string} id - The expected correlation ID.
   * @returns {AuthAttemptData | undefined} The cleared snapshot if the ID matches.
   */
  take(id: string): AuthAttemptData | undefined {
    const {current} = this;

    if (!current || current.activeCorrelationId !== id) {
      return undefined;
    }

    this.current = undefined;

    return current;
  }
}
