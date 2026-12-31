/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Membrane-host entry (W07). Bundled by test/jest/browser-bundles.ts as `membrane-host.js` and
 * loaded instead of an http-core bundle when a session opens with `host: 'membrane'`. It exposes the
 * near-membrane sandbox factory, the open-source core of Salesforce Lightning Web Security, so the
 * suites can evaluate each http-core bundle inside a sandboxed realm.
 */

import createIframeVirtualEnvironment from '@locker/near-membrane-dom';

window.createVirtualEnvironment = createIframeVirtualEnvironment;
