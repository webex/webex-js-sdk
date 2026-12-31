/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import {isNumber} from 'lodash';

/** Object of the same shape as web browser ProgressEvents. */
interface ProgressEvent {
  readonly loaded: number;
  readonly total: number;
  readonly lengthComputable: boolean;
}

/**
 * Object of the same shape as web browser ProgressEvents
 * @class ProgressEvent
 * @param {ProgressEvent} this the instance under construction
 * @param {integer} loaded
 * @param {integer} total
 * @returns {ProgressEvent}
 */
function ProgressEvent(this: ProgressEvent, loaded: number, total: number): void {
  Object.defineProperties(this, {
    loaded: {
      enumerable: true,
      value: loaded,
      writable: false,
    },
    total: {
      enumerable: true,
      value: total,
      writable: false,
    },
    lengthComputable: {
      enumerable: true,
      value:
        isNumber(loaded) &&
        !Number.isNaN(loaded) &&
        isNumber(total) &&
        !Number.isNaN(total) &&
        total > 0,
      writable: false,
    },
  });
}

/** `ProgressEvent` is called with `new`; this types it as a constructor for TypeScript callers. */
export default ProgressEvent as unknown as new (loaded: number, total: number) => ProgressEvent;
