/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Report a startup authorization-code exchange checkpoint when metrics is ready.
 * @param {Object} webex - SDK instance.
 * @param {Object} config - Optional auth diagnostic metadata.
 * @param {Object} [response] - Safe outcome data for the exchange response.
 * @returns {Promise<void>}
 */
export default async function submitAuthorizationCodeGrantDiagnostic(webex, config, response) {
  try {
    if (!config?.correlationId || !config.loginInfo?.loginType) {
      return;
    }

    const metrics = webex.internal?.newMetrics;

    if (!metrics) {
      return;
    }

    const {correlationId, loginInfo, markAsTestEvent, oauthProvider, preLoginId, telemetryOptOut} =
      config;
    const {loginType, method, signInSignUpType} = loginInfo;
    const {statusCode, success} = response ?? {};
    const event = {
      name: response
        ? 'client.idbroker.exchange-token.response'
        : 'client.idbroker.exchange-token.request',
      options: {
        correlationId,
        diagnosticType: 'auth',
        triggeredTime: new Date().toISOString(),
        ...(preLoginId && {preLoginId}),
      },
      payload: {
        loginInfo: {loginType, method, signInSignUpType, grantType: 'authorization-code'},
        ...(oauthProvider && {oauthProvider}),
        ...(telemetryOptOut && {telemetryOptOut}),
        ...(markAsTestEvent && {eventData: {markAsTestEvent}}),
        ...(response && {success}),
        ...(success === false && {
          canProceed: false,
          errors: [
            {
              name: statusCode === 0 ? 'network-error' : 'service-api-error',
              category: statusCode === 0 ? 'network' : 'other',
              fatal: true,
              shownToUser: false,
              errorDescription: 'Authorization code exchange failed',
              ...(Number.isInteger(statusCode) &&
                statusCode >= 100 &&
                statusCode <= 599 && {
                  httpCode: statusCode,
                }),
            },
          ],
        }),
      },
    };

    if (!metrics.isReady) {
      // Keep the checkpoint time while the SDK finishes initialization.
      await new Promise((resolve) => webex.once('ready', resolve));
    }

    await metrics.submitClientEvent(event);
  } catch {
    // A diagnostic error must not affect authorization or SDK readiness.
  }
}
