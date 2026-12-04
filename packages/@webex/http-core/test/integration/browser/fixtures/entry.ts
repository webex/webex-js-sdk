/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Browser-harness entry (W04). Bundled twice by test/jest/browser-bundles.ts and exposed on
 * `window.HttpCore` so the Jest browser suites can call the published surface inside the page.
 */

import * as HttpCore from '@webex/http-core';

window.HttpCore = HttpCore;
