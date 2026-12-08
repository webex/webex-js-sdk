import {isString} from 'lodash';

// Metrics for service catalog
const METRICS = {
  JS_SDK_SERVICE_NOT_FOUND: 'JS_SDK_SERVICE_NOT_FOUND',
};

/**
 * Reports a missing service without queuing another metric when telemetry routing fails.
 * @param {Object} webex SDK instance.
 * @param {string} name Missing service name.
 * @returns {void}
 */
export function reportServiceNotFound(webex, name) {
  if (isString(name) && /^(metrics|unifiedtelemetry)$/i.test(name.trim())) {
    return;
  }

  webex.internal.metrics.submitClientMetrics(METRICS.JS_SDK_SERVICE_NOT_FOUND, {
    fields: {service_name: name},
  });
}

export default METRICS;
