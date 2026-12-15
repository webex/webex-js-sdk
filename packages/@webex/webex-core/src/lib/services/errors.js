/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Create the fallback error for an unknown named service.
 * @param {string} name Service name.
 * @returns {Error}
 */
export function createUnknownServiceError(name) {
  return new Error(`service-interceptor: '${name}' is not a known service`);
}
