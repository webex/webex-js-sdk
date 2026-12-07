/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */
import {isFunction, isString} from 'lodash';

const TELEMETRY_SERVICES = ['metrics', 'unifiedtelemetry'];

/**
 * @param {*} name Logical service name.
 * @returns {boolean} Whether the destination transports SDK telemetry.
 */
function isTelemetryService(name) {
  return isString(name) && TELEMETRY_SERVICES.includes(name.trim().toLowerCase());
}

/**
 * Keep diagnostic suppression local to telemetry delivery and its credential work.
 * @param {Object} webex SDK instance.
 * @param {Object} options Request or lookup options.
 * @returns {Object|undefined} Internal context, with no headers or token material.
 */
export function clientMetricsContext(webex, options = {}) {
  const names = [options.service, options.api, options.name];
  if (options.$skipClientMetrics === true || names.some(isTelemetryService)) {
    return {$skipClientMetrics: true};
  }
  const directUrl = options.uri || options.url;
  const resolved = directUrl && webex.internal.services?.getServiceFromUrl?.(directUrl)?.name;
  if (isTelemetryService(resolved)) return {$skipClientMetrics: true};

  return undefined;
}

/**
 * Observe best-effort diagnostic failures without recursively reporting their failure.
 * @param {Object} webex SDK instance.
 * @param {string} eventName Diagnostic name.
 * @param {Object} properties Existing diagnostic payload.
 * @param {Object} context Request-scoped suppression context.
 * @returns {void}
 */
export function reportClientMetric(webex, eventName, properties, context) {
  if (context?.$skipClientMetrics) return;
  const {metrics} = webex.internal;
  if (!isFunction(metrics?.submitClientMetrics)) return;
  const warn = () => webex.logger.warn('client metrics: diagnostic submission failed');
  try {
    Promise.resolve(metrics.submitClientMetrics(eventName, properties)).catch(warn);
  } catch {
    warn();
  }
}
