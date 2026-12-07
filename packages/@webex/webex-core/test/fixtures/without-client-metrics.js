/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */
import sinon from 'sinon';

/**
 * Isolate service-discovery fixtures from background client metrics for their lifetime.
 * Catalog/active-ID mutations can remove the metrics route while a batch is pending.
 * A failed metrics lookup then emits another metric and keeps Node alive indefinitely.
 * Do not restore this stub after a test: the discarded fixture still owns async work.
 * @param {Object} webex SDK fixture whose telemetry is outside the test's scope.
 * @returns {Object} The same fixture, with an inspectable metrics stub.
 */
export default function withoutClientMetrics(webex) {
  sinon.stub(webex.internal.metrics, 'submitClientMetrics').resolves();

  return webex;
}
