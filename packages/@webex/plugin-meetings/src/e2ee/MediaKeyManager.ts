/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/* eslint-disable no-bitwise */

import {MediaType} from '@webex/internal-media-core';

import LoggerProxy from '../common/logs/logger-proxy';
import BEHAVIORAL_METRICS from '../metrics/constants';
import Metrics from '../metrics';
import type {E2eeKey, SframeParams} from './types';

const SFRAME_MEDIA_TYPES = [
  MediaType.AudioMain,
  MediaType.VideoMain,
  MediaType.VideoSlides,
  MediaType.AudioSlides,
] as const;

type SFrameMediaType = (typeof SFRAME_MEDIA_TYPES)[number];
type KeyIdSetsByMediaType = Record<SFrameMediaType, Set<bigint>>;
type KeyIdSetName = 'pending_unknown_key_ids' | 'observed_key_id_bases' | 'decryption_key_ids';

/** The subset of the MultistreamRoapMediaConnection SFrame API used by this manager. */
interface SFrameMediaConnection {
  setEncryptionKey(mediaType: MediaType, key: CryptoKey, keyId: number | bigint): Promise<void>;
  addDecryptionKey(mediaType: MediaType, key: CryptoKey, keyId: number | bigint): Promise<void>;
  removeDecryptionKey(keyId: number | bigint): Promise<void>;
  on(
    event: 'sframe-unknown-key-id',
    listener: (mediaType: MediaType, keyId: number | bigint) => void
  ): void;
  off(
    event: 'sframe-unknown-key-id',
    listener: (mediaType: MediaType, keyId: number | bigint) => void
  ): void;
}

interface StoredKeyInfo extends E2eeKey {
  /** The SFrame encryption key ID for this key and each media type. */
  encryptionKeyIds: Map<MediaType, bigint>;
  /** Key IDs observed from unknown-key events, with their epoch bits updated for this key. */
  decryptionKeyIds: KeyIdSetsByMediaType;
  cryptoKey: CryptoKey;
}

/**
 * Each media type needs a distinct SFrame key ID, so each one gets its own SFrame context ID in the
 * high bits of the key ID.
 */
const SFRAME_CONTEXT_IDS = new Map<SFrameMediaType, number>([
  [MediaType.AudioMain, 0],
  [MediaType.VideoMain, 1],
  [MediaType.VideoSlides, 2],
  [MediaType.AudioSlides, 3],
]);

export const MAX_OBSERVED_KEY_IDS_PER_MEDIA_TYPE = 1024;

/**
 * Creates an empty key ID set for each supported media type.
 * @returns {Map<MediaType, Set<bigint>>}
 */
const createKeyIdSetsByMediaType = (): KeyIdSetsByMediaType => ({
  [MediaType.AudioMain]: new Set<bigint>(),
  [MediaType.VideoMain]: new Set<bigint>(),
  [MediaType.VideoSlides]: new Set<bigint>(),
  [MediaType.AudioSlides]: new Set<bigint>(),
});

/** Applies MLS SFrame keys to the currently active multistream media connection. */
export default class MediaKeyManager {
  private connection?: SFrameMediaConnection;

  private epochBits?: number;

  private activeEpoch?: number;

  private keysByEpoch = new Map<number, StoredKeyInfo>();

  private observedKeyIdBases = createKeyIdSetsByMediaType();

  private pendingUnknownKeyIds = createKeyIdSetsByMediaType();

  private keyIdLimitMetricSent = false;

  /**
   * Handles unknown key ID events from the media connection.
   * @param {MediaType} mediaType
   * @param {number | bigint} keyId
   * @returns {void}
   */
  private unknownKeyIdListener = (mediaType: MediaType, keyId: number | bigint): void => {
    this.handleUnknownKeyId(mediaType as SFrameMediaType, keyId);
  };

  private pendingKeys: E2eeKey[] = [];

  private purgedBefore = 0;

  private sessionGeneration = 0;

  private operations: Promise<void> = Promise.resolve();

  /**
   * @param {SFrameMediaConnection | undefined} connection
   * @returns {void}
   */
  setConnection(connection?: SFrameMediaConnection): void {
    const previousConnection = this.connection;

    if (previousConnection && previousConnection !== connection) {
      this.connection?.off('sframe-unknown-key-id', this.unknownKeyIdListener);
    }

    this.connection = connection;

    if (!connection) {
      return;
    }

    if (previousConnection !== connection) {
      connection.on('sframe-unknown-key-id', this.unknownKeyIdListener);
    }

    this.keysByEpoch.forEach((keyInfo) => this.addDecryptionKey(keyInfo, connection));

    if (this.activeEpoch !== undefined) {
      const keyInfo = this.keysByEpoch.get(this.activeEpoch);

      if (keyInfo) {
        this.setEncryptionKey(keyInfo, connection);
      }
    }
  }

  /**
   * @param {SframeParams} sframe
   * @param {E2eeKey} key
   * @returns {void}
   */
  handleJoinSuccess(sframe: SframeParams, key: E2eeKey): void {
    LoggerProxy.logger.info(
      `e2ee: MediaKeyManager --> join success with key for epoch ${key.epoch}, epochBits ${sframe.epochBits}, cipherSuite=${sframe.cipherSuite}`
    );
    this.epochBits = sframe.epochBits;
    SFRAME_MEDIA_TYPES.forEach((mediaType) => {
      this.pendingUnknownKeyIds[mediaType].forEach((keyId) =>
        this.rememberUnknownKeyId(mediaType, keyId)
      );
      this.pendingUnknownKeyIds[mediaType].clear();
    });

    // MLS does not report useKey for the join epoch, because the joining client already uses it.
    if (this.activeEpoch === undefined && key.epoch >= this.purgedBefore) {
      this.activeEpoch = key.epoch;
    }

    // todo: set cipher suite if changed, it has to be done before setting any keys
    this.storeKey(key);
    this.pendingKeys.forEach((pendingKey) => this.storeKey(pendingKey));
    this.pendingKeys = [];
  }

  /**
   * @param {E2eeKey} key
   * @returns {void}
   */
  handleNewKey(key: E2eeKey): void {
    if (this.epochBits === undefined) {
      this.pendingKeys.push(key);

      return;
    }

    this.storeKey(key);
  }

  /**
   * Retains the sender and context portions of an unknown key ID for future MLS epochs.
   * @param {MediaType} mediaType
   * @param {number | bigint} keyId
   * @returns {void}
   */
  handleUnknownKeyId(mediaType: SFrameMediaType, keyId: number | bigint): void {
    let numericKeyId: bigint;

    if (typeof keyId === 'bigint') {
      numericKeyId = keyId;
    } else if (Number.isSafeInteger(keyId)) {
      numericKeyId = BigInt(keyId);
    } else {
      numericKeyId = BigInt(-1);
    }

    if (numericKeyId < BigInt(0)) {
      LoggerProxy.logger.warn('e2ee: MediaKeyManager --> ignoring invalid unknown SFrame key ID');

      return;
    }

    if (this.epochBits === undefined) {
      const pendingUnknownKeyIds = this.pendingUnknownKeyIds[mediaType];

      if (!this.addKeyId(pendingUnknownKeyIds, numericKeyId, 'pending_unknown_key_ids')) {
        pendingUnknownKeyIds.clear();
        LoggerProxy.logger.warn(
          'e2ee: MediaKeyManager --> too many pending unknown SFrame key IDs'
        );

        return;
      }

      return;
    }

    this.rememberUnknownKeyId(mediaType, numericKeyId);
    this.addUnknownKeyIdToDecryptionKeys(mediaType, numericKeyId);
  }

  /**
   * @param {MediaType} mediaType
   * @param {bigint} numericKeyId
   * @returns {void}
   */
  private rememberUnknownKeyId(mediaType: SFrameMediaType, numericKeyId: bigint): void {
    const {epochBits} = this;

    if (epochBits === undefined) {
      LoggerProxy.logger.warn('e2ee: MediaKeyManager --> ignoring invalid unknown SFrame key ID');

      return;
    }

    const epochMask = (BigInt(1) << BigInt(epochBits)) - BigInt(1);
    const baseKeyId = numericKeyId & ~epochMask;
    const observedKeyIdBases = this.observedKeyIdBases[mediaType];

    if (!this.addKeyId(observedKeyIdBases, baseKeyId, 'observed_key_id_bases')) {
      observedKeyIdBases.clear();
      LoggerProxy.logger.warn('e2ee: MediaKeyManager --> too many observed unknown SFrame key IDs');
    }
  }

  /**
   * Adds an observed key ID using the retained MLS key for its encoded epoch.
   * @param {MediaType} mediaType
   * @param {bigint} keyId
   * @returns {void}
   */
  private addUnknownKeyIdToDecryptionKeys(mediaType: SFrameMediaType, keyId: bigint): void {
    const {epochBits} = this;

    if (epochBits === undefined) {
      return;
    }

    const epochMask = (BigInt(1) << BigInt(epochBits)) - BigInt(1);
    const keyEpochBits = keyId & epochMask;
    let matchingKeyInfo: StoredKeyInfo | undefined;

    this.keysByEpoch.forEach((keyInfo) => {
      if (
        (BigInt(keyInfo.epoch) & epochMask) === keyEpochBits &&
        (!matchingKeyInfo || keyInfo.epoch > matchingKeyInfo.epoch)
      ) {
        matchingKeyInfo = keyInfo;
      }
    });

    if (!matchingKeyInfo) {
      return;
    }

    const {connection} = this;
    const keyInfo = matchingKeyInfo;

    const decryptionKeyIds = keyInfo.decryptionKeyIds[mediaType];

    if (!this.addKeyId(decryptionKeyIds, keyId, 'decryption_key_ids')) {
      const [oldestDecryptionKeyId] = decryptionKeyIds;

      if (oldestDecryptionKeyId !== undefined) {
        decryptionKeyIds.delete(oldestDecryptionKeyId);

        if (connection) {
          this.enqueue(connection, (currentConnection) =>
            currentConnection.removeDecryptionKey(oldestDecryptionKeyId)
          );
        }
      }

      decryptionKeyIds.add(keyId);
      LoggerProxy.logger.warn(
        `e2ee: MediaKeyManager --> too many decryption key IDs for epoch ${keyInfo.epoch}, had to remove the oldest one`
      );
    }

    if (connection) {
      this.enqueue(connection, (currentConnection) =>
        currentConnection.addDecryptionKey(mediaType, keyInfo.cryptoKey, keyId)
      );
    }
  }

  /**
   * Adds a key ID once, unless the per-media-type collection has reached its limit. The limit-reached
   * metric is sent only for the first limit hit of this manager instance.
   * @param {Set<bigint>} keyIds
   * @param {bigint} keyId
   * @param {KeyIdSetName} keyIdSetName
   * @returns {boolean}
   */
  private addKeyId(keyIds: Set<bigint>, keyId: bigint, keyIdSetName: KeyIdSetName): boolean {
    if (keyIds.has(keyId)) {
      return true;
    }

    if (keyIds.size >= MAX_OBSERVED_KEY_IDS_PER_MEDIA_TYPE) {
      if (!this.keyIdLimitMetricSent) {
        this.keyIdLimitMetricSent = true;
        Metrics.sendBehavioralMetric(BEHAVIORAL_METRICS.E2EE_KEY_ID_LIMIT_REACHED, {
          key_id_set: keyIdSetName,
        });
      }

      return false;
    }

    keyIds.add(keyId);

    return true;
  }

  /**
   * @param {number} epoch
   * @returns {void}
   */
  handleUseKey(epoch: number): void {
    LoggerProxy.logger.info(
      `e2ee: MediaKeyManager --> use key for epoch ${epoch} (stored=${this.keysByEpoch.has(
        epoch
      )}, connection=${!!this.connection}, purgedBefore=${this.purgedBefore})`
    );

    if (epoch < this.purgedBefore) {
      return;
    }

    this.activeEpoch = epoch;
    const keyInfo = this.keysByEpoch.get(epoch);

    if (keyInfo && this.connection) {
      this.setEncryptionKey(keyInfo, this.connection);
    }
  }

  /**
   * @param {number} epoch
   * @returns {void}
   */
  handlePurgeBefore(epoch: number): void {
    LoggerProxy.logger.info(
      `e2ee: MediaKeyManager --> purge keys before epoch ${epoch} (purgedBefore=${this.purgedBefore})`
    );
    this.purgedBefore = Math.max(this.purgedBefore, epoch);

    if (this.activeEpoch !== undefined && this.activeEpoch < this.purgedBefore) {
      this.activeEpoch = undefined;
    }

    const purgedKeys: StoredKeyInfo[] = [];

    this.keysByEpoch.forEach((keyInfo, keyEpoch) => {
      if (keyEpoch < this.purgedBefore) {
        this.keysByEpoch.delete(keyEpoch);
        purgedKeys.push(keyInfo);
      }
    });

    const {connection, epochBits} = this;

    if (!connection || epochBits === undefined || purgedKeys.length === 0) {
      return;
    }

    // Key IDs only carry the low epoch bits, so only a retained epoch with the same low bits as a
    // purged one can share its IDs. removeDecryptionKey() removes by ID only, so such IDs are dropped
    // from the purged key's set first to keep the retained epoch's key installed.
    const epochModulus = 2 ** epochBits;

    this.keysByEpoch.forEach((retainedKey) => {
      purgedKeys.forEach((purgedKey) => {
        if (retainedKey.epoch % epochModulus === purgedKey.epoch % epochModulus) {
          MediaKeyManager.removeSharedKeyIds(purgedKey, retainedKey);
        }
      });
    });

    purgedKeys.forEach((keyInfo) => this.removeDecryptionKey(keyInfo, connection));
  }

  /**
   * Removes from `keyInfo` the decryption key IDs that `otherKeyInfo` also uses for the same media
   * type. This assumes that key IDs of different media types are never equal, because clients
   * encode the media type in the context bits of the key ID.
   * @param {StoredKeyInfo} keyInfo
   * @param {StoredKeyInfo} otherKeyInfo
   * @returns {void}
   */
  private static removeSharedKeyIds(keyInfo: StoredKeyInfo, otherKeyInfo: StoredKeyInfo): void {
    SFRAME_MEDIA_TYPES.forEach((mediaType) => {
      keyInfo.decryptionKeyIds[mediaType].forEach((keyId) => {
        if (otherKeyInfo.decryptionKeyIds[mediaType].has(keyId)) {
          keyInfo.decryptionKeyIds[mediaType].delete(keyId);
        }
      });
    });
  }

  /**
   * Clears the key state for an MLS session while preserving the media connection attachment.
   * @returns {void}
   */
  clear(): void {
    LoggerProxy.logger.info(`e2ee: MediaKeyManager --> clearing key state`);
    this.sessionGeneration += 1;

    const {connection} = this;

    if (connection) {
      this.keysByEpoch.forEach((keyInfo) => this.removeDecryptionKey(keyInfo, connection));
    }

    this.epochBits = undefined;
    this.activeEpoch = undefined;
    this.pendingKeys = [];
    SFRAME_MEDIA_TYPES.forEach((mediaType) => {
      this.pendingUnknownKeyIds[mediaType].clear();
      this.observedKeyIdBases[mediaType].clear();
    });
    this.purgedBefore = 0;
    this.keysByEpoch.clear();
  }

  /**
   * Imports and stores keys on the operations queue, in the order they were received. Otherwise imports could
   * finish out of order, and an older epoch sharing key IDs with a newer one (same low epoch bits)
   * could be stored last and installed over the newer key.
   * @param {E2eeKey} key
   * @returns {void}
   */
  private storeKey(key: E2eeKey): void {
    this.enqueueTask(() => this.importAndStoreKey(key));
  }

  /**
   * @param {E2eeKey} key
   * @returns {Promise<void>}
   */
  private async importAndStoreKey(key: E2eeKey): Promise<void> {
    if (key.epoch < this.purgedBefore) {
      return;
    }

    const {epochBits} = this;

    if (epochBits === undefined) {
      LoggerProxy.logger.warn('e2ee: MediaKeyManager --> cannot store a key before join success');

      return;
    }

    const epochValue = BigInt(key.epoch) % (BigInt(1) << BigInt(epochBits));
    const encryptionKeyIds = new Map<MediaType, bigint>();

    for (const [mediaType, contextId] of SFRAME_CONTEXT_IDS) {
      const keyId = MediaKeyManager.formKeyId(
        contextId,
        key.epoch,
        key.index,
        key.indexBits,
        epochBits
      );

      if (keyId === undefined) {
        return;
      }

      encryptionKeyIds.set(mediaType, BigInt(keyId));
    }

    const generation = this.sessionGeneration;

    // The native SFrame transform reads the raw base key bytes, so the key must be extractable.
    // WebCrypto does not allow extractable HKDF keys, so the key is imported as an HMAC key, which
    // accepts raw key material of any length. The hash only labels the key and is not used by SFrame.
    // Copying the key material also narrows its buffer type to ArrayBuffer, as BufferSource requires.
    try {
      const keyMaterial = key.baseKey.slice();

      const cryptoKey = await globalThis.crypto.subtle.importKey(
        'raw',
        keyMaterial,
        {name: 'HMAC', hash: 'SHA-512'},
        true,
        ['sign']
      );

      if (generation !== this.sessionGeneration || key.epoch < this.purgedBefore) {
        return;
      }

      // Create decryption key ids for this new epoch
      // from observed decryption key ids used in previous epochs
      const decryptionKeyIds = createKeyIdSetsByMediaType();

      SFRAME_MEDIA_TYPES.forEach((mediaType) => {
        this.observedKeyIdBases[mediaType].forEach((baseKeyId) =>
          decryptionKeyIds[mediaType].add(baseKeyId | epochValue)
        );
      });

      const storedKeyInfo: StoredKeyInfo = {...key, encryptionKeyIds, decryptionKeyIds, cryptoKey};

      this.keysByEpoch.set(key.epoch, storedKeyInfo);
      // TEMPORARY DEBUG: logs raw key material in hex; remove before merging
      // LoggerProxy.logger.info(
      //   `e2ee: MediaKeyManager --> epoch ${key.epoch} baseKey (hex): ${Array.from(
      //     key.baseKey,
      //     (byte) => byte.toString(16).padStart(2, '0')
      //   ).join('')}`
      // );
      LoggerProxy.logger.info(
        `e2ee: MediaKeyManager --> stored key for epoch ${key.epoch} (active=${
          this.activeEpoch === key.epoch
        }, connection=${!!this.connection})`
      );

      if (!this.connection) {
        return;
      }

      this.addDecryptionKey(storedKeyInfo, this.connection);

      if (this.activeEpoch === key.epoch) {
        this.setEncryptionKey(storedKeyInfo, this.connection);
      }
    } catch (error) {
      LoggerProxy.logger.error(
        `e2ee: MediaKeyManager --> failed to import epoch ${key.epoch} key: ${error}`
      );
    }
  }

  /**
   * Forms an SFrame key ID using MLSContext::form_key_id: low epoch bits, followed by sender ID,
   * followed by context ID.
   * @param {number} contextId
   * @param {number} epoch
   * @param {number} senderId
   * @param {number} senderBits
   * @param {number} epochBits
   * @returns {number | undefined}
   */
  private static formKeyId(
    contextId: number,
    epoch: number,
    senderId: number,
    senderBits: number,
    epochBits: number
  ): number | undefined {
    if (
      !Number.isSafeInteger(contextId) ||
      contextId < 0 ||
      !Number.isSafeInteger(epoch) ||
      epoch < 0 ||
      !Number.isSafeInteger(senderId) ||
      senderId < 0 ||
      !Number.isInteger(senderBits) ||
      senderBits < 0 ||
      senderBits > 53 ||
      !Number.isInteger(epochBits) ||
      epochBits < 0 ||
      epochBits > 53
    ) {
      LoggerProxy.logger.error('e2ee: MediaKeyManager --> invalid key ID inputs');

      return undefined;
    }

    const senderLimit = 2 ** senderBits;

    if (senderId >= senderLimit) {
      LoggerProxy.logger.error(
        `e2ee: MediaKeyManager --> sender ID ${senderId} exceeds ${senderBits} bits`
      );

      return undefined;
    }

    const epochModulus = 2 ** epochBits;
    const keyId =
      contextId * 2 ** (epochBits + senderBits) + senderId * epochModulus + (epoch % epochModulus);

    if (!Number.isSafeInteger(keyId)) {
      LoggerProxy.logger.error(
        'e2ee: MediaKeyManager --> key ID exceeds JavaScript safe integer range'
      );

      return undefined;
    }

    return keyId;
  }

  /**
   * @param {StoredKeyInfo} keyInfo
   * @param {SFrameMediaConnection} connection
   * @returns {void}
   */
  private addDecryptionKey(keyInfo: StoredKeyInfo, connection: SFrameMediaConnection): void {
    SFRAME_MEDIA_TYPES.forEach((mediaType) => {
      keyInfo.decryptionKeyIds[mediaType].forEach((keyId) => {
        this.enqueue(connection, (currentConnection) =>
          currentConnection.addDecryptionKey(mediaType, keyInfo.cryptoKey, keyId)
        );
      });
    });
  }

  /**
   * @param {StoredKeyInfo} keyInfo
   * @param {SFrameMediaConnection} connection
   * @returns {void}
   */
  private removeDecryptionKey(keyInfo: StoredKeyInfo, connection: SFrameMediaConnection): void {
    SFRAME_MEDIA_TYPES.forEach((mediaType) => {
      keyInfo.decryptionKeyIds[mediaType].forEach((keyId) => {
        this.enqueue(connection, (currentConnection) =>
          currentConnection.removeDecryptionKey(keyId)
        );
      });
    });
  }

  /**
   * @param {StoredKeyInfo} keyInfo
   * @param {SFrameMediaConnection} connection
   * @returns {void}
   */
  private setEncryptionKey(keyInfo: StoredKeyInfo, connection: SFrameMediaConnection): void {
    keyInfo.encryptionKeyIds.forEach((keyId, mediaType) => {
      this.enqueue(connection, (currentConnection) =>
        currentConnection.setEncryptionKey(mediaType, keyInfo.cryptoKey, keyId)
      );
    });
  }

  /**
   * Queues an operation on a connection. It is skipped if the connection was replaced or detached
   * before it runs.
   * @param {SFrameMediaConnection} connection
   * @param {Function} operation
   * @returns {void}
   */
  private enqueue(
    connection: SFrameMediaConnection,
    operation: (connection: SFrameMediaConnection) => Promise<void>
  ): void {
    this.enqueueTask(() => (this.connection === connection ? operation(connection) : undefined));
  }

  /**
   * Queues a task after all earlier ones. It is skipped if clear() was called after it was queued,
   * and a failing task does not stop later ones.
   * @param {Function} task
   * @returns {void}
   */
  private enqueueTask(task: () => Promise<void> | undefined): void {
    const generation = this.sessionGeneration;

    this.operations = this.operations
      .then(() => (generation === this.sessionGeneration ? task() : undefined))
      .catch((error) => {
        LoggerProxy.logger.warn(`e2ee: MediaKeyManager --> media key operation failed: ${error}`);
      });
  }
}
