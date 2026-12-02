/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Resolves with the reason a promise rejected, or fails the test if it resolved.
 * Use it when several properties of the rejection need their own assertions.
 * @param {Promise} promise
 * @returns {Promise<any>}
 */
export default async function rejectionOf(promise: Promise<unknown>): Promise<any> {
  try {
    await promise;
  } catch (reason) {
    return reason;
  }

  throw new Error('Expected the promise to reject, but it resolved');
}
