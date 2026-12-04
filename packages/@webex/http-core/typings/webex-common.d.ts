/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Types for the parts of @webex/common that http-core uses. That package ships JavaScript only;
 * this keeps http-core's strict type check meaningful at the boundary.
 */
declare module '@webex/common' {
  /** Base error that derives `message` from `parse()` and `name` from the constructor. */
  export class Exception extends Error {
    static defaultMessage: string;

    constructor(...args: any[]);
  }

  /** True for Node Buffers (and Buffer polyfills) from any realm. */
  export function isBuffer(value: unknown): value is Buffer;
}
