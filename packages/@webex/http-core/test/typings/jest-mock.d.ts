/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import type {FunctionLike, UnknownFunction} from 'jest-mock';

/**
 * jest-mock 30 types `mockResolvedValue` and its siblings through `OverloadedReturnType`, which the
 * workspace's TypeScript 4.9 cannot evaluate, so every value is typed `never`. These overloads type
 * them from the mocked function's own return type instead. Remove this file once the workspace
 * TypeScript is 5.x.
 */
declare module 'jest-mock' {
  interface MockInstance<T extends FunctionLike = UnknownFunction> {
    mockResolvedValue(value: Awaited<ReturnType<T>>): this;
    mockResolvedValueOnce(value: Awaited<ReturnType<T>>): this;
    mockRejectedValue(value: unknown): this;
    mockRejectedValueOnce(value: unknown): this;
  }
}
