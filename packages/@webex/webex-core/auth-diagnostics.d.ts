/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */

/** Attempt data supplied by a caller that opts into authentication diagnostics. */
export type AuthDiagnosticContext<LoginInfo> = {
  readonly correlationId: string;
  readonly preLoginId?: string;
  readonly loginInfo: Readonly<LoginInfo>;
  readonly oauthProvider?: string;
  readonly telemetryOptOut?: 'manual' | 'automatic';
  readonly markAsTestEvent?: boolean;
};
