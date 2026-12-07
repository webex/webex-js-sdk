/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import {MediaType} from '@webex/internal-media-core';

import LoggerProxy from '../common/logs/logger-proxy';
import type {E2eeKey, SframeParams} from './types';

/** The subset of the MultistreamRoapMediaConnection SFrame API used by this controller. */
interface SFrameMediaConnection {
  setEncryptionKey(mediaType: MediaType, key: CryptoKey, keyId: number | bigint): Promise<void>;
  addDecryptionKey(mediaType: MediaType, key: CryptoKey, keyId: number | bigint): Promise<void>;
  removeDecryptionKey(keyId: number | bigint): Promise<void>;
}

interface StoredKey extends E2eeKey {
  /** The SFrame key ID of this key for each media type. */
  keyIds: Map<MediaType, number>;
  cryptoKey: CryptoKey;
}

/**
 * Each media type needs a distinct SFrame key ID, so each one gets its own SFrame context ID in the
 * high bits of the key ID.
 */
const SFRAME_CONTEXT_IDS = new Map<MediaType, number>([
  [MediaType.AudioMain, 0],
  [MediaType.VideoMain, 1],
  [MediaType.VideoSlides, 2],
  [MediaType.AudioSlides, 3],
]);

/** TEMPORARY: caps how many sender IDs are pre-installed per media type until roster indices are exposed. */
const MAX_OTHER_SENDER_ID_BITS = 10;

/** Applies MLS SFrame keys to the currently active multistream media connection. */
export default class MediaKeyController {
  private connection?: SFrameMediaConnection;

  private epochBits?: number;

  private activeEpoch?: number;

  private keys = new Map<number, StoredKey>();

  private pendingKeys: E2eeKey[] = [];

  private purgedBefore = 0;

  private sessionGeneration = 0;

  private operations: Promise<void> = Promise.resolve();

  /**
   * @param {SFrameMediaConnection | undefined} connection
   * @returns {void}
   */
  setConnection(connection?: SFrameMediaConnection): void {
    this.connection = connection;

    if (!connection) {
      return;
    }

    this.keys.forEach((key) => this.addDecryptionKey(key, connection));

    if (this.activeEpoch !== undefined) {
      const key = this.keys.get(this.activeEpoch);

      if (key) {
        this.setEncryptionKey(key, connection);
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
      `e2ee: MediaKeyController --> join success with key for epoch ${key.epoch}, epochBits ${sframe.epochBits}`
    );
    this.epochBits = sframe.epochBits;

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
   * @param {number} epoch
   * @returns {void}
   */
  handleUseKey(epoch: number): void {
    LoggerProxy.logger.info(
      `e2ee: MediaKeyController --> use key for epoch ${epoch} (stored=${this.keys.has(
        epoch
      )}, connection=${!!this.connection}, purgedBefore=${this.purgedBefore})`
    );

    if (epoch < this.purgedBefore) {
      return;
    }

    this.activeEpoch = epoch;
    const key = this.keys.get(epoch);

    if (key && this.connection) {
      this.setEncryptionKey(key, this.connection);
    }
  }

  /**
   * @param {number} epoch
   * @returns {void}
   */
  handlePurgeBefore(epoch: number): void {
    LoggerProxy.logger.info(
      `e2ee: MediaKeyController --> purge keys before epoch ${epoch} (purgedBefore=${this.purgedBefore})`
    );
    this.purgedBefore = Math.max(this.purgedBefore, epoch);

    if (this.activeEpoch !== undefined && this.activeEpoch < this.purgedBefore) {
      this.activeEpoch = undefined;
    }

    this.keys.forEach((key, keyEpoch) => {
      if (keyEpoch < epoch) {
        this.keys.delete(keyEpoch);

        if (this.connection) {
          this.removeDecryptionKey(key, this.connection);
        }
      }
    });
  }

  /**
   * Clears the key state for an MLS session while preserving the media connection attachment.
   * @returns {void}
   */
  clear(): void {
    LoggerProxy.logger.info(`e2ee: MediaKeyController --> clearing key state`);
    this.sessionGeneration += 1;

    const connection = this.connection;

    if (connection) {
      this.keys.forEach((key) => this.removeDecryptionKey(key, connection));
    }

    this.epochBits = undefined;
    this.activeEpoch = undefined;
    this.pendingKeys = [];
    this.purgedBefore = 0;
    this.keys.clear();
  }

  /**
   * @param {E2eeKey} key
   * @returns {Promise<void>}
   */
  private async storeKey(key: E2eeKey): Promise<void> {
    if (key.epoch < this.purgedBefore) {
      return;
    }

    const epochBits = this.epochBits;

    if (epochBits === undefined) {
      LoggerProxy.logger.warn(
        'e2ee: MediaKeyController --> cannot store a key before join success'
      );

      return;
    }

    const keyIds = new Map<MediaType, number>();

    for (const [mediaType, contextId] of SFRAME_CONTEXT_IDS) {
      const keyId = MediaKeyController.formKeyId(
        contextId,
        key.epoch,
        key.index,
        key.indexBits,
        epochBits
      );

      if (keyId === undefined) {
        return;
      }

      keyIds.set(mediaType, keyId);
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

      const storedKey: StoredKey = {...key, keyIds, cryptoKey};

      this.keys.set(key.epoch, storedKey);
      // TEMPORARY DEBUG: logs raw key material in hex; remove before merging
      LoggerProxy.logger.info(
        `e2ee: MediaKeyController --> epoch ${key.epoch} baseKey (hex): ${Array.from(
          key.baseKey,
          (byte) => byte.toString(16).padStart(2, '0')
        ).join('')}`
      );
      LoggerProxy.logger.info(
        `e2ee: MediaKeyController --> stored key for epoch ${key.epoch} (active=${
          this.activeEpoch === key.epoch
        }, connection=${!!this.connection})`
      );

      if (!this.connection) {
        return;
      }

      this.addDecryptionKey(storedKey, this.connection);

      if (this.activeEpoch === key.epoch) {
        this.setEncryptionKey(storedKey, this.connection);
      }
    } catch (error) {
      LoggerProxy.logger.error(
        `e2ee: MediaKeyController --> failed to import epoch ${key.epoch} key: ${error}`
      );
    }
  }

  /**
   * TEMPORARY: forms key IDs for every possible sender ID other than ours, because the IDs of the
   * other roster members are not known yet.
   * @param {E2eeKey} key
   * @returns {Map<MediaType, number[]>}
   */
  private formOtherKeyIds(key: E2eeKey): Map<MediaType, number[]> {
    const otherKeyIds = new Map<MediaType, number[]>();
    const {epochBits} = this;

    if (epochBits === undefined) {
      return otherKeyIds;
    }

    if (key.indexBits > MAX_OTHER_SENDER_ID_BITS) {
      LoggerProxy.logger.warn(
        `e2ee: MediaKeyController --> indexBits ${key.indexBits} exceeds ${MAX_OTHER_SENDER_ID_BITS}, not installing keys for other senders`
      );

      return otherKeyIds;
    }

    SFRAME_CONTEXT_IDS.forEach((contextId, mediaType) => {
      const ids: number[] = [];

      for (let senderId = 0; senderId < 2 ** key.indexBits; senderId += 1) {
        if (senderId !== key.index) {
          const keyId = MediaKeyController.formKeyId(
            contextId,
            key.epoch,
            senderId,
            key.indexBits,
            epochBits
          );

          if (keyId !== undefined) {
            ids.push(keyId);
          }
        }
      }

      otherKeyIds.set(mediaType, ids);
    });

    return otherKeyIds;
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
      LoggerProxy.logger.error('e2ee: MediaKeyController --> invalid key ID inputs');

      return undefined;
    }

    const senderLimit = 2 ** senderBits;

    if (senderId >= senderLimit) {
      LoggerProxy.logger.error(
        `e2ee: MediaKeyController --> sender ID ${senderId} exceeds ${senderBits} bits`
      );

      return undefined;
    }

    const epochModulus = 2 ** epochBits;
    const keyId =
      contextId * 2 ** (epochBits + senderBits) + senderId * epochModulus + (epoch % epochModulus);

    if (!Number.isSafeInteger(keyId)) {
      LoggerProxy.logger.error(
        'e2ee: MediaKeyController --> key ID exceeds JavaScript safe integer range'
      );

      return undefined;
    }

    return keyId;
  }

  /**
   * @param {StoredKey} key
   * @param {SFrameMediaConnection} connection
   * @returns {void}
   */
  private addDecryptionKey(key: StoredKey, connection: SFrameMediaConnection): void {
    key.keyIds.forEach((keyId, mediaType) => {
      this.enqueue(connection, (currentConnection) =>
        currentConnection.addDecryptionKey(mediaType, key.cryptoKey, keyId)
      );
    });

    this.formOtherKeyIds(key).forEach((keyIds, mediaType) => {
      keyIds.forEach((keyId) => {
        this.enqueue(connection, (currentConnection) =>
          currentConnection.addDecryptionKey(mediaType, key.cryptoKey, keyId)
        );
      });
    });
  }

  /**
   * @param {StoredKey} key
   * @param {SFrameMediaConnection} connection
   * @returns {void}
   */
  private removeDecryptionKey(key: StoredKey, connection: SFrameMediaConnection): void {
    key.keyIds.forEach((keyId) => {
      this.enqueue(connection, (currentConnection) => currentConnection.removeDecryptionKey(keyId));
    });

    this.formOtherKeyIds(key).forEach((keyIds) => {
      keyIds.forEach((keyId) => {
        this.enqueue(connection, (currentConnection) =>
          currentConnection.removeDecryptionKey(keyId)
        );
      });
    });
  }

  /**
   * @param {StoredKey} key
   * @param {SFrameMediaConnection} connection
   * @returns {void}
   */
  private setEncryptionKey(key: StoredKey, connection: SFrameMediaConnection): void {
    key.keyIds.forEach((keyId, mediaType) => {
      this.enqueue(connection, (currentConnection) =>
        currentConnection.setEncryptionKey(mediaType, key.cryptoKey, keyId)
      );
    });
  }

  /**
   * @param {SFrameMediaConnection} connection
   * @param {(connection: SFrameMediaConnection) => Promise<void>} operation
   * @returns {void}
   */
  private enqueue(
    connection: SFrameMediaConnection,
    operation: (connection: SFrameMediaConnection) => Promise<void>
  ): void {
    const generation = this.sessionGeneration;

    this.operations = this.operations
      .then(() => {
        if (generation !== this.sessionGeneration || this.connection !== connection) {
          return;
        }

        return operation(connection);
      })
      .catch((error) => {
        LoggerProxy.logger.warn(
          `e2ee: MediaKeyController --> media key operation failed: ${error}`
        );
      });
  }
}
