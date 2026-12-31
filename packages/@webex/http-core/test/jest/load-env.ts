/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

// Loads the workspace `.env` and `.env.default` exactly as the legacy Mocha runner did
// (packages/legacy/tools mocha.constants.ts requires the same module).
import '@webex/env-config-legacy';
