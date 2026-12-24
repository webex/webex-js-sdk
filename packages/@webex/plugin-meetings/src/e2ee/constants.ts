/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/** LLM/Mercury events carrying MLS protocol messages, forwarded to the MLS engine. */
export const MEDIA_ENCRYPTION_MERCURY_EVENTS = [
  'event:media_encryption.leader_nominated',
  'event:media_encryption.welcome',
  'event:media_encryption.annotated_welcome',
  'event:media_encryption.multi_welcome',
  'event:media_encryption.group_update',
  'event:media_encryption.annotated_commit',
  'event:media_encryption.large_group_update',
  'event:media_encryption.use_key',
  'event:media_encryption.join_request',
  'event:media_encryption.leave_request',
  'event:media_encryption.join_failure',
  'event:media_encryption.leader_changed',
  'event:media_encryption.message_segment',
];

/** Webex service names resolved from the service catalog. */
export const MEDIA_ENCRYPTION_SERVICE = 'media-encryption';

/**
 * Media-encryption group URL fragment parameter (`#v4&prejoinFeatures=a:b`) and the feature value
 * meaning the service also delivers MLS events over regular mercury. Without that feature libe2ee
 * refuses to join until the LLM channel is connected.
 */
export const PREJOIN_FEATURES_KEY = 'prejoinFeatures';
export const REGULAR_MERCURY_EVENTS_FEATURE = 'regularMercuryEvents';

/** How long a join deferred until the LLM connects waits before failing. */
export const LLM_CONNECT_TIMEOUT_MS = 30000;

/** MLS roster device type identifying a backend media service. */
export const MEDIA_SERVICE_DEVICE_TYPE = 'MEDIA_SERVICE';

/* The WASM module that contains the libe2ee + mlspp libraries with a WebE2EE wrapper around them, required for joining MLS group for E2EE meetings.
 * The version is in the filename as it is important that JS-SDK implementation of MLS class matches the WASM module version.
 */
export const E2EE_WASM_ASSET = 'e2ee-0.0.1.wasm';

/** SFrame cipher suite configured on E2EE multistream media connections. */
export const DEFAULT_SFRAME_CIPHER_SUITE = 'AES_256_GCM_SHA512_128';

/** Locus join-request device capability advertising support for large (1K) E2EE meetings. */
export const E2EE_1K_SUPPORTED = 'E2EE_1K_SUPPORTED';
