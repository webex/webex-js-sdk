/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import {Interceptor} from '@webex/http-core';

// @ts-ignore - internal-plugin-llm types
import LLMChannel from '@webex/internal-plugin-llm';
import LoggerProxy from '../common/logs/logger-proxy';
import Meeting from '../meeting';
import {DATA_CHANNEL_AUTH_HEADER, MAX_RETRY, RETRY_INTERVAL, RETRY_KEY} from './constant';
import {isJwtTokenExpired} from './utils';

const retryCountMap = new Map();

/**
 * Returns the cancellation signal only for an LLM reassignment request.
 * @param {object} options Original request options.
 * @returns {AbortSignal | undefined} The registration's cancellation signal.
 */
function getRecoverySignal(options): AbortSignal | undefined {
  return options.isLlmReassignment === true ? options.signal : undefined;
}

/** @returns {DOMException} The error used when the caller cancels registration. */
function cancellationError() {
  return new DOMException('Data Channel registration cancelled', 'AbortError');
}

/**
 * Prevents cancelled recovery work from mutating the channel or reaching the transport.
 * @param {AbortSignal} [signal] The registration's cancellation signal.
 * @returns {void}
 */
function assertRequestActive(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw cancellationError();
  }
}

/**
 * Reads the refresh response and validates a recovery token before it is cached.
 * @param {object} body The token response body.
 * @param {AbortSignal} [signal] The registration's cancellation signal.
 * @returns {string} The refreshed token.
 */
function getRefreshedToken(body?: {datachannelToken?: string}, signal?: AbortSignal) {
  if (!body) {
    throw new Error('DataChannel token refresh returned no payload');
  }

  const {datachannelToken} = body;

  if (signal && (typeof datachannelToken !== 'string' || !datachannelToken.trim())) {
    throw new Error('DataChannel token refresh returned no token');
  }

  return datachannelToken;
}

/**
 * Waits for the auth retry delay or cancels it on teardown.
 * @param {AbortSignal} [signal] The registration's cancellation signal.
 * @returns {Promise<void>} Resolves when the delay elapses.
 */
function waitForRetry(signal?: AbortSignal) {
  assertRequestActive(signal);

  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    const onAbort = () => {
      clearTimeout(timer);
      reject(cancellationError());
    };
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, RETRY_INTERVAL);

    signal?.addEventListener('abort', onAbort, {once: true});
  });
}

interface HttpLikeError extends Error {
  statusCode?: number;
  original?: any;
}
/**
 * @class
 */
export default class DataChannelAuthTokenInterceptor extends Interceptor {
  private _refreshDataChannelToken: (requestUrl?: string, signal?: AbortSignal) => Promise<string>;
  private _isDataChannelTokenEnabled: () => Promise<boolean>;
  constructor(options) {
    super(options);

    this._refreshDataChannelToken = options.refreshDataChannelToken;
    this._isDataChannelTokenEnabled = options.isDataChannelTokenEnabled;
  }

  /**
   * @returns {DataChannelAuthTokenInterceptor}
   */
  static create() {
    // @ts-ignore
    return new DataChannelAuthTokenInterceptor({
      webex: this,

      isDataChannelTokenEnabled: async () => {
        // @ts-ignore
        return this.internal.llm.isDataChannelTokenEnabled();
      },

      // Route refresh by request URL:
      // 1) Find the LLM channel that matches the request URL
      // 2) If found, use its refresh handler
      // 3) If no channel matches, fall back to finding the meeting by locusUrl
      refreshDataChannelToken: async (requestUrl?: string, signal?: AbortSignal) => {
        assertRequestActive(signal);
        // @ts-ignore
        const channel = this.internal.llm.getChannelByDatachannelUrl(requestUrl);

        if (channel) {
          // Channel found - use its refresh handler
          const result = await channel.refreshDataChannelToken();
          assertRequestActive(signal);

          const datachannelToken = getRefreshedToken(result?.body, signal);
          channel.setDatachannelToken(datachannelToken);

          return datachannelToken;
        }

        // No channel found - fallback to finding meeting by matching datachannel URLs
        // @ts-ignore
        const allMeetings: Record<string, Meeting> = this.meetings?.getAllMeetings() || {};

        const meeting = Object.values(allMeetings).find((activeMeeting) => {
          const info = activeMeeting?.locusInfo?.info || {};

          return (
            (info.practiceSessionDatachannelUrl &&
              LLMChannel.matchesDatachannelRequestUrl(
                requestUrl,
                info.practiceSessionDatachannelUrl
              )) ||
            (info.datachannelUrl &&
              LLMChannel.matchesDatachannelRequestUrl(requestUrl, info.datachannelUrl))
          );
        });

        if (meeting) {
          const result = await meeting.refreshDataChannelToken();
          assertRequestActive(signal);

          const datachannelToken = getRefreshedToken(result?.body, signal);

          // Store token on the meeting's LLM channel if available
          meeting.setLLMChannelDataToken(datachannelToken);

          return datachannelToken;
        }

        throw new Error('No LLM channel or meeting found for request URL');
      },
    });
  }

  private getRetryKey(options) {
    if (!options[RETRY_KEY]) {
      options[RETRY_KEY] = `${Date.now()}-${Math.random()}`;
    }

    return options[RETRY_KEY];
  }

  // Helper function to get header value case insensitively
  private getHeader(headers: Record<string, string>, name: string) {
    const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());

    return key ? headers[key] : undefined;
  }

  /**
   * Refreshes the token for the channel identified by the original request URL.
   * @param {object} options Original request options.
   * @param {AbortSignal} [signal] The registration's cancellation signal.
   * @returns {Promise<string>} The refreshed token.
   */
  private async refreshRequestToken(options, signal?: AbortSignal) {
    const requestUrl = options.uri || options.url;

    if (!signal) return this._refreshDataChannelToken(requestUrl);
    assertRequestActive(signal);

    // Let recovery settle on abort even if the token request has not completed.
    let onAbort: () => void;
    const cancelled = new Promise<never>((_, reject) => {
      onAbort = () => reject(cancellationError());
      signal.addEventListener('abort', onAbort, {once: true});
    });
    const refresh = Promise.resolve().then(() => {
      assertRequestActive(signal);

      return this._refreshDataChannelToken(requestUrl, signal);
    });

    try {
      return await Promise.race([refresh, cancelled]);
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  /**
   * Intercepts outgoing requests and refreshes the Data-Channel-Auth-Token
   * if the current JWT token is expired before the request is sent.
   *
   * @param {Object} options - The original request options.
   * @returns {Promise<Object>} Updated request options with refreshed token if needed.
   */
  async onRequest(options) {
    const signal = getRecoverySignal(options);
    assertRequestActive(signal);
    const token = this.getHeader(options.headers, DATA_CHANNEL_AUTH_HEADER);
    const enabled = await this._isDataChannelTokenEnabled();
    assertRequestActive(signal);

    if (!token || !enabled) {
      return options;
    }

    if (isJwtTokenExpired(token)) {
      try {
        const newToken = await this.refreshRequestToken(options, signal);
        assertRequestActive(signal);
        options.headers[DATA_CHANNEL_AUTH_HEADER] = newToken;
      } catch (e) {
        // A cancelled registration must not fall back to sending the old token.
        assertRequestActive(signal);
        LoggerProxy.logger.warn(`DataChannelAuthTokenInterceptor: refresh failed: ${e.message}`);
      }
    }

    return options;
  }

  /**
   * Refresh and retry once when a data channel token receives a 401.
   * Legacy requests also retry a 403. The LLM recovery scheduler handles a reassignment 403.
   *
   * @param {Object} options
   * @param {Object} reason
   * @returns {Promise<HttpResponse>}
   */
  async onResponseError(options, reason) {
    const statusCode = reason?.statusCode;
    const canRefresh =
      statusCode === 401 || (statusCode === 403 && options.isLlmReassignment !== true);

    if (!canRefresh) {
      return Promise.reject(reason);
    }

    const token = this.getHeader(options.headers, DATA_CHANNEL_AUTH_HEADER);
    const enabled = await this._isDataChannelTokenEnabled();

    if (!token || !enabled) {
      return Promise.reject(reason);
    }

    assertRequestActive(getRecoverySignal(options));
    const key = this.getRetryKey(options);
    const retryCount = retryCountMap.get(key) || 0;

    if (retryCount >= MAX_RETRY) {
      LoggerProxy.logger.error(`data channel token refresh exceeded max retry (${MAX_RETRY})`);
      retryCountMap.delete(key);

      return Promise.reject(reason);
    }

    retryCountMap.set(key, retryCount + 1);

    return this.refreshTokenAndRetryWithDelay(options, reason);
  }

  /**
   * Retry the failed data channel request after a delay.
   * Refreshes the Data-Channel-Auth-Token and re-sends the original request.
   *
   * @param {Object} options - Original request options.
   * @param {HttpLikeError} [initialError] - The response that initiated the retry.
   * @returns {Promise<HttpResponse>} - Resolves on successful retry.
   */
  async refreshTokenAndRetryWithDelay(options, initialError?: HttpLikeError) {
    const signal = getRecoverySignal(options);
    const key = this.getRetryKey(options);
    const preserveRegistrationError =
      options.isLlmReassignment === true && initialError?.statusCode === 401;
    let resendStarted = false;

    try {
      await waitForRetry(signal);
      assertRequestActive(signal);
      const newToken = await this.refreshRequestToken(options, signal);
      assertRequestActive(signal);
      options.headers[DATA_CHANNEL_AUTH_HEADER] = newToken;

      resendStarted = true;

      // @ts-ignore
      return await this.webex.request(options);
    } catch (e) {
      assertRequestActive(signal);
      if (!resendStarted && preserveRegistrationError) {
        // A token endpoint error does not replace the original registration response.
        throw initialError;
      }
      const msg = e?.message || String(e);
      const err: HttpLikeError = new Error(`DataChannel token refresh failed: ${msg}`);
      err.statusCode = e?.statusCode;
      err.original = e;
      throw err;
    } finally {
      retryCountMap.delete(key);
    }
  }
}
