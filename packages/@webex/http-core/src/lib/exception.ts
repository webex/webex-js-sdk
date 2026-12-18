/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import {Exception as CommonException} from '@webex/common';

/**
 * The `@webex/common` error base that `HttpError` extends. Its constructor sets `message` from the
 * instance's or the class's `parse()`, falling back to `defaultMessage`, and `name` from the
 * constructor. Typed here because `@webex/common` ships no declarations, so http-core's published
 * declarations must not import it.
 */
export interface ExceptionConstructor {
  new (...args: unknown[]): Error;
  readonly prototype: Error;
  defaultMessage: string;
}

const Exception: ExceptionConstructor = CommonException;

export default Exception;
