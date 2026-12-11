/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/* eslint-disable import/prefer-default-export */

/**
 * Finds a header regardless of the caller's letter case.
 * @param {Object} headers
 * @param {string} name lowercase header name
 * @returns {string|undefined} the caller's spelling of the header, if present
 */
export function findHeader(headers: Record<string, unknown>, name: string): string | undefined {
  return Object.keys(headers).find((key) => key.toLowerCase() === name);
}
