/*
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */
import 'jsdom-global/register';
/* eslint-disable no-bitwise */
import {assert} from '@webex/test-helper-chai';
import {MediaType} from '@webex/internal-media-core';
import sinon from 'sinon';
import Metrics from '@webex/plugin-meetings/src/metrics';
import BEHAVIORAL_METRICS from '@webex/plugin-meetings/src/metrics/constants';
import MediaKeyManager, {
  MAX_OBSERVED_KEY_IDS_PER_MEDIA_TYPE,
} from '@webex/plugin-meetings/src/e2ee/MediaKeyManager';
import type {E2eeKey, SframeParams} from '@webex/plugin-meetings/src/e2ee/types';
import testUtils from '../../../utils/testUtils';

describe('plugin-meetings', () => {
  describe('MediaKeyManager', () => {
    const EPOCH_BITS = 4;
    const EPOCH_MODULUS = 2 ** EPOCH_BITS;
    const SENDER_BITS = 16;
    const KEY_INDEX_BITS = 8;
    const RADIX = 2;
    const BYTE_MASK = 0xff;
    const CIPHER_SUITE_ID = 0;
    const AUDIO_MAIN_CONTEXT_ID = 0;
    const VIDEO_MAIN_CONTEXT_ID = 1;
    const VIDEO_SLIDES_CONTEXT_ID = 2;
    const AUDIO_SLIDES_CONTEXT_ID = 3;
    const JOIN_EPOCH = 1;
    const NEXT_EPOCH = 2;
    const LATER_EPOCH = 3;
    const JOIN_EPOCH_AFTER_WRAP = JOIN_EPOCH + EPOCH_MODULUS;
    const EPOCH_BEFORE_PURGE = 4;
    const PURGE_BOUNDARY_EPOCH = 5;
    const PURGE_WATERMARK_EPOCH = 6;
    const LOWER_PURGE_REQUEST_EPOCH = 5;
    const HIGH_PURGE_WATERMARK_EPOCH = 10;
    const DEFAULT_SENDER_ID = 1;
    const SECOND_SENDER_ID = 2;
    const THIRD_SENDER_ID = 3;
    const ENCRYPTION_SENDER_ID = 7;
    const NUMBER_KEY_SENDER_ID = 12;
    const PRESERVED_SENDER_ID = 42;
    const UNMATCHED_SENDER_ID = 11;
    const AUDIO_SENDER_ID = 8;
    const VIDEO_SENDER_ID = 9;
    const OTHER_MEDIA_SENDER_ID = 20;
    const OTHER_EPOCH_SENDER_ID = 21;
    const CLEAR_QUEUE_SENDER_ID = 4;
    const IMMEDIATE_UNKNOWN_SENDER_ID = 13;
    const INVALID_NEGATIVE_KEY_ID = -1;
    const INVALID_FRACTIONAL_KEY_ID = 1.5;
    const INVALID_UNSAFE_KEY_ID = Number.MAX_SAFE_INTEGER + 1;
    const PENDING_OVERFLOW_SENDER_ID = MAX_OBSERVED_KEY_IDS_PER_MEDIA_TYPE + 1;
    const OVERFLOW_SENDER_ID = MAX_OBSERVED_KEY_IDS_PER_MEDIA_TYPE + 1;
    const POST_PURGE_KEY_EPOCH = 7;
    const EXPECTED_RETAINED_KEY_ID_COUNT = 2;
    const EXPECTED_SINGLE_KEY_ID_COUNT = 1;
    const MEDIA_TYPES = [
      MediaType.AudioMain,
      MediaType.VideoMain,
      MediaType.VideoSlides,
      MediaType.AudioSlides,
    ];
    const CONTEXT_IDS = new Map([
      [MediaType.AudioMain, AUDIO_MAIN_CONTEXT_ID],
      [MediaType.VideoMain, VIDEO_MAIN_CONTEXT_ID],
      [MediaType.VideoSlides, VIDEO_SLIDES_CONTEXT_ID],
      [MediaType.AudioSlides, AUDIO_SLIDES_CONTEXT_ID],
    ]);
    const SFRAME_PARAMS: SframeParams = {cipherSuite: CIPHER_SUITE_ID, epochBits: EPOCH_BITS};

    let manager: MediaKeyManager;
    let importKeyStub: sinon.SinonStub;
    let sendBehavioralMetricStub: sinon.SinonStub;
    let cryptoDescriptor: PropertyDescriptor | undefined;

    const makeKey = (
      epoch: number,
      index = DEFAULT_SENDER_ID,
      indexBits = KEY_INDEX_BITS
    ): E2eeKey => ({
      epoch,
      baseKey: new Uint8Array([epoch & BYTE_MASK, index & BYTE_MASK]),
      index,
      indexBits,
      canEncrypt: true,
    });

    const makeConnection = () => {
      const listeners: Record<string, (mediaType: MediaType, keyId: number | bigint) => void> = {};
      const connection: any = {
        on: sinon.spy((event, listener) => {
          listeners[event] = listener;
        }),
        off: sinon.spy((event) => {
          delete listeners[event];
        }),
        setEncryptionKey: sinon.stub().resolves(),
        addDecryptionKey: sinon.stub().resolves(),
        removeDecryptionKey: sinon.stub().resolves(),
      };

      return {
        connection,
        emitUnknownKeyId: (mediaType: MediaType, keyId: number | bigint) =>
          listeners['sframe-unknown-key-id']?.(mediaType, keyId),
      };
    };

    const encodeKeyId = (
      mediaType: MediaType,
      senderId: number,
      epoch: number,
      epochBits = EPOCH_BITS,
      senderBits = SENDER_BITS
    ): bigint => {
      const contextId = CONTEXT_IDS.get(mediaType);

      if (contextId === undefined) {
        throw new Error(`No SFrame context ID for media type ${mediaType}`);
      }

      const epochModulus = BigInt(RADIX ** epochBits);

      return (
        (BigInt(contextId) << BigInt(epochBits + senderBits)) +
        (BigInt(senderId) << BigInt(epochBits)) +
        (BigInt(epoch) % epochModulus)
      );
    };

    const settle = async (): Promise<void> => {
      await testUtils.flushPromises();
      await (manager as any).operations;
    };

    const join = async (key = makeKey(JOIN_EPOCH)): Promise<void> => {
      manager.handleJoinSuccess(SFRAME_PARAMS, key);
      await settle();
    };

    const keyIdsAdded = (connection: any): bigint[] =>
      connection.addDecryptionKey.getCalls().map((call) => BigInt(call.args[2]));

    const assertEncryptionKeysSet = (
      connection: any,
      epoch: number,
      senderId: number,
      senderBits = KEY_INDEX_BITS
    ): void => {
      const calls = connection.setEncryptionKey.getCalls();

      assert.lengthOf(calls, MEDIA_TYPES.length);
      MEDIA_TYPES.forEach((mediaType) => {
        assert.calledWithExactly(
          connection.setEncryptionKey,
          mediaType,
          sinon.match({id: epoch & BYTE_MASK}),
          encodeKeyId(mediaType, senderId, epoch, EPOCH_BITS, senderBits)
        );
      });
    };

    const assertDecryptionKeyAdded = (
      connection: any,
      mediaType: MediaType,
      keyEpoch: number,
      senderId: number,
      encodedEpoch: number
    ): void => {
      assert.calledWithExactly(
        connection.addDecryptionKey,
        mediaType,
        sinon.match({id: keyEpoch & BYTE_MASK}),
        encodeKeyId(mediaType, senderId, encodedEpoch)
      );
    };

    beforeEach(() => {
      manager = new MediaKeyManager();
      sendBehavioralMetricStub = sinon.stub(Metrics, 'sendBehavioralMetric');
      cryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
      importKeyStub = sinon.stub().callsFake(
        async (_format, keyMaterial) =>
          ({
            id: keyMaterial[0],
          } as CryptoKey)
      );
      Object.defineProperty(globalThis, 'crypto', {
        configurable: true,
        value: {subtle: {importKey: importKeyStub}},
      });
    });

    afterEach(() => {
      sinon.restore();

      if (cryptoDescriptor) {
        Object.defineProperty(globalThis, 'crypto', cryptoDescriptor);
      } else {
        delete (globalThis as any).crypto;
      }
    });

    it('registers the unknown-key listener when a connection is attached', () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);

      assert.calledOnceWithExactly(connection.on, 'sframe-unknown-key-id', sinon.match.func);
    });

    it('does not register the listener again for the same connection', () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      manager.setConnection(connection);

      assert.calledOnceWithExactly(connection.on, 'sframe-unknown-key-id', sinon.match.func);
      assert.notCalled(connection.off);
    });

    it('removes the listener from the previous connection when replacing it', () => {
      const first = makeConnection();
      const second = makeConnection();

      manager.setConnection(first.connection);
      manager.setConnection(second.connection);

      assert.calledOnceWithExactly(
        first.connection.off,
        'sframe-unknown-key-id',
        second.connection.on.firstCall.args[1]
      );
      assert.calledOnceWithExactly(
        second.connection.on,
        'sframe-unknown-key-id',
        first.connection.off.firstCall.args[1]
      );
      assert.strictEqual(
        first.connection.off.firstCall.args[1],
        second.connection.on.firstCall.args[1]
      );
    });

    it('removes the listener when detaching the connection', () => {
      const {connection, emitUnknownKeyId} = makeConnection();

      manager.setConnection(connection);
      manager.setConnection(undefined);
      emitUnknownKeyId(
        MediaType.AudioMain,
        encodeKeyId(MediaType.AudioMain, SECOND_SENDER_ID, JOIN_EPOCH)
      );

      assert.calledOnceWithExactly(
        connection.off,
        'sframe-unknown-key-id',
        connection.on.firstCall.args[1]
      );
      assert.notCalled(connection.addDecryptionKey);
    });

    it('restores retained decryption keys and the active encryption key on attachment', async () => {
      const id = encodeKeyId(MediaType.AudioMain, PRESERVED_SENDER_ID, JOIN_EPOCH);

      manager.handleUnknownKeyId(MediaType.AudioMain, id);
      await join(makeKey(JOIN_EPOCH));
      manager.handleNewKey(makeKey(NEXT_EPOCH));
      await settle();
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await settle();

      assertDecryptionKeyAdded(
        connection,
        MediaType.AudioMain,
        JOIN_EPOCH,
        PRESERVED_SENDER_ID,
        JOIN_EPOCH
      );
      assertDecryptionKeyAdded(
        connection,
        MediaType.AudioMain,
        NEXT_EPOCH,
        PRESERVED_SENDER_ID,
        NEXT_EPOCH
      );
      assert.lengthOf(keyIdsAdded(connection), EXPECTED_RETAINED_KEY_ID_COUNT);
      assertEncryptionKeysSet(connection, JOIN_EPOCH, DEFAULT_SENDER_ID);
    });

    it('queues new MLS keys received before join success', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      manager.handleNewKey(makeKey(NEXT_EPOCH));
      await settle();
      assert.notCalled(connection.setEncryptionKey);

      await join(makeKey(JOIN_EPOCH));

      assertEncryptionKeysSet(connection, JOIN_EPOCH, DEFAULT_SENDER_ID);

      connection.setEncryptionKey.resetHistory();
      manager.handleUseKey(NEXT_EPOCH);
      await settle();

      assertEncryptionKeysSet(connection, NEXT_EPOCH, DEFAULT_SENDER_ID);
    });

    it('uses the join epoch as active when no active epoch exists', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(LATER_EPOCH));

      assertEncryptionKeysSet(connection, LATER_EPOCH, DEFAULT_SENDER_ID);
    });

    it('does not activate a join key below the purge watermark', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      manager.handlePurgeBefore(PURGE_BOUNDARY_EPOCH);
      await join(makeKey(EPOCH_BEFORE_PURGE));

      assert.notCalled(connection.setEncryptionKey);
      assert.notCalled(connection.addDecryptionKey);
    });

    it('forms one encryption key ID per supported media type', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(LATER_EPOCH, ENCRYPTION_SENDER_ID, KEY_INDEX_BITS));

      assertEncryptionKeysSet(connection, LATER_EPOCH, ENCRYPTION_SENDER_ID, KEY_INDEX_BITS);
    });

    it('stores a key without applying it when detached, then applies it after attachment', async () => {
      await join(makeKey(JOIN_EPOCH));
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await settle();

      assertEncryptionKeysSet(connection, JOIN_EPOCH, DEFAULT_SENDER_ID);
    });

    it('ignores a key whose epoch has already been purged', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      manager.handlePurgeBefore(PURGE_BOUNDARY_EPOCH);
      await join(makeKey(EPOCH_BEFORE_PURGE));

      assert.notCalled(connection.addDecryptionKey);
      assert.notCalled(connection.setEncryptionKey);
    });

    it('ignores a key if WebCrypto import fails', async () => {
      const {connection} = makeConnection();

      importKeyStub.rejects(new Error('import failed'));
      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));

      assert.notCalled(connection.addDecryptionKey);
      assert.notCalled(connection.setEncryptionKey);
    });

    it('retains an unknown key ID received before join success', async () => {
      const {connection, emitUnknownKeyId} = makeConnection();

      manager.setConnection(connection);
      const receivedId = encodeKeyId(
        MediaType.AudioMain,
        PRESERVED_SENDER_ID,
        POST_PURGE_KEY_EPOCH
      );
      emitUnknownKeyId(MediaType.AudioMain, receivedId);
      await join(makeKey(NEXT_EPOCH));

      assertDecryptionKeyAdded(
        connection,
        MediaType.AudioMain,
        NEXT_EPOCH,
        PRESERVED_SENDER_ID,
        NEXT_EPOCH
      );
    });

    it('accepts valid number and bigint IDs and deduplicates equivalent pending IDs', async () => {
      const {connection} = makeConnection();
      const numericId = Number(encodeKeyId(MediaType.AudioMain, NUMBER_KEY_SENDER_ID, JOIN_EPOCH));

      manager.handleUnknownKeyId(MediaType.AudioMain, numericId);
      manager.handleUnknownKeyId(MediaType.AudioMain, BigInt(numericId));
      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));

      assert.lengthOf(keyIdsAdded(connection), EXPECTED_SINGLE_KEY_ID_COUNT);
      assert.include(keyIdsAdded(connection), BigInt(numericId));
      assertDecryptionKeyAdded(
        connection,
        MediaType.AudioMain,
        JOIN_EPOCH,
        NUMBER_KEY_SENDER_ID,
        JOIN_EPOCH
      );
    });

    it('ignores negative, fractional, and unsafe number key IDs', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));
      connection.addDecryptionKey.resetHistory();
      manager.handleUnknownKeyId(MediaType.AudioMain, INVALID_NEGATIVE_KEY_ID);
      manager.handleUnknownKeyId(MediaType.AudioMain, INVALID_FRACTIONAL_KEY_ID);
      manager.handleUnknownKeyId(MediaType.AudioMain, INVALID_UNSAFE_KEY_ID);
      await settle();

      assert.notCalled(connection.addDecryptionKey);
    });

    it('preserves sender and context bits while replacing epoch bits for a later MLS key', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));
      const originalId = encodeKeyId(MediaType.VideoSlides, PRESERVED_SENDER_ID, JOIN_EPOCH);
      manager.handleUnknownKeyId(MediaType.VideoSlides, originalId);
      manager.handleNewKey(makeKey(NEXT_EPOCH));
      await settle();

      assertDecryptionKeyAdded(
        connection,
        MediaType.VideoSlides,
        NEXT_EPOCH,
        PRESERVED_SENDER_ID,
        NEXT_EPOCH
      );
    });

    it('adds an unknown ID immediately when its encoded epoch matches a retained key', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(LATER_EPOCH));
      connection.addDecryptionKey.resetHistory();
      const unknownId = encodeKeyId(MediaType.AudioMain, IMMEDIATE_UNKNOWN_SENDER_ID, LATER_EPOCH);
      manager.handleUnknownKeyId(MediaType.AudioMain, unknownId);
      await settle();

      assertDecryptionKeyAdded(
        connection,
        MediaType.AudioMain,
        LATER_EPOCH,
        IMMEDIATE_UNKNOWN_SENDER_ID,
        LATER_EPOCH
      );
    });

    it('does not add an unmatched unknown ID immediately but uses its base for a future key', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));
      connection.addDecryptionKey.resetHistory();
      manager.handleUnknownKeyId(
        MediaType.AudioMain,
        encodeKeyId(MediaType.AudioMain, UNMATCHED_SENDER_ID, NEXT_EPOCH)
      );
      await settle();
      assert.notCalled(connection.addDecryptionKey);

      manager.handleNewKey(makeKey(LATER_EPOCH));
      await settle();

      assertDecryptionKeyAdded(
        connection,
        MediaType.AudioMain,
        LATER_EPOCH,
        UNMATCHED_SENDER_ID,
        LATER_EPOCH
      );
    });

    it('uses the newest retained epoch when encoded epoch bits collide', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));
      manager.handleNewKey(makeKey(JOIN_EPOCH_AFTER_WRAP));
      await settle();
      connection.addDecryptionKey.resetHistory();
      manager.handleUnknownKeyId(
        MediaType.AudioMain,
        encodeKeyId(MediaType.AudioMain, DEFAULT_SENDER_ID, JOIN_EPOCH)
      );
      await settle();

      assert.calledOnceWithExactly(
        connection.addDecryptionKey,
        MediaType.AudioMain,
        sinon.match({id: JOIN_EPOCH_AFTER_WRAP & BYTE_MASK}),
        encodeKeyId(MediaType.AudioMain, DEFAULT_SENDER_ID, JOIN_EPOCH)
      );
    });

    it('keeps unknown IDs isolated by media type', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));
      connection.addDecryptionKey.resetHistory();
      manager.handleUnknownKeyId(
        MediaType.AudioMain,
        encodeKeyId(MediaType.AudioMain, AUDIO_SENDER_ID, JOIN_EPOCH)
      );
      manager.handleUnknownKeyId(
        MediaType.VideoMain,
        encodeKeyId(MediaType.VideoMain, VIDEO_SENDER_ID, JOIN_EPOCH)
      );
      manager.handleNewKey(makeKey(NEXT_EPOCH));
      await settle();

      assertDecryptionKeyAdded(
        connection,
        MediaType.AudioMain,
        NEXT_EPOCH,
        AUDIO_SENDER_ID,
        NEXT_EPOCH
      );
      assertDecryptionKeyAdded(
        connection,
        MediaType.VideoMain,
        NEXT_EPOCH,
        VIDEO_SENDER_ID,
        NEXT_EPOCH
      );
      assert.isFalse(
        connection.addDecryptionKey
          .getCalls()
          .some(
            (call) =>
              call.args[0] === MediaType.AudioMain &&
              BigInt(call.args[2]) === encodeKeyId(MediaType.VideoMain, VIDEO_SENDER_ID, NEXT_EPOCH)
          )
      );
    });

    it('evicts only the oldest decryption ID when the per-media epoch set reaches its limit', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));
      const firstId = encodeKeyId(MediaType.AudioMain, DEFAULT_SENDER_ID, JOIN_EPOCH);

      for (
        let senderId = DEFAULT_SENDER_ID;
        senderId <= MAX_OBSERVED_KEY_IDS_PER_MEDIA_TYPE;
        senderId += 1
      ) {
        manager.handleUnknownKeyId(
          MediaType.AudioMain,
          encodeKeyId(MediaType.AudioMain, senderId, JOIN_EPOCH)
        );
      }

      const overflowId = encodeKeyId(MediaType.AudioMain, OVERFLOW_SENDER_ID, JOIN_EPOCH);
      manager.handleUnknownKeyId(MediaType.AudioMain, overflowId);
      await settle();

      assert.calledOnceWithExactly(connection.removeDecryptionKey, firstId);
      assertDecryptionKeyAdded(
        connection,
        MediaType.AudioMain,
        JOIN_EPOCH,
        OVERFLOW_SENDER_ID,
        JOIN_EPOCH
      );
      assert.include(
        keyIdsAdded(connection),
        encodeKeyId(MediaType.AudioMain, SECOND_SENDER_ID, JOIN_EPOCH)
      );
      assertDecryptionKeyAdded(
        connection,
        MediaType.AudioMain,
        JOIN_EPOCH,
        SECOND_SENDER_ID,
        JOIN_EPOCH
      );
      // both the observed bases and the decryption IDs hit their limit, but only the first one is reported
      assert.calledOnceWithExactly(
        sendBehavioralMetricStub,
        BEHAVIORAL_METRICS.E2EE_KEY_ID_LIMIT_REACHED,
        {key_id_set: 'observed_key_id_bases'}
      );
    });

    it('keeps IDs in other media types and epochs when one set reaches capacity', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));
      manager.handleNewKey(makeKey(NEXT_EPOCH));
      await settle();
      const otherMediaId = encodeKeyId(MediaType.VideoMain, OTHER_MEDIA_SENDER_ID, NEXT_EPOCH);
      const otherEpochId = encodeKeyId(MediaType.AudioMain, OTHER_EPOCH_SENDER_ID, NEXT_EPOCH);
      manager.handleUnknownKeyId(MediaType.VideoMain, otherMediaId);
      manager.handleUnknownKeyId(MediaType.AudioMain, otherEpochId);

      for (
        let senderId = DEFAULT_SENDER_ID;
        senderId <= MAX_OBSERVED_KEY_IDS_PER_MEDIA_TYPE;
        senderId += 1
      ) {
        manager.handleUnknownKeyId(
          MediaType.AudioMain,
          encodeKeyId(MediaType.AudioMain, senderId, JOIN_EPOCH)
        );
      }

      const overflowId = encodeKeyId(MediaType.AudioMain, OVERFLOW_SENDER_ID, JOIN_EPOCH);
      manager.handleUnknownKeyId(MediaType.AudioMain, overflowId);
      await settle();

      assert.isFalse(
        connection.removeDecryptionKey
          .getCalls()
          .some((call) => BigInt(call.args[0]) === otherMediaId)
      );
      assertDecryptionKeyAdded(
        connection,
        MediaType.VideoMain,
        NEXT_EPOCH,
        OTHER_MEDIA_SENDER_ID,
        NEXT_EPOCH
      );
      assertDecryptionKeyAdded(
        connection,
        MediaType.AudioMain,
        NEXT_EPOCH,
        OTHER_EPOCH_SENDER_ID,
        NEXT_EPOCH
      );
      assertDecryptionKeyAdded(
        connection,
        MediaType.AudioMain,
        JOIN_EPOCH,
        OVERFLOW_SENDER_ID,
        JOIN_EPOCH
      );
      assert.isFalse(
        connection.removeDecryptionKey
          .getCalls()
          .some((call) => BigInt(call.args[0]) === otherEpochId)
      );
    });

    it('replays retained decryption IDs after reconnecting', async () => {
      const first = makeConnection();

      await join(makeKey(JOIN_EPOCH));
      const id = encodeKeyId(MediaType.AudioMain, ENCRYPTION_SENDER_ID, JOIN_EPOCH);
      manager.handleUnknownKeyId(MediaType.AudioMain, id);
      manager.setConnection(first.connection);
      await settle();
      manager.setConnection(undefined);
      const second = makeConnection();
      manager.setConnection(second.connection);
      await settle();

      assertDecryptionKeyAdded(
        second.connection,
        MediaType.AudioMain,
        JOIN_EPOCH,
        ENCRYPTION_SENDER_ID,
        JOIN_EPOCH
      );
    });

    it('clears pending unknown IDs after the per-media pending limit is exceeded', async () => {
      const {connection} = makeConnection();

      for (
        let senderId = DEFAULT_SENDER_ID;
        senderId <= PENDING_OVERFLOW_SENDER_ID;
        senderId += 1
      ) {
        manager.handleUnknownKeyId(
          MediaType.AudioMain,
          encodeKeyId(MediaType.AudioMain, senderId, JOIN_EPOCH)
        );
      }

      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));

      assert.notCalled(connection.addDecryptionKey);
      assert.calledOnceWithExactly(
        sendBehavioralMetricStub,
        BEHAVIORAL_METRICS.E2EE_KEY_ID_LIMIT_REACHED,
        {key_id_set: 'pending_unknown_key_ids'}
      );
    });

    it('clears observed key-ID bases after their per-media limit is exceeded', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));
      connection.addDecryptionKey.resetHistory();

      for (
        let senderId = DEFAULT_SENDER_ID;
        senderId <= PENDING_OVERFLOW_SENDER_ID;
        senderId += 1
      ) {
        manager.handleUnknownKeyId(
          MediaType.AudioMain,
          encodeKeyId(MediaType.AudioMain, senderId, NEXT_EPOCH)
        );
      }

      manager.handleNewKey(makeKey(LATER_EPOCH));
      await settle();

      assert.notCalled(connection.addDecryptionKey);
      assert.calledOnceWithExactly(
        sendBehavioralMetricStub,
        BEHAVIORAL_METRICS.E2EE_KEY_ID_LIMIT_REACHED,
        {key_id_set: 'observed_key_id_bases'}
      );
    });

    it('sends the key-ID limit metric only once per manager, even across repeated limit hits and clear()', () => {
      const overflowPendingIds = () => {
        for (
          let senderId = DEFAULT_SENDER_ID;
          senderId <= PENDING_OVERFLOW_SENDER_ID;
          senderId += 1
        ) {
          manager.handleUnknownKeyId(
            MediaType.AudioMain,
            encodeKeyId(MediaType.AudioMain, senderId, JOIN_EPOCH)
          );
        }
      };

      overflowPendingIds();
      // the overflow cleared the set, so the next batch hits the limit again
      overflowPendingIds();
      manager.clear();
      overflowPendingIds();

      assert.calledOnceWithExactly(
        sendBehavioralMetricStub,
        BEHAVIORAL_METRICS.E2EE_KEY_ID_LIMIT_REACHED,
        {key_id_set: 'pending_unknown_key_ids'}
      );
    });

    it('sets encryption keys when an already stored epoch becomes active', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));
      manager.handleNewKey(makeKey(NEXT_EPOCH));
      await settle();
      connection.setEncryptionKey.resetHistory();
      manager.handleUseKey(NEXT_EPOCH);
      await settle();

      assertEncryptionKeysSet(connection, NEXT_EPOCH, DEFAULT_SENDER_ID);
    });

    it('remembers an active epoch until its key is stored', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));
      connection.setEncryptionKey.resetHistory();
      manager.handleUseKey(NEXT_EPOCH);
      manager.handleNewKey(makeKey(NEXT_EPOCH));
      await settle();

      assertEncryptionKeysSet(connection, NEXT_EPOCH, DEFAULT_SENDER_ID);
    });

    it('ignores use-key events older than the purge watermark', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(PURGE_BOUNDARY_EPOCH));
      connection.setEncryptionKey.resetHistory();
      manager.handlePurgeBefore(PURGE_WATERMARK_EPOCH);
      manager.handleUseKey(PURGE_BOUNDARY_EPOCH);
      await settle();

      assert.notCalled(connection.setEncryptionKey);
    });

    it('purges keys strictly below the requested epoch', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));
      manager.handleUnknownKeyId(
        MediaType.AudioMain,
        encodeKeyId(MediaType.AudioMain, DEFAULT_SENDER_ID, JOIN_EPOCH)
      );
      manager.handleNewKey(makeKey(NEXT_EPOCH));
      manager.handleUnknownKeyId(
        MediaType.AudioMain,
        encodeKeyId(MediaType.AudioMain, SECOND_SENDER_ID, NEXT_EPOCH)
      );
      await settle();
      connection.removeDecryptionKey.resetHistory();
      manager.handlePurgeBefore(NEXT_EPOCH);
      await settle();

      assert.calledOnceWithExactly(
        connection.removeDecryptionKey,
        encodeKeyId(MediaType.AudioMain, DEFAULT_SENDER_ID, JOIN_EPOCH)
      );
      assert.isFalse(
        connection.removeDecryptionKey
          .getCalls()
          .some(
            (call) =>
              BigInt(call.args[0]) ===
              encodeKeyId(MediaType.AudioMain, SECOND_SENDER_ID, NEXT_EPOCH)
          )
      );
    });

    it('does not remove a decryption ID that a retained newer epoch reuses after the epoch bits wrap', async () => {
      const {connection} = makeConnection();

      assert.notEqual(JOIN_EPOCH, JOIN_EPOCH_AFTER_WRAP);
      assert.equal(JOIN_EPOCH % EPOCH_MODULUS, JOIN_EPOCH_AFTER_WRAP % EPOCH_MODULUS);

      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));
      manager.handleUnknownKeyId(
        MediaType.AudioMain,
        encodeKeyId(MediaType.AudioMain, DEFAULT_SENDER_ID, JOIN_EPOCH)
      );
      manager.handleNewKey(makeKey(JOIN_EPOCH_AFTER_WRAP));
      await settle();

      // the wrapped epoch produces the same key ID as the join epoch
      assertDecryptionKeyAdded(
        connection,
        MediaType.AudioMain,
        JOIN_EPOCH_AFTER_WRAP,
        DEFAULT_SENDER_ID,
        JOIN_EPOCH
      );
      connection.removeDecryptionKey.resetHistory();

      manager.handlePurgeBefore(JOIN_EPOCH_AFTER_WRAP);
      await settle();

      assert.notCalled(connection.removeDecryptionKey);
    });

    it('stores keys in the order they were received even if an earlier import finishes later', async () => {
      const {connection} = makeConnection();
      const sharedKeyId = encodeKeyId(MediaType.AudioMain, DEFAULT_SENDER_ID, JOIN_EPOCH);
      let finishOlderImport!: () => void;
      const olderImportFinished = new Promise<void>((resolve) => {
        finishOlderImport = resolve;
      });

      importKeyStub.callsFake(async (_format, keyMaterial) => {
        if (keyMaterial[0] === (JOIN_EPOCH & BYTE_MASK)) {
          await olderImportFinished;
        }

        return {id: keyMaterial[0]} as CryptoKey;
      });
      manager.setConnection(connection);
      manager.handleUnknownKeyId(MediaType.AudioMain, sharedKeyId);
      manager.handleJoinSuccess(SFRAME_PARAMS, makeKey(JOIN_EPOCH));
      manager.handleNewKey(makeKey(JOIN_EPOCH_AFTER_WRAP));
      await testUtils.flushPromises();

      // the newer key must not be imported while the older one is still being imported
      assert.calledOnce(importKeyStub);

      finishOlderImport();
      await settle();

      const sharedKeyIdAdditions = (conn: any) =>
        conn.addDecryptionKey
          .getCalls()
          .filter(
            (call) => call.args[0] === MediaType.AudioMain && BigInt(call.args[2]) === sharedKeyId
          )
          .map((call) => call.args[1].id);

      // the key with the shared ID is installed last for the newer epoch
      assert.deepEqual(sharedKeyIdAdditions(connection), [
        JOIN_EPOCH & BYTE_MASK,
        JOIN_EPOCH_AFTER_WRAP & BYTE_MASK,
      ]);

      // and the keys are replayed in the same order on a new connection
      const {connection: newConnection} = makeConnection();

      manager.setConnection(newConnection);
      await settle();

      assert.deepEqual(sharedKeyIdAdditions(newConnection), [
        JOIN_EPOCH & BYTE_MASK,
        JOIN_EPOCH_AFTER_WRAP & BYTE_MASK,
      ]);
    });

    it('keeps the purge watermark monotonic', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));
      manager.handlePurgeBefore(HIGH_PURGE_WATERMARK_EPOCH);
      manager.handlePurgeBefore(LOWER_PURGE_REQUEST_EPOCH);
      manager.handleNewKey(makeKey(POST_PURGE_KEY_EPOCH));
      await settle();

      assert.notCalled(connection.addDecryptionKey);
    });

    it('clears the active epoch when it is purged', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));
      connection.setEncryptionKey.resetHistory();
      manager.handlePurgeBefore(NEXT_EPOCH);
      manager.handleNewKey(makeKey(NEXT_EPOCH));
      await settle();

      assert.notCalled(connection.setEncryptionKey);
    });

    it('removes tracked IDs and clears session state while preserving the connection', async () => {
      const {connection} = makeConnection();

      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));
      const oldId = encodeKeyId(MediaType.AudioMain, THIRD_SENDER_ID, JOIN_EPOCH);
      manager.handleUnknownKeyId(MediaType.AudioMain, oldId);
      await settle();
      connection.addDecryptionKey.resetHistory();
      connection.removeDecryptionKey.resetHistory();
      manager.clear();
      await settle();
      await join(makeKey(NEXT_EPOCH));

      assert.calledOnceWithExactly(connection.removeDecryptionKey, oldId);
      assert.notInclude(keyIdsAdded(connection), oldId);
      assert.calledOnceWithExactly(connection.on, 'sframe-unknown-key-id', sinon.match.func);
    });

    it('skips queued old-session calls after clear and runs clear removals and new-session calls', async () => {
      const {connection} = makeConnection();
      const deferred = (() => {
        let resolve!: () => void;
        const promise = new Promise<void>((res) => {
          resolve = res;
        });

        return {promise, resolve};
      })();

      manager.setConnection(connection);
      await join(makeKey(JOIN_EPOCH));
      connection.addDecryptionKey.onFirstCall().returns(deferred.promise);
      connection.setEncryptionKey.resetHistory();
      connection.removeDecryptionKey.resetHistory();
      manager.handleUnknownKeyId(
        MediaType.AudioMain,
        encodeKeyId(MediaType.AudioMain, CLEAR_QUEUE_SENDER_ID, JOIN_EPOCH)
      );
      await testUtils.flushPromises();
      const oldCryptoKey = connection.addDecryptionKey.firstCall.args[1];
      manager.handleUseKey(JOIN_EPOCH);
      await testUtils.flushPromises();
      manager.clear();
      manager.handleJoinSuccess(SFRAME_PARAMS, makeKey(NEXT_EPOCH));
      await testUtils.flushPromises();
      deferred.resolve();
      await settle();

      assert.isFalse(
        connection.setEncryptionKey.getCalls().some((call) => call.args[1] === oldCryptoKey)
      );
      assert.calledOnceWithExactly(
        connection.removeDecryptionKey,
        encodeKeyId(MediaType.AudioMain, CLEAR_QUEUE_SENDER_ID, JOIN_EPOCH)
      );
    });

    it('drops a key that was still queued when the key state was cleared', async () => {
      const {connection} = makeConnection();
      let finishImport!: () => void;
      const importFinished = new Promise<void>((resolve) => {
        finishImport = resolve;
      });

      importKeyStub.callsFake(async (_format, keyMaterial) => {
        if (keyMaterial[0] === (JOIN_EPOCH & BYTE_MASK)) {
          await importFinished;
        }

        return {id: keyMaterial[0]} as CryptoKey;
      });
      manager.setConnection(connection);
      manager.handleJoinSuccess(SFRAME_PARAMS, makeKey(JOIN_EPOCH));
      manager.handleNewKey(makeKey(NEXT_EPOCH));
      await testUtils.flushPromises();

      // the next epoch's key is still queued behind the join key's import
      manager.clear();
      manager.handleJoinSuccess(SFRAME_PARAMS, makeKey(LATER_EPOCH));
      finishImport();
      await settle();

      assert.deepEqual(Array.from((manager as any).keysByEpoch.keys()), [LATER_EPOCH]);
      assert.deepEqual(
        connection.setEncryptionKey.getCalls().map((call) => call.args[1].id),
        MEDIA_TYPES.map(() => LATER_EPOCH)
      );
    });

    it('stores later keys even if the import of an earlier key fails', async () => {
      const {connection} = makeConnection();

      importKeyStub.callsFake(async (_format, keyMaterial) => {
        if (keyMaterial[0] === (JOIN_EPOCH & BYTE_MASK)) {
          throw new Error('import failed');
        }

        return {id: keyMaterial[0]} as CryptoKey;
      });
      manager.setConnection(connection);
      manager.handleJoinSuccess(SFRAME_PARAMS, makeKey(JOIN_EPOCH));
      manager.handleNewKey(makeKey(NEXT_EPOCH));
      manager.handleUseKey(NEXT_EPOCH);
      await settle();

      assertEncryptionKeysSet(connection, NEXT_EPOCH, DEFAULT_SENDER_ID);
    });

    it('continues queued operations after a connection operation rejects', async () => {
      const {connection} = makeConnection();

      connection.addDecryptionKey.onFirstCall().rejects(new Error('add failed'));
      manager.setConnection(connection);
      manager.handleUnknownKeyId(
        MediaType.AudioMain,
        encodeKeyId(MediaType.AudioMain, SECOND_SENDER_ID, JOIN_EPOCH)
      );
      await join(makeKey(JOIN_EPOCH));

      assertDecryptionKeyAdded(
        connection,
        MediaType.AudioMain,
        JOIN_EPOCH,
        SECOND_SENDER_ID,
        JOIN_EPOCH
      );
      assertEncryptionKeysSet(connection, JOIN_EPOCH, DEFAULT_SENDER_ID);
    });
  });
});
