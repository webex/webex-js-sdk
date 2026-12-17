import 'jsdom-global/register';
import Board from '@webex/internal-plugin-board';
import {Mercury, Socket} from '@webex/internal-plugin-mercury';
import {assert} from '@webex/test-helper-chai';
import sinon from 'sinon';
import {
  CONTENT,
  EVENT_TRIGGERS,
  FLOOR_ACTION,
  NETWORK_STATUS,
  WHITEBOARD,
} from '@webex/plugin-meetings/src/constants';
import LoggerProxy from '@webex/plugin-meetings/src/common/logs/logger-proxy';
import MediaSharesUtils from '@webex/plugin-meetings/src/locus-info/mediaSharesUtils';
import Meeting from '@webex/plugin-meetings/src/meeting';
import {MeetingInfoV2CaptchaError} from '@webex/plugin-meetings/src/meeting-info/meeting-info-v2';
import {
  resolveHostedWhiteboardEditorUrl,
  WhiteboardEditorOpenError,
} from '@webex/plugin-meetings/src/meeting/whiteboard-frame';
import createHostWhiteboardSession from '@webex/plugin-meetings/src/meeting/whiteboard-host-networking';
import createWhiteboardSharing from '@webex/plugin-meetings/src/meeting/whiteboard-sharing';
import WhiteboardController, {WhiteboardError} from '@webex/plugin-meetings/src/meeting/whiteboard';

describe('Hosted whiteboard editor discovery', () => {
  const origin = 'https://whiteboard.webex.com';

  for (const [base, editor] of [
    [origin, `${origin}/webview.html?iframe=true`],
    [`${origin}/`, `${origin}/webview.html?iframe=true`],
    [`${origin}/region/`, `${origin}/region/webview.html?iframe=true`],
  ]) {
    it(`uses the production editor route discovered at ${base}`, () => {
      assert.strictEqual(resolveHostedWhiteboardEditorUrl(base)?.href, editor);
    });
  }

  [
    ['missing service', undefined],
    ['malformed service', 'whiteboard.webex.com'],
    ['HTTP service', 'http://whiteboard.webex.com'],
    ['different host', 'https://whiteboard.webex.com.example.test'],
    ['integration host', 'https://whiteboard-int.webex.com'],
    ['opaque URL', `blob:${origin}/editor`],
    ['URL credentials', 'https://fixture@whiteboard.webex.com'],
    ['query string', `${origin}?debug=true`],
    ['fragment', `${origin}#embedded`],
  ].forEach(([description, base]) => {
    it(`rejects a ${description} without falling back to a hardcoded deployment`, () => {
      assert.isUndefined(resolveHostedWhiteboardEditorUrl(base));
    });
  });
});

describe('WhiteboardController', () => {
  const boardUrl = 'https://board.example.test/channels/first';
  const editorOrigin = 'https://editor.example.test';
  const editorUrl = `${editorOrigin}/webview.html?iframe=true`;
  const memberId = 'presenter';
  const deviceId = 'presenting-device';
  const presentation = {boardUrl, memberId, deviceId};
  const resourceToken = 'fixture-resource-token';
  const editorContext = (channelUrl) => ({
    userId: 'fixture-user',
    boardChannel: {channelUrl, format: {version: 'v7', capabilities: []}},
  });

  let clock;
  let controller;
  let getContext;
  let getEditor;
  let iframe;
  let sharing;
  let snapshot;

  function sendFromEditor(message, origin = editorOrigin, source = iframe.contentWindow) {
    const event = new window.MessageEvent('message', {
      origin,
      source,
      data: {jsonrpc: '2.0', ...message},
    });

    window.dispatchEvent(event);
  }

  async function startOpening() {
    const opening = controller.facade.open({iframe});

    // Keep a failed fixture assertion from leaving an unhandled rejection during cleanup.
    opening.catch(() => undefined);
    await clock.tickAsync(0);
    assert.equal(iframe.getAttribute('src'), editorUrl);

    return {opening, postMessage: sinon.stub(iframe.contentWindow, 'postMessage')};
  }

  beforeEach(() => {
    clock = sinon.useFakeTimers();
    snapshot = {
      status: 'ready',
      hasContentShare: false,
      startPermission: 'allowed',
      share: null,
      memberId,
      deviceId,
    };
    sharing = {
      create: sinon.stub().resolves({boardUrl}),
      prepare: sinon.stub().resolves({resourceToken, revokeOwnedGrants: sinon.stub().resolves()}),
      start: sinon.stub().resolves('accepted'),
      stop: sinon.stub().resolves('accepted'),
      canStopShare: sinon.stub().returns(true),
    };
    getContext = sinon.stub().callsFake(async (channelUrl) => editorContext(channelUrl));
    getEditor = sinon.stub().resolves({
      url: editorUrl,
      origin: editorOrigin,
      getContext,
      hostNetworking: {
        handleRequest: sinon.stub().resolves(),
        subscribe: sinon.stub().returns(sinon.stub()),
      },
    });
    controller = new WhiteboardController({getSnapshot: () => snapshot, sharing, getEditor});
    iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    sinon.stub(iframe, 'getBoundingClientRect').returns({width: 640, height: 480});
  });

  afterEach(async () => {
    controller.reset();
    await clock.tickAsync(2_000);
    iframe.remove();
    sinon.restore();
  });

  [
    ['unavailable', {status: 'unavailable'}, 'unavailable', false, false],
    ['synchronizing', {status: 'synchronizing'}, 'synchronizing', false, false],
    ['pending policy', {startPermission: 'pending'}, 'pending', false, false],
    ['unavailable policy', {startPermission: 'unavailable'}, 'unavailable', false, false],
    ['away', {startPermission: 'away'}, 'away', false, false],
    ['screen share', {hasContentShare: true}, 'screen-share-active', false, false],
    [
      'another device',
      {share: {...presentation, deviceId: 'other'}},
      'whiteboard-active',
      true,
      false,
    ],
    ['presenter', {share: presentation}, 'whiteboard-active', true, true],
    ['eligible', {}, undefined, false, false],
  ].forEach(([name, change, startBlockedReason, hasShare, canStopSharing]) => {
    it(`reports ${name} through the public state without opening or starting a board`, () => {
      snapshot = {...snapshot, ...change};

      assert.deepEqual(controller.facade.getState(), {
        status: snapshot.status,
        hasShare,
        canStartSharing: !startBlockedReason,
        canStopSharing,
        ...(startBlockedReason ? {startBlockedReason} : {}),
      });
      assert.notCalled(sharing.create);
      assert.notCalled(getEditor);
    });
  });

  for (const [timeoutMs, expectedTimeout] of [
    [800, 800],
    [Infinity, 30_000],
    ['800', 30_000],
  ]) {
    it(`applies the ${expectedTimeout} ms deadline for timeout ${timeoutMs}`, async () => {
      snapshot = {...snapshot, share: presentation};
      controller = new WhiteboardController({getSnapshot: () => snapshot, sharing, timeoutMs});
      const stopped = assert.isRejected(controller.facade.stopSharing());
      const finished = sinon.spy();

      stopped.then(finished);
      await clock.tickAsync(expectedTimeout - 1);
      assert.notCalled(finished);
      await clock.tickAsync(1);
      assert.propertyVal(await stopped, 'code', 'WHITEBOARD_TIMEOUT');
    });
  }

  it('prepares authorization and waits for the matching floor and editor readiness', async () => {
    const createdAndShared = sinon.spy();
    const sharingPromise = controller.facade.createAndShare({title: 'First board'});

    sharingPromise.then(createdAndShared, () => undefined);
    await clock.tickAsync(0);

    const [{operationId}, signal] = sharing.create.firstCall.args;

    assert.isNotEmpty(operationId);
    assert.calledOnceWithExactly(sharing.create, {title: 'First board', operationId}, signal);
    assert.calledOnceWithExactly(sharing.prepare, {boardUrl, operationId}, signal);
    assert.calledOnceWithExactly(
      sharing.start,
      {boardUrl, resourceToken, memberId, deviceId, operationId, expectedShare: null},
      signal
    );
    assert.callOrder(sharing.create, sharing.prepare, sharing.start);
    assert.notCalled(createdAndShared);
    assert.notCalled(getEditor);

    for (const mismatchedIdentity of [
      {boardUrl: 'https://board.example.test/channels/other'},
      {memberId: 'another-member'},
      {deviceId: 'another-device'},
    ]) {
      snapshot = {...snapshot, share: {...presentation, ...mismatchedIdentity}};
      controller.reconcile();
      await clock.tickAsync(0);
      assert.notCalled(createdAndShared);
    }

    snapshot = {...snapshot, share: presentation};
    controller.reconcile();
    await sharingPromise;
    assert.calledOnce(createdAndShared);

    const {opening, postMessage} = await startOpening();
    const editorReady = sinon.spy();

    opening.then(editorReady, () => undefined);
    sendFromEditor({method: 'whiteboard.ready'}, 'https://other.example.test');
    sendFromEditor({method: 'whiteboard.ready'}, editorOrigin, window);
    await clock.tickAsync(0);
    assert.notCalled(getContext);
    assert.notCalled(postMessage);

    sendFromEditor({method: 'whiteboard.ready'});
    sendFromEditor({method: 'whiteboard.iframeReady'});
    await clock.tickAsync(0);
    assert.calledOnceWithExactly(getContext, boardUrl, sinon.match.instanceOf(window.AbortSignal));
    assert.calledOnceWithExactly(
      postMessage,
      {
        jsonrpc: '2.0',
        method: 'whiteboard.setWebexContext',
        params: {
          ...editorContext(boardUrl),
          boardUrl,
          loadAction: 'open',
          useHostNetworking: true,
          useLiveAnnotationBoard: false,
          locusUrl: '',
          meetingNumber: '',
          telemetry: {},
          config: {},
          adminToggles: {},
        },
      },
      editorOrigin
    );

    sendFromEditor({method: 'whiteboard.onLoadComplete', id: 'load-1', params: {boardUrl}});
    await clock.tickAsync(0);
    assert.deepEqual(postMessage.secondCall.args, [
      {jsonrpc: '2.0', id: 'load-1', result: null},
      editorOrigin,
    ]);
    assert.notCalled(editorReady);

    sendFromEditor({method: 'whiteboard.onWhiteboardLoaded'});
    assert.deepEqual(await opening, {status: 'ready', canStopSharing: true});
    assert.calledOnce(editorReady);
  });

  for (const [startPermission, code] of [
    ['denied', 'WHITEBOARD_SHARE_NOT_ALLOWED'],
    ['pending', 'WHITEBOARD_STATE_UNAVAILABLE'],
    ['unavailable', 'WHITEBOARD_STATE_UNAVAILABLE'],
  ]) {
    it(`prevents board creation with startPermission=${startPermission}`, async () => {
      snapshot = {...snapshot, startPermission};

      assert.propertyVal(await assert.isRejected(controller.facade.createAndShare()), 'code', code);
      assert.notCalled(sharing.create);
      assert.notCalled(sharing.prepare);
      assert.notCalled(sharing.start);
    });
  }

  it('cleans up owned authorization when permission changes before Start', async () => {
    const revokeOwnedGrants = sinon.stub().resolves();

    sharing.prepare.callsFake(async () => {
      snapshot = {...snapshot, startPermission: 'denied'};

      return {resourceToken, revokeOwnedGrants};
    });

    const error = await assert.isRejected(controller.facade.createAndShare());

    assert.propertyVal(error, 'code', 'WHITEBOARD_SHARE_NOT_ALLOWED');
    assert.calledOnce(sharing.create);
    assert.notCalled(sharing.start);
    assert.calledOnce(revokeOwnedGrants);
  });

  describe('whiteboard replacement', () => {
    const previousPresentation = {
      boardUrl: 'https://board.example.test/channels/previous',
      memberId: 'other-member',
      deviceId: 'other-device',
    };

    beforeEach(() => {
      sharing.supportsWhiteboardReplacement = true;
      snapshot = {...snapshot, share: previousPresentation};
    });

    it('keeps the previous editor open until the replacement grant is confirmed', async () => {
      const {opening, postMessage} = await startOpening();

      sendFromEditor({method: 'whiteboard.ready'});
      await clock.tickAsync(0);
      sendFromEditor({
        method: 'whiteboard.onLoadComplete',
        id: 'previous-load',
        params: {boardUrl: previousPresentation.boardUrl},
      });
      sendFromEditor({method: 'whiteboard.onWhiteboardLoaded'});
      assert.deepEqual(await opening, {status: 'ready', canStopSharing: false});

      const finished = sinon.spy();
      const replacing = controller.facade.createAndShare({title: 'Replacement board'});

      replacing.then(finished, () => undefined);
      await clock.tickAsync(0);
      const [{operationId}, signal] = sharing.create.firstCall.args;

      assert.calledOnceWithExactly(
        sharing.create,
        {title: 'Replacement board', operationId, expectedShare: previousPresentation},
        signal
      );
      assert.calledOnceWithExactly(
        sharing.prepare,
        {boardUrl, operationId, expectedShare: previousPresentation},
        signal
      );
      assert.calledOnceWithExactly(
        sharing.start,
        {
          boardUrl,
          resourceToken,
          memberId,
          deviceId,
          operationId,
          expectedShare: previousPresentation,
        },
        signal
      );
      assert.strictEqual(snapshot.share, previousPresentation);
      controller.reconcile();
      await clock.tickAsync(0);
      assert.notCalled(finished);
      assert.notCalled(sharing.stop);
      assert.calledOnce(getEditor);
      assert.isFalse(postMessage.calledWithMatch({method: 'whiteboard.exitRequested'}));

      snapshot = {...snapshot, share: presentation};
      controller.reconcile();
      await replacing;
      assert.calledOnce(finished);
      assert.calledWithMatch(postMessage, {method: 'whiteboard.exitRequested'});
      assert.notCalled(sharing.stop);
    });

    async function openPreviousEditor() {
      const handleRequest = sinon.stub();
      const unsubscribe = sinon.stub();

      getEditor.withArgs(previousPresentation.boardUrl).resolves({
        url: editorUrl,
        origin: editorOrigin,
        getContext,
        hostNetworking: {handleRequest, subscribe: sinon.stub().returns(unsubscribe)},
      });
      const {opening, postMessage} = await startOpening();

      sendFromEditor({method: 'whiteboard.ready'});
      await clock.tickAsync(0);
      sendFromEditor({
        method: 'whiteboard.onLoadComplete',
        id: 'previous-load',
        params: {boardUrl: previousPresentation.boardUrl},
      });
      sendFromEditor({method: 'whiteboard.onWhiteboardLoaded'});
      await opening;

      return {handleRequest, postMessage, unsubscribe};
    }

    const finalSave = {
      method: 'whiteboard.addContents',
      id: 'final-save',
      params: {messages: ['last stroke'], format: {version: 'v7', capabilities: []}},
    };
    const exit = {method: 'whiteboard.exit', id: 'previous-exit', params: {code: 0}};

    it('lets the outgoing editor finish its final save before opening the confirmed replacement', async () => {
      const {handleRequest, postMessage, unsubscribe} = await openPreviousEditor();
      let completeSave;

      handleRequest.returns(
        new Promise((resolve) => {
          completeSave = resolve;
        })
      );
      const nextFrame = document.createElement('iframe');

      document.body.appendChild(nextFrame);
      sinon.stub(nextFrame, 'getBoundingClientRect').returns({width: 640, height: 480});
      try {
        snapshot = {...snapshot, share: presentation};
        const opening = controller.facade.open({iframe: nextFrame});

        opening.catch(() => undefined);
        controller.reconcile();
        assert.lengthOf(
          postMessage.getCalls().filter(({args}) => args[0].method === 'whiteboard.exitRequested'),
          1
        );
        sendFromEditor(finalSave, 'https://other.example.test');
        sendFromEditor(finalSave, editorOrigin, nextFrame.contentWindow);
        sendFromEditor({method: 'whiteboard.publishRealtimeMessage', id: 'outgoing-activity'});
        sendFromEditor(finalSave);
        await clock.tickAsync(0);
        const [, , signal] = handleRequest.firstCall.args;

        assert.calledOnceWithExactly(handleRequest, finalSave.method, finalSave.params, signal);
        assert.isFalse(signal.aborted);
        sendFromEditor(exit);
        sendFromEditor({...finalSave, id: 'after-exit'});
        await clock.tickAsync(0);
        assert.calledOnce(handleRequest);
        assert.notCalled(unsubscribe);
        assert.calledOnce(getEditor);
        assert.isFalse(nextFrame.hasAttribute('src'));

        completeSave({});
        await clock.tickAsync(0);
        assert.calledWithExactly(
          postMessage,
          {jsonrpc: '2.0', id: finalSave.id, result: {}},
          editorOrigin
        );
        assert.calledOnce(unsubscribe);
        assert.equal(nextFrame.getAttribute('src'), editorUrl);
        const sendToNext = (message) =>
          sendFromEditor(message, editorOrigin, nextFrame.contentWindow);

        sendToNext({method: 'whiteboard.ready'});
        await clock.tickAsync(0);
        sendToNext({method: 'whiteboard.onLoadComplete', id: 'new-load', params: {boardUrl}});
        sendToNext({method: 'whiteboard.onWhiteboardLoaded'});
        assert.propertyVal(await opening, 'status', 'ready');
      } finally {
        nextFrame.remove();
      }
    });

    for (const [name, endDrain] of [
      ['the original exit deadline', () => clock.tickAsync(2_000)],
      [
        'meeting access becomes unavailable',
        () => {
          snapshot = {status: 'unavailable'};
          controller.reconcile();
        },
      ],
      ['meeting reset', () => controller.reset()],
    ]) {
      it(`cancels final saves and drops late results after ${name}`, async () => {
        const {handleRequest, postMessage, unsubscribe} = await openPreviousEditor();
        let completeSave;

        handleRequest.returns(
          new Promise((resolve) => {
            completeSave = resolve;
          })
        );
        snapshot = {...snapshot, share: presentation};
        controller.reconcile();
        sendFromEditor(finalSave);
        await clock.tickAsync(0);
        const [, , signal] = handleRequest.firstCall.args;

        assert.isFalse(signal.aborted);
        assert.notCalled(unsubscribe);
        await endDrain();
        assert.isTrue(signal.aborted);
        assert.calledOnce(unsubscribe);
        assert.isFalse(iframe.hasAttribute('src'));
        completeSave({});
        await clock.tickAsync(0);
        assert.isFalse(postMessage.calledWithMatch({id: finalSave.id}));
      });
    }

    for (const [name, change] of [
      [
        'board replacement',
        () => {
          snapshot = {...snapshot, share: {...previousPresentation, boardUrl: `${boardUrl}/new`}};
        },
      ],
      [
        'presenter replacement',
        () => {
          snapshot = {...snapshot, share: {...previousPresentation, memberId: 'third-member'}};
        },
      ],
      [
        'device handoff',
        () => {
          snapshot = {...snapshot, share: {...previousPresentation, deviceId: 'third-device'}};
        },
      ],
      [
        'screen share',
        () => {
          snapshot = {...snapshot, hasContentShare: true};
        },
      ],
    ]) {
      it(`rejects a stale target after ${name} before Start`, async () => {
        const revokeOwnedGrants = sinon.stub().resolves();

        sharing.prepare.callsFake(async () => {
          change();

          return {resourceToken, revokeOwnedGrants};
        });

        const error = await assert.isRejected(controller.facade.createAndShare());

        assert.propertyVal(error, 'code', 'WHITEBOARD_CONFLICT');
        assert.calledOnce(sharing.create);
        assert.calledOnce(sharing.prepare);
        assert.notCalled(sharing.start);
        assert.notCalled(sharing.stop);
        assert.calledOnce(revokeOwnedGrants);
      });
    }
  });

  it('keeps the current share when the adapter cannot replace it', async () => {
    snapshot = {...snapshot, share: presentation};

    assert.isFalse(controller.facade.getState().canStartSharing);
    const error = await assert.isRejected(controller.facade.createAndShare());

    assert.propertyVal(error, 'code', 'WHITEBOARD_CONFLICT');
    assert.notCalled(sharing.create);
    assert.notCalled(sharing.start);
  });

  it('retries a saved board after Locus declines a start that raced with screen sharing', async () => {
    let respondToStart;
    const revokeOwnedGrants = sinon.stub().resolves();
    const options = {title: 'Design review'};

    sharing.prepare.onFirstCall().resolves({resourceToken, revokeOwnedGrants});
    sharing.start.onFirstCall().returns(
      new Promise((resolve) => {
        respondToStart = resolve;
      })
    );
    const first = assert.isRejected(controller.facade.createAndShare(options));

    await clock.tickAsync(0);
    assert.calledOnce(sharing.start);

    snapshot = {...snapshot, hasContentShare: true};
    controller.reconcile();
    respondToStart('rejected');

    assert.propertyVal(await first, 'code', 'WHITEBOARD_CONFLICT');
    assert.calledOnceWithExactly(revokeOwnedGrants);
    assert.include(controller.facade.getState(), {
      hasShare: false,
      canStartSharing: false,
      startBlockedReason: 'screen-share-active',
    });
    const blocked = await assert.isRejected(controller.facade.createAndShare(options));

    assert.propertyVal(blocked, 'code', 'WHITEBOARD_CONFLICT');
    assert.calledOnce(sharing.start);

    snapshot = {...snapshot, hasContentShare: false};
    controller.reconcile();
    const retry = controller.facade.createAndShare(options);

    retry.catch(() => undefined);
    await clock.tickAsync(0);
    assert.calledOnce(sharing.create);
    assert.calledTwice(sharing.start);
    assert.deepEqual(sharing.start.secondCall.args[0], sharing.start.firstCall.args[0]);
    assert.notCalled(sharing.stop);

    snapshot = {...snapshot, share: presentation};
    controller.reconcile();
    await retry;
  });

  it('waits for both screen-share release and the board grant when starting a whiteboard', async () => {
    sharing.supportsContentReplacement = true;
    snapshot = {...snapshot, hasContentShare: true};
    assert.isTrue(controller.facade.getState().canStartSharing);

    const starting = controller.facade.createAndShare();
    const onGranted = sinon.spy();

    starting.then(onGranted, () => undefined);
    await clock.tickAsync(0);
    assert.calledOnce(sharing.start);
    assert.notCalled(onGranted);

    snapshot = {...snapshot, hasContentShare: false};
    controller.reconcile();
    await clock.tickAsync(0);
    assert.notCalled(onGranted);

    snapshot = {...snapshot, share: presentation};
    controller.reconcile();
    await starting;
    assert.calledOnce(onGranted);
    assert.notCalled(sharing.stop);
  });

  it('keeps the created board for retry when share authorization is denied', async () => {
    sharing.prepare.onFirstCall().rejects(new Error('Fixture authorization denied'));

    const error = await assert.isRejected(controller.facade.createAndShare({title: 'First board'}));

    assert.propertyVal(error, 'code', 'WHITEBOARD_OPERATION_FAILED');
    assert.notCalled(sharing.start);
    assert.notCalled(getEditor);

    const retry = controller.facade.createAndShare({title: 'First board'});

    retry.catch(() => undefined);
    await clock.tickAsync(0);
    assert.calledOnce(sharing.create);
    assert.deepEqual(sharing.prepare.secondCall.args[0], sharing.prepare.firstCall.args[0]);
    assert.calledOnce(sharing.start);

    snapshot = {...snapshot, share: presentation};
    controller.reconcile();
    await retry;
  });

  describe('authorization cleanup retries', () => {
    const retriedToken = 'fixture-retried-resource-token';
    let revokeOwnedGrants;
    let revokeRetriedGrant;

    beforeEach(() => {
      revokeOwnedGrants = sinon.stub();
      revokeRetriedGrant = sinon.stub().resolves();
      sharing.prepare.onFirstCall().resolves({resourceToken, revokeOwnedGrants});
      sharing.prepare.onSecondCall().resolves({
        resourceToken: retriedToken,
        revokeOwnedGrants: revokeRetriedGrant,
      });
      sharing.start.onFirstCall().resolves('rejected');
    });

    async function confirmSavedBoardRetry(revokeCalls) {
      const retry = controller.facade.createAndShare({title: 'First board'});

      retry.catch(() => undefined);
      await clock.tickAsync(0);

      assert.callCount(revokeOwnedGrants, revokeCalls);
      assert.calledOnce(sharing.create);
      assert.calledTwice(sharing.prepare);
      assert.calledTwice(sharing.start);
      assert.deepEqual(sharing.prepare.secondCall.args[0], sharing.prepare.firstCall.args[0]);
      assert.propertyVal(sharing.start.secondCall.args[0], 'resourceToken', retriedToken);
      assert.notCalled(revokeRetriedGrant);

      snapshot = {...snapshot, share: presentation};
      controller.reconcile();
      await retry;
      assert.notCalled(revokeRetriedGrant);
    }

    it('does not repeat a failed replaced-share cleanup on subsequent Locus updates', async () => {
      revokeOwnedGrants.rejects(new Error('fixture cleanup failure'));
      sharing.start.onFirstCall().resolves('accepted');

      const creating = controller.facade.createAndShare({title: 'First board'});

      creating.catch(() => undefined);
      await clock.tickAsync(0);
      snapshot = {...snapshot, share: presentation};
      controller.reconcile();
      await creating;

      snapshot = {...snapshot, share: {...presentation, boardUrl: `${boardUrl}-replacement`}};
      controller.reconcile();
      await clock.tickAsync(0);
      controller.reconcile();
      await clock.tickAsync(0);

      assert.calledOnceWithExactly(revokeOwnedGrants);
      assert.notCalled(revokeRetriedGrant);
    });

    it('retries a settled failed revoke before reauthorizing the same saved board', async () => {
      revokeOwnedGrants.onFirstCall().rejects(new Error('fixture cleanup failure'));
      revokeOwnedGrants.onSecondCall().resolves();

      assert.propertyVal(
        await assert.isRejected(controller.facade.createAndShare({title: 'First board'})),
        'code',
        'WHITEBOARD_CONFLICT'
      );
      await clock.tickAsync(0);
      assert.calledOnceWithExactly(revokeOwnedGrants);

      await confirmSavedBoardRetry(2);
    });

    for (const lateOutcome of ['resolved', 'rejected']) {
      it(`keeps a timed-out revoke exclusive until its underlying request ${lateOutcome}`, async () => {
        let settle;

        revokeOwnedGrants.onFirstCall().returns(
          new Promise((resolve, reject) => {
            settle =
              lateOutcome === 'resolved'
                ? resolve
                : () => reject(new Error('fixture late cleanup failure'));
          })
        );
        revokeOwnedGrants.onSecondCall().resolves();
        await assert.isRejected(controller.facade.createAndShare({title: 'First board'}));
        await clock.tickAsync(30_000);

        const blocked = await assert.isRejected(
          controller.facade.createAndShare({title: 'First board'})
        );

        assert.propertyVal(blocked, 'code', 'WHITEBOARD_CLEANUP_FAILED');
        assert.calledOnceWithExactly(revokeOwnedGrants);
        assert.calledOnce(sharing.create);
        assert.calledOnce(sharing.prepare);
        assert.calledOnce(sharing.start);

        settle();
        await clock.tickAsync(0);
        await confirmSavedBoardRetry(lateOutcome === 'resolved' ? 1 : 2);
      });
    }
  });

  it('does not retry a saved board against a different presentation', async () => {
    sharing.supportsWhiteboardReplacement = true;
    sharing.prepare.onFirstCall().rejects(new Error('Fixture authorization denied'));
    await assert.isRejected(controller.facade.createAndShare());

    snapshot = {
      ...snapshot,
      share: {...presentation, boardUrl: 'https://board.example.test/channels/other'},
    };
    const error = await assert.isRejected(controller.facade.createAndShare());

    assert.propertyVal(error, 'code', 'WHITEBOARD_CONFLICT');
    assert.calledOnce(sharing.create);
    assert.calledOnce(sharing.prepare);
    assert.notCalled(sharing.start);
  });

  it('reports a proven preflight rejection and allows a new attempt', async () => {
    sharing.create.onFirstCall().rejects(new WhiteboardError('WHITEBOARD_TEST_MEETING_REQUIRED'));
    sharing.recoverCreation = sinon.stub().resolves({status: 'not-created'});

    const error = await assert.isRejected(controller.facade.createAndShare({title: 'First board'}));

    assert.propertyVal(error, 'code', 'WHITEBOARD_TEST_MEETING_REQUIRED');
    assert.notCalled(sharing.prepare);
    assert.notCalled(sharing.start);

    const retry = controller.facade.createAndShare({title: 'New title'});

    retry.catch(() => undefined);
    await clock.tickAsync(0);
    assert.calledTwice(sharing.create);
    assert.propertyVal(sharing.create.secondCall.args[0], 'title', 'New title');
    snapshot = {...snapshot, share: presentation};
    controller.reconcile();
    await retry;
  });

  it('keeps an unconfirmed create from issuing a second Board request', async () => {
    sharing.create.rejects(new Error('Fixture connection lost'));
    sharing.recoverCreation = sinon.stub().resolves({status: 'unknown'});

    const first = await assert.isRejected(controller.facade.createAndShare());
    const retry = await assert.isRejected(controller.facade.createAndShare());

    assert.propertyVal(first, 'code', 'WHITEBOARD_OUTCOME_UNKNOWN');
    assert.propertyVal(first, 'stage', 'create');
    assert.propertyVal(retry, 'code', 'WHITEBOARD_OUTCOME_UNKNOWN');
    assert.calledOnce(sharing.create);
    assert.notCalled(sharing.start);
  });

  it('does not send another Start while the first request may take effect', async () => {
    sharing.start.rejects(new Error('Fixture connection lost'));
    const starting = assert.isRejected(controller.facade.createAndShare());

    await clock.tickAsync(30_000);
    assert.include(await starting, {code: 'WHITEBOARD_OUTCOME_UNKNOWN', stage: 'share'});
    assert.include(await assert.isRejected(controller.facade.createAndShare()), {
      code: 'WHITEBOARD_OUTCOME_UNKNOWN',
      stage: 'share',
    });
    assert.calledOnce(sharing.start);
  });

  describe('stopSharing', () => {
    beforeEach(() => {
      snapshot = {...snapshot, share: presentation};
    });

    it('waits for the confirmed release and coalesces requests from the presenting device', async () => {
      snapshot = {...snapshot, startPermission: 'denied'};
      const finished = sinon.spy();
      const stopping = controller.facade.stopSharing();

      stopping.then(finished, () => undefined);
      assert.strictEqual(controller.facade.stopSharing(), stopping);
      await clock.tickAsync(0);
      assert.calledOnceWithExactly(
        sharing.stop,
        {share: presentation, memberId, deviceId},
        sinon.match.instanceOf(AbortSignal)
      );
      assert.notCalled(finished);
      assert.notCalled(getEditor);

      snapshot = {...snapshot, share: null};
      controller.reconcile();
      await stopping;
      assert.calledOnce(finished);
    });

    it('rejects Stop when the integration cannot release a specific share', async () => {
      delete sharing.stop;

      const error = await assert.isRejected(controller.facade.stopSharing());

      assert.propertyVal(error, 'code', 'WHITEBOARD_UNAVAILABLE');
    });

    for (const [label, identity, allowed = true] of [
      ['another participant', {memberId: 'other-member'}],
      ['another device on the same account', {deviceId: 'other-device'}],
      ['a share the local adapter cannot release', {}, false],
    ]) {
      it(`does not request release for ${label}`, async () => {
        snapshot = {...snapshot, share: {...presentation, ...identity}};
        sharing.canStopShare.returns(allowed);

        const error = await assert.isRejected(controller.facade.stopSharing());

        assert.propertyVal(error, 'code', 'WHITEBOARD_NOT_OWNER');
        assert.notCalled(sharing.stop);
      });
    }

    it('does not report a replacement as a close for everyone', async () => {
      const stopping = assert.isRejected(controller.facade.stopSharing());

      await clock.tickAsync(0);
      assert.calledOnce(sharing.stop);
      snapshot = {
        ...snapshot,
        share: {...presentation, boardUrl: 'https://board.example.test/channels/replacement'},
      };
      controller.reconcile();

      assert.propertyVal(await stopping, 'code', 'WHITEBOARD_CONFLICT');
    });
  });

  it('rejects the first editor load when Warhol reports a different board', async () => {
    snapshot = {...snapshot, startPermission: 'denied', share: presentation};

    const {opening, postMessage} = await startOpening();

    sendFromEditor({method: 'whiteboard.ready'});
    await clock.tickAsync(0);
    sendFromEditor({method: 'whiteboard.onWhiteboardLoaded'});
    sendFromEditor({
      method: 'whiteboard.onLoadComplete',
      id: 'load-2',
      params: {boardUrl: 'https://board.example.test/channels/other'},
    });

    const error = await assert.isRejected(opening);

    assert.propertyVal(error, 'code', 'WHITEBOARD_OPERATION_FAILED');
    assert.calledOnce(postMessage);
    assert.isFalse(iframe.hasAttribute('src'));
    assert.notCalled(sharing.stop);
  });

  describe('host networking', () => {
    let handleRequest;
    let subscribe;
    let unsubscribe;

    beforeEach(() => {
      const context = editorContext(boardUrl);

      snapshot = {...snapshot, share: presentation};
      handleRequest = sinon.stub().resolves({content: ['fixture content']});
      unsubscribe = sinon.stub();
      subscribe = sinon.stub().returns(unsubscribe);
      getEditor.resolves({
        url: editorUrl,
        origin: editorOrigin,
        getContext,
        hostNetworking: {handleRequest, subscribe},
      });
      getContext.resolves({
        ...context,
        ciToken: 'fixture-access-token',
        boardChannel: {
          ...context.boardChannel,
          defaultEncryptionKeyUrl: 'fixture-key',
          kmsResourceUrl: 'fixture-resource',
        },
      });
    });

    it('preserves a safe Board access failure when the editor asks for its context', async () => {
      getContext.rejects(new WhiteboardEditorOpenError('board-access', 403));
      const {opening, postMessage} = await startOpening();

      sendFromEditor({method: 'whiteboard.ready'});
      const error = await assert.isRejected(opening);

      assert.include(error, {
        code: 'WHITEBOARD_OPERATION_FAILED',
        stage: 'board-access',
        statusCode: 403,
      });
      assert.notCalled(postMessage);
      assert.notCalled(handleRequest);
    });

    for (const [label, responds, stage] of [
      ['context goes unanswered', false, 'editor-context'],
      ['snapshot succeeds but rendering stalls', true, 'editor-render'],
    ]) {
      it(`reports ${stage} if ${label} before the Open deadline`, async () => {
        const {opening, postMessage} = await startOpening();
        const failure = assert.isRejected(opening);

        sendFromEditor({method: 'whiteboard.ready'});
        await clock.tickAsync(0);
        assert.calledOnceWithExactly(
          postMessage,
          sinon.match({method: 'whiteboard.setWebexContext'}),
          editorOrigin
        );

        if (responds) {
          sendFromEditor({method: 'whiteboard.getContent', id: 'snapshot'});
          await clock.tickAsync(0);
          assert.calledOnce(handleRequest);
        }
        await clock.tickAsync(20_000);

        assert.include(await failure, {code: 'WHITEBOARD_OPERATION_FAILED', stage});
        assert.calledOnce(unsubscribe);
        assert.isFalse(iframe.hasAttribute('src'));
      });
    }

    it('loads content and forwards activity without exposing SDK credentials', async () => {
      const {opening, postMessage} = await startOpening();

      assert.calledOnceWithExactly(getEditor, boardUrl, sinon.match.instanceOf(AbortSignal));
      sendFromEditor({method: 'whiteboard.getContent', id: 'before-ready'});
      await clock.tickAsync(0);
      assert.notCalled(handleRequest);

      sendFromEditor({method: 'whiteboard.ready'});
      await clock.tickAsync(0);
      const [initialMessage, targetOrigin] = postMessage.firstCall.args;

      assert.equal(targetOrigin, editorOrigin);
      assert.equal(initialMessage.method, 'whiteboard.setWebexContext');
      assert.include(initialMessage.params, {userId: 'fixture-user', useHostNetworking: true});
      assert.notProperty(initialMessage.params, 'ciToken');
      assert.deepEqual(initialMessage.params.boardChannel, {
        channelUrl: boardUrl,
        format: {version: 'v7', capabilities: []},
      });

      const [sendActivity] = subscribe.firstCall.args;

      sendActivity('fixture activity');
      assert.calledOnce(postMessage);

      sendFromEditor(
        {method: 'whiteboard.getContent', id: 'wrong-origin'},
        'https://other.example.test'
      );
      sendFromEditor({method: 'whiteboard.getFileObjectUrl', id: 'unsupported'});
      sendFromEditor({method: 'whiteboard.getContent', id: 'content-1'});
      await clock.tickAsync(0);
      assert.calledOnceWithExactly(
        handleRequest,
        'whiteboard.getContent',
        undefined,
        sinon.match.instanceOf(window.AbortSignal)
      );
      assert.deepEqual(postMessage.secondCall.args, [
        {jsonrpc: '2.0', id: 'content-1', result: {content: ['fixture content']}},
        editorOrigin,
      ]);

      assert.deepEqual(postMessage.thirdCall.args, [
        {
          jsonrpc: '2.0',
          method: 'whiteboard.onIncomingBoardMessage',
          params: {message: 'fixture activity'},
        },
        editorOrigin,
      ]);
      sendFromEditor({method: 'whiteboard.onLoadComplete', id: 'load-3', params: {boardUrl}});
      sendFromEditor({method: 'whiteboard.onWhiteboardLoaded'});
      assert.propertyVal(await opening, 'status', 'ready');
    });

    for (const loss of ['iframe reload', 'terminal Board disconnect']) {
      it(`opens the same meeting board in a fresh frame after ${loss}`, async () => {
        const {opening} = await startOpening();

        sendFromEditor({method: 'whiteboard.ready'});
        await clock.tickAsync(0);
        sendFromEditor({method: 'whiteboard.onLoadComplete', id: 'loaded', params: {boardUrl}});
        sendFromEditor({method: 'whiteboard.onWhiteboardLoaded'});
        assert.propertyVal(await opening, 'status', 'ready');

        iframe.dispatchEvent(new window.Event('load'));
        sendFromEditor({method: 'whiteboard.iframeReady'});
        await clock.tickAsync(0);
        assert.calledOnce(getContext);
        assert.equal(iframe.getAttribute('src'), editorUrl);

        if (loss === 'iframe reload') {
          iframe.dispatchEvent(new window.Event('load'));
        } else {
          const [, sendMercuryState] = subscribe.firstCall.args;

          sendMercuryState('terminal');
        }
        assert.isFalse(iframe.hasAttribute('src'));
        assert.calledOnce(unsubscribe);
        assert.notCalled(sharing.stop);
        assert.propertyVal(controller.facade.getState(), 'hasShare', true);

        iframe.remove();
        iframe = document.createElement('iframe');
        document.body.appendChild(iframe);
        sinon.stub(iframe, 'getBoundingClientRect').returns({width: 640, height: 480});
        const {opening: reopening} = await startOpening();

        iframe.dispatchEvent(new window.Event('load'));
        sendFromEditor({method: 'whiteboard.ready'});
        await clock.tickAsync(0);
        sendFromEditor({method: 'whiteboard.onLoadComplete', id: 'reloaded', params: {boardUrl}});
        sendFromEditor({method: 'whiteboard.onWhiteboardLoaded'});
        assert.propertyVal(await reopening, 'status', 'ready');
        assert.calledTwice(getContext);
      });
    }

    for (const reconnect of [false, true]) {
      it(`buffers activity until a subsequent snapshot finishes${
        reconnect ? ' after reconnect' : ''
      }`, async () => {
        let resolveContent;

        handleRequest.onSecondCall().returns(
          new Promise((resolve) => {
            resolveContent = resolve;
          })
        );
        const {opening, postMessage} = await startOpening();

        sendFromEditor({method: 'whiteboard.ready'});
        await clock.tickAsync(0);
        const [sendActivity, sendMercuryState] = subscribe.firstCall.args;

        sendFromEditor({method: 'whiteboard.getContent', id: 'initial-snapshot'});
        await clock.tickAsync(0);
        sendFromEditor({
          method: 'whiteboard.onLoadComplete',
          id: 'initial-load',
          params: {boardUrl},
        });
        sendFromEditor({method: 'whiteboard.onWhiteboardLoaded'});
        await opening;
        postMessage.resetHistory();

        if (reconnect) {
          assert.isFunction(sendMercuryState);
          sendMercuryState('offline');
          sendMercuryState('online');
          assert.deepEqual(
            postMessage.getCalls().map(({args}) => args),
            [
              [{jsonrpc: '2.0', method: 'network.mercuryOffline', params: {}}, editorOrigin],
              [{jsonrpc: '2.0', method: 'network.mercuryOnline', params: {}}, editorOrigin],
            ]
          );
          postMessage.resetHistory();
        }

        sendFromEditor({method: 'whiteboard.getContent', id: 'fresh-snapshot'});
        await clock.tickAsync(0);
        sendActivity('activity during snapshot');
        assert.notCalled(postMessage);

        resolveContent({content: ['fresh content']});
        await clock.tickAsync(0);
        assert.deepEqual(
          postMessage.getCalls().map(({args}) => args),
          [
            [
              {jsonrpc: '2.0', id: 'fresh-snapshot', result: {content: ['fresh content']}},
              editorOrigin,
            ],
            [
              {
                jsonrpc: '2.0',
                method: 'whiteboard.onIncomingBoardMessage',
                params: {message: 'activity during snapshot'},
              },
              editorOrigin,
            ],
          ]
        );

        sendActivity('activity after snapshot');
        assert.deepEqual(postMessage.lastCall.args, [
          {
            jsonrpc: '2.0',
            method: 'whiteboard.onIncomingBoardMessage',
            params: {message: 'activity after snapshot'},
          },
          editorOrigin,
        ]);
      });
    }

    it('detaches host networking and discards a service reply after close', async () => {
      let resolveContent;
      let finishRetirement;

      unsubscribe.returns(
        new Promise((resolve) => {
          finishRetirement = resolve;
        })
      );

      handleRequest.returns(
        new Promise((resolve) => {
          resolveContent = resolve;
        })
      );
      const {opening, postMessage} = await startOpening();

      sendFromEditor({method: 'whiteboard.ready'});
      await clock.tickAsync(0);
      const [sendActivity, sendMercuryState] = subscribe.firstCall.args;

      assert.isFunction(sendMercuryState);
      sendFromEditor({method: 'whiteboard.onLoadComplete', id: 'load-4', params: {boardUrl}});
      sendFromEditor({method: 'whiteboard.onWhiteboardLoaded'});
      await opening;
      sendFromEditor({method: 'whiteboard.getContent', id: 'pending'});
      await clock.tickAsync(0);

      const [, , requestSignal] = handleRequest.firstCall.args;
      const closed = sinon.spy();
      const closing = controller.facade.close().then(closed);

      await clock.tickAsync(0);
      assert.isTrue(requestSignal.aborted);
      assert.calledOnce(unsubscribe);
      resolveContent({content: ['stale content']});
      sendActivity('stale activity');
      sendMercuryState('offline');
      sendMercuryState('online');
      await clock.tickAsync(0);
      assert.isFalse(postMessage.calledWithMatch({id: 'pending'}));
      assert.isFalse(postMessage.calledWithMatch({method: 'whiteboard.onIncomingBoardMessage'}));
      assert.isFalse(postMessage.calledWithMatch({method: 'network.mercuryOffline'}));
      assert.isFalse(postMessage.calledWithMatch({method: 'network.mercuryOnline'}));
      sendFromEditor({method: 'whiteboard.exit', id: 'exit-1', params: {code: 0}});
      await clock.tickAsync(0);
      assert.notCalled(closed);
      finishRetirement();
      await closing;
      assert.calledOnce(closed);
    });
  });
});

describe('Meeting whiteboard snapshot', () => {
  const boardUrl = 'https://board.example.test/channels/first';
  const memberId = 'presenter';
  const localDeviceId = 'local-device';
  const presentingDeviceId = 'presenting-device';

  const scenarios = [
    {
      name: 'uses the presenting device from the grant',
      beneficiary: {id: memberId, deviceUrl: presentingDeviceId},
      expectedDeviceId: presentingDeviceId,
    },
    {
      name: 'uses the sole device listed by the grant',
      beneficiary: {id: memberId, devices: [{url: presentingDeviceId}]},
      expectedDeviceId: presentingDeviceId,
    },
    {name: 'preserves an unknown presenting device', beneficiary: {id: memberId}},
    {
      name: 'does not use a presenting device from an unrelated board',
      beneficiary: {id: memberId, deviceUrl: presentingDeviceId},
      rawBoardUrl: 'https://board.example.test/channels/other',
    },
  ];

  for (const {name, beneficiary, rawBoardUrl = boardUrl, expectedDeviceId} of scenarios) {
    it(name, () => {
      const mediaShares = [
        {name: CONTENT, floor: {disposition: FLOOR_ACTION.RELEASED}},
        {
          name: WHITEBOARD,
          resourceUrl: boardUrl,
          floor: {disposition: FLOOR_ACTION.GRANTED, beneficiary},
        },
      ];
      const parsedLocus = {mediaShares: MediaSharesUtils.parse(mediaShares)};

      mediaShares[1].resourceUrl = rawBoardUrl;
      const meeting = {
        isJoined: () => true,
        isLocusCall: () => false,
        getWhiteboardStartPermission: Meeting.prototype.getWhiteboardStartPermission,
        locusInfo: {mediaShares, parsedLocus},
        selfId: memberId,
        deviceUrl: localDeviceId,
      };

      const result = Meeting.prototype.getWhiteboardSnapshot.call(meeting);

      assert.propertyVal(result, 'status', 'ready');
      assert.propertyVal(result, 'deviceId', localDeviceId);
      assert.include(result.share, {boardUrl, memberId});
      assert.strictEqual(result.share.deviceId, expectedDeviceId);
    });
  }
});

describe('Meeting whiteboard start permission', () => {
  const scenarios = [
    {name: 'allows a participant with sharing permission', expected: 'allowed'},
    {
      name: 'blocks an explicit cross-organization restriction',
      meetingInfo: {orgId: 'external-org', externalUserWBShare: false},
      expected: 'external-organization',
    },
    {
      name: 'allows the same organization despite an external sharing restriction',
      meetingInfo: {orgId: 'local-org', externalUserWBShare: false},
      expected: 'allowed',
    },
    {
      name: 'allows an external participant when the external sharing policy is absent',
      meetingInfo: {orgId: 'external-org'},
      expected: 'allowed',
    },
    {
      name: 'allows an external participant when external sharing is enabled',
      meetingInfo: {orgId: 'external-org', externalUserWBShare: true},
      expected: 'allowed',
    },
    {
      name: 'applies no external veto when the meeting organization is absent',
      meetingInfo: {externalUserWBShare: false},
      expected: 'allowed',
    },
    {
      name: 'blocks a known organization restriction when the participant organization is absent',
      orgId: undefined,
      meetingInfo: {orgId: 'external-org', externalUserWBShare: false},
      expected: 'external-organization',
    },
    {
      name: 'blocks a participant who is away',
      self: {brb: {enabled: true}},
      expected: 'away',
    },
    {
      name: 'allows a participant whose away state is disabled',
      self: {brb: {enabled: false}},
      expected: 'allowed',
    },
    {
      name: 'blocks an interpreter',
      self: {roles: ['ATTENDEE', 'INTERPRETER']},
      expected: 'interpreter',
    },
    {
      name: 'blocks a breakout session',
      breakouts: {sessionType: 'BREAKOUT'},
      expected: 'breakout',
    },
    {
      name: 'uses the explicit Locus sharing restriction',
      self: {isSharingBlocked: true},
      expected: 'sharing-blocked',
    },
    {
      name: 'denies an explicit whiteboard policy restriction',
      selfUserPolicies: {supportWhiteboard: false},
      expected: 'denied',
    },
    {
      name: 'allows sharing when the received policies omit the optional whiteboard field',
      selfUserPolicies: {supportVideo: true},
      expected: 'allowed',
    },
    {
      name: 'allows sharing with a null whiteboard policy and a sharing capability',
      selfUserPolicies: {supportWhiteboard: null},
      expected: 'allowed',
    },
    {
      name: 'still requires the sharing capability if the optional whiteboard field is omitted',
      selfUserPolicies: {},
      inMeetingActions: {canShareWhiteBoard: false},
      expected: 'denied',
    },
    {
      name: 'waits for a missing policy response',
      selfUserPolicies: undefined,
      expected: 'pending',
    },
    {
      name: 'denies a restricted sharing capability',
      inMeetingActions: {canShareWhiteBoard: false},
      expected: 'denied',
    },
    {
      name: 'waits for a missing sharing capability',
      inMeetingActions: {canShareWhiteBoard: null},
      expected: 'pending',
    },
  ];

  for (const {name, expected, self = {}, ...overrides} of scenarios) {
    it(name, () => {
      const meeting = {
        orgId: 'local-org',
        meetingInfo: {orgId: 'local-org'},
        selfUserPolicies: {supportWhiteboard: true},
        inMeetingActions: {canShareWhiteBoard: true},
        locusInfo: {parsedLocus: {self: {roles: ['ATTENDEE'], ...self}}},
        breakouts: {sessionType: 'MAIN'},
        ...overrides,
      };

      assert.strictEqual(Meeting.prototype.getWhiteboardStartPermission.call(meeting), expected);
    });
  }

  describe('background meeting info lookup', () => {
    let sandbox;
    let clock;
    let meeting;
    let fetchMeetingInfo;
    const locusId = 'active-locus';
    const destination = 'meeting@example.test';
    const extraParams = {locale: 'en_US'};
    const meetingInfo = {meetingNumber: '123', permissionToken: 'fixture-token'};

    beforeEach(() => {
      sandbox = sinon.createSandbox();
      clock = sandbox.useFakeTimers();
      fetchMeetingInfo = sandbox.stub().resolves({body: meetingInfo, url: 'fixture-lookup-url'});
      meeting = Object.assign(Object.create(Meeting.prototype), {
        attrs: {meetingInfoProvider: {fetchMeetingInfo}},
        whiteboardController: {
          hasSharingAdapter: true,
          reset: sandbox.stub(),
          reconcile: sandbox.stub(),
        },
        whiteboardLifecycle: 0,
        locusId,
        destination,
        destinationType: 'SIP_URI',
        callStateForMetrics: {correlationId: 'fixture-correlation-id'},
        meetingInfoExtraParams: extraParams,
        isJoined: () => true,
        getWhiteboardSnapshot: sandbox.stub().returns({status: 'synchronizing'}),
        parseMeetingInfo: sandbox.stub(),
        updateMeetingActions: sandbox.stub(),
        inMeetingActions: {canShareWhiteBoard: true, get: () => ({canShareWhiteBoard: true})},
        trigger: sandbox.stub(),
      });
      Object.defineProperty(meeting, 'config', {value: {}});
      meeting.setMeetingInfo = sandbox.stub().callsFake((details) => {
        meeting.meetingInfo = details;
        meeting.selfUserPolicies = {};
      });
      sandbox.stub(LoggerProxy.logger, 'warn');
      sandbox.stub(LoggerProxy.logger, 'debug');
    });

    afterEach(() => sandbox.restore());

    it('starts one permission lookup while an ongoing meeting is synchronizing', async () => {
      meeting.refreshWhiteboardStartPermission();
      meeting.getWhiteboardSnapshot.returns({status: 'ready', share: null});
      meeting.refreshWhiteboardStartPermission();

      assert.calledOnceWithExactly(
        fetchMeetingInfo,
        destination,
        'SIP_URI',
        null,
        null,
        undefined,
        locusId,
        extraParams,
        {meetingId: undefined, sendCAevents: false, correlationId: 'fixture-correlation-id'},
        null,
        null,
        null
      );
      await clock.tickAsync(0);
      assert.calledOnceWithExactly(meeting.setMeetingInfo, meetingInfo, 'fixture-lookup-url');
      assert.strictEqual(meeting.getWhiteboardStartPermission(), 'allowed');
    });

    it('starts the first lookup on facade access after join even without an active board', async () => {
      meeting.whiteboardController = undefined;
      meeting.getWhiteboardSnapshot.resetBehavior();
      meeting.getWhiteboardSnapshot.callsFake(() => ({
        status: 'ready',
        share: null,
        hasContentShare: false,
        startPermission: meeting.getWhiteboardStartPermission(),
        memberId: 'fixture-member',
        deviceId: 'fixture-device',
      }));
      sandbox.stub(global, 'window').value({
        location: new URL('https://whiteboard-sdk.webex.com/'),
        isSecureContext: true,
      });
      const facade = meeting.whiteboard;

      assert.strictEqual(meeting.whiteboard, facade);
      assert.propertyVal(facade.getState(), 'startBlockedReason', 'pending');
      assert.notCalled(fetchMeetingInfo);
      await clock.tickAsync(0);
      assert.calledOnce(fetchMeetingInfo);
      assert.propertyVal(facade.getState(), 'canStartSharing', true);
    });

    it('coalesces a single transient retry and resumes it on a connected network', async () => {
      fetchMeetingInfo.onFirstCall().rejects({statusCode: 503});
      meeting.refreshWhiteboardStartPermission();
      meeting.networkStatus = NETWORK_STATUS.DISCONNECTED;
      await clock.tickAsync(2_000);

      assert.calledOnce(fetchMeetingInfo);
      assert.strictEqual(meeting.getWhiteboardStartPermission(), 'pending');
      meeting.setNetworkStatus(NETWORK_STATUS.CONNECTED);
      meeting.refreshWhiteboardStartPermission();
      await clock.tickAsync(0);

      assert.calledTwice(fetchMeetingInfo);
      assert.strictEqual(meeting.getWhiteboardStartPermission(), 'allowed');
    });

    for (const [name, error, attempts] of [
      ['a failed retry', {statusCode: 503}, 2],
      ['a permission denial', {statusCode: 401}, 1],
      ['a capped service backoff', {statusCode: 429, headers: {'retry-after': '300'}}, 1],
      ['a CAPTCHA challenge', new MeetingInfoV2CaptchaError(0, {}), 1],
    ]) {
      it(`keeps join state intact and reports unavailable after ${name}`, async () => {
        fetchMeetingInfo.rejects(error);
        meeting.refreshWhiteboardStartPermission();
        await clock.tickAsync(30_000);
        meeting.refreshWhiteboardStartPermission();

        assert.callCount(fetchMeetingInfo, attempts);
        assert.notCalled(meeting.parseMeetingInfo);
        assert.notCalled(meeting.updateMeetingActions);
        assert.isUndefined(meeting.requiredCaptcha);
        assert.strictEqual(meeting.getWhiteboardStartPermission(), 'unavailable');
        assert.calledOnceWithExactly(meeting.trigger, EVENT_TRIGGERS.MEETING_ACTIONS_UPDATE, {
          canShareWhiteBoard: true,
        });
        meeting.selfUserPolicies = {};
        assert.strictEqual(meeting.getWhiteboardStartPermission(), 'allowed');
      });
    }

    it('cancels the pending retry when the meeting is reset', async () => {
      fetchMeetingInfo.rejects({statusCode: 503});
      meeting.refreshWhiteboardStartPermission();
      await clock.tickAsync(0);
      meeting.resetWhiteboard();
      await clock.tickAsync(2_000);

      assert.calledOnce(fetchMeetingInfo);
      assert.notCalled(meeting.trigger);
    });

    for (const [name, invalidate, permission] of [
      ['the meeting resets', (instance) => instance.resetWhiteboard(), 'pending'],
      [
        'the Locus changes',
        (instance) => {
          instance.locusId = 'another-locus';
        },
        'pending',
      ],
      [
        'an authoritative policy arrives',
        (instance) => {
          instance.selfUserPolicies = {};
        },
        'allowed',
      ],
      [
        'newer meeting info arrives',
        (instance) => {
          instance.meetingInfo = {meetingNumber: '123'};
        },
        'unavailable',
      ],
    ]) {
      it(`ignores a previously requested lookup result after ${name}`, async () => {
        meeting.refreshWhiteboardStartPermission();
        invalidate(meeting);
        await clock.tickAsync(0);

        assert.notCalled(meeting.parseMeetingInfo);
        assert.notCalled(meeting.setMeetingInfo);
        assert.strictEqual(meeting.getWhiteboardStartPermission(), permission);
      });
    }
  });
});

describe('Meeting whiteboard PDF download permission', () => {
  const boardUrl = 'https://board.example.test/channels/active';
  const settingsFor = (value) => ({'enable-whiteboard-save-as-pdf': {value}});
  const ready = {status: 'ready', hasContentShare: false, share: {boardUrl}};

  for (const [label, overrides, expected] of [
    ['allows a participant when the received organization setting uses its default', {}, true],
    [
      'allows a participant when the organization setting is true',
      {settings: settingsFor(true)},
      true,
    ],
    ['accepts the WDM string form of true', {settings: settingsFor(' True ')}, true],
    ['blocks an organization denial', {settings: settingsFor(false)}, false],
    ['blocks a WDM string denial', {settings: settingsFor('false')}, false],
    ['blocks an invalid policy value', {settings: settingsFor(1)}, false],
    ['waits for the device settings', {settings: undefined}, false],
    ['requires a registered device', {registered: false}, false],
    ['requires the device organization', {orgId: undefined}, false],
    ['requires the meeting organization', {meetingInfo: {}}, false],
    [
      'blocks export for a restricted external participant',
      {meetingInfo: {orgId: 'external-org', externalUserWBSave: false}},
      false,
    ],
    [
      'allows export for an external participant with meeting permission',
      {meetingInfo: {orgId: 'external-org', externalUserWBSave: true, externalUserWBShare: false}},
      true,
    ],
    [
      'uses the default meeting policy if the external setting is omitted',
      {meetingInfo: {orgId: 'external-org'}},
      true,
    ],
    [
      'blocks export while the meeting is synchronizing',
      {snapshot: {status: 'synchronizing'}},
      false,
    ],
    [
      'blocks export from a replaced editor',
      {snapshot: {...ready, share: {boardUrl: `${boardUrl}-replacement`}}},
      false,
    ],
  ]) {
    it(label, () => {
      const {
        snapshot = ready,
        meetingInfo = {orgId: 'local-org', externalUserWBSave: false},
        ...deviceOverrides
      } = overrides;
      const device = {registered: true, orgId: 'local-org', settings: {}, ...deviceOverrides};
      const meeting = {
        meetingInfo,
        getWhiteboardSnapshot: () => snapshot,
        getWebexObject: () => ({internal: {device}}),
      };

      assert.strictEqual(
        Meeting.prototype.canDownloadWhiteboardPdf.call(meeting, boardUrl),
        expected
      );
    });
  }
});

describe('Whiteboard SDK host session', () => {
  const boardUrl = 'https://board.example.test/channels/first';
  const socketUrl = 'wss://mercury.example.test/socket';
  const userId = '39d86081-29ad-4bb2-bab3-d963ac820082';
  const key = 'fixture-encryption-key';
  const format = {version: 'v7', capabilities: []};

  function fixture() {
    const connection = {
      binding: 'fixture-binding',
      connected: true,
      socket: new Socket(),
      on: sinon.spy(),
      off: sinon.spy(),
      disconnect: sinon.stub().resolves(),
    };
    const channels = new Map();
    const request = sinon.stub();
    const encryptText = sinon.stub().resolves('encrypted draft');
    const decryptText = sinon.stub().resolves('persisted native string');
    const publishEncrypted = sinon.stub().resolves();
    const getChannel = sinon.stub().resolves({
      channelUrl: boardUrl,
      channelId: 'first',
      defaultEncryptionKeyUrl: key,
      format,
    });

    const register = request
      .withArgs(sinon.match({method: 'POST', uri: `${boardUrl}/register`}))
      .resolves({body: {webSocketUrl: socketUrl, binding: connection.binding}});
    const getContents = request
      .withArgs(sinon.match({method: 'GET', uri: `${boardUrl}/contents`}))
      .resolves({body: {items: []}});
    request
      .withArgs(sinon.match({method: 'POST', uri: `${boardUrl}/contents`}))
      .resolves({body: {}});

    const webex = {
      request,
      internal: {
        services: {
          getServiceFromUrl: (url) =>
            new URL(url).origin === new URL(boardUrl).origin ? {name: 'board'} : undefined,
          isValidHost: sinon.stub().callsFake((host) => host === 'mercury.example.test'),
        },
        device: {userId, deviceType: 'BROWSER', webSocketUrl: 'wss://device.example.test/socket'},
        encryption: {encryptText, decryptText},
        board: {
          getChannel,
          config: {numberContentsPerPageForGet: 100, numberContentsPerPageForAdd: 100},
          realtime: {
            connectByOpenNewMercuryConnection: sinon.stub().resolves(),
            publishEncrypted,
            realtimeChannels: {
              get: (id) => channels.get(id),
              add: ({channelId}) => channels.set(channelId, connection),
              remove: (id) => channels.delete(id),
            },
          },
        },
      },
    };
    return {
      webex,
      connection,
      channels,
      request,
      register,
      getContents,
      getChannel,
      encryptText,
      decryptText,
      publishEncrypted,
    };
  }

  function captureActivity(connection, payload) {
    const envelope = {
      headers: {route: connection.binding},
      data: {
        eventType: 'board.activity',
        envelope: {channelId: 'first', encryptionKeyUrl: key},
        payload,
      },
    };

    connection.socket.emit('message', {data: envelope});

    return envelope;
  }

  function completeActivity(connection, envelope, payload = envelope.data.payload) {
    const [, receive] = connection.on.withArgs('event:board.activity').firstCall.args;

    envelope.data.payload = payload;
    receive(envelope);
  }

  [
    ['https://whiteboard-sdk.webex.com/samples/browser-plugin-meetings/', true],
    ['https://pr-preview.example.test/samples/browser-plugin-meetings/', false],
  ].forEach(([appUrl, canStartSharing]) => {
    it(`opens a confirmed shared board on ${appUrl} using SDK sign-in`, async () => {
      const {webex, register, getContents} = fixture();
      const sandbox = sinon.createSandbox();
      const clock = sandbox.useFakeTimers();
      const frame = document.createElement('iframe');
      const host = frame.ownerDocument.defaultView;
      const editorOrigin = 'https://whiteboard.webex.com';
      let startPermission = 'pending';
      const fetchMeetingInfoInternal = sandbox.stub().callsFake(async () => {
        startPermission = 'allowed';
      });

      webex.internal.services.get = sandbox.stub().returns(editorOrigin);
      Object.assign(webex.internal.device, {registered: true, orgId: 'local-org', settings: {}});
      sandbox.stub(global, 'window').value({location: new URL(appUrl), isSecureContext: true});
      sandbox.stub(frame, 'getBoundingClientRect').returns({width: 640, height: 480});
      document.body.appendChild(frame);

      const meeting = {
        selfId: 'viewer',
        locusId: 'active-locus',
        meetingInfo: {orgId: 'local-org'},
        isJoined: () => true,
        fetchMeetingInfoInternal,
        getWebexObject: () => webex,
        canDownloadWhiteboardPdf: Meeting.prototype.canDownloadWhiteboardPdf,
        refreshWhiteboardStartPermission: Meeting.prototype.refreshWhiteboardStartPermission,
        clearWhiteboardPermissionLookup: Meeting.prototype.clearWhiteboardPermissionLookup,
        runWhiteboardPermissionLookup: Meeting.prototype.runWhiteboardPermissionLookup,
        getWhiteboardStartPermission: () => startPermission,
        getWhiteboardSnapshot: () => ({
          status: 'ready',
          hasContentShare: false,
          startPermission,
          share: {boardUrl, memberId: 'presenter'},
          memberId: 'viewer',
          deviceId: 'viewer-device',
        }),
        members: {membersCollection: {get: () => ({name: 'Fixture viewer'})}},
      };
      const facade = Object.getOwnPropertyDescriptor(Meeting.prototype, 'whiteboard').get.call(
        meeting
      );
      const receiveFromEditor = (message) => {
        host.dispatchEvent(
          new host.MessageEvent('message', {
            origin: editorOrigin,
            source: frame.contentWindow,
            data: {jsonrpc: '2.0', ...message},
          })
        );
      };

      try {
        assert.deepEqual(facade.getState(), {
          status: 'ready',
          hasShare: true,
          canStartSharing: false,
          canStopSharing: false,
          startBlockedReason: canStartSharing ? 'pending' : 'unavailable',
        });
        assert.notCalled(webex.internal.services.get);
        const opening = facade.open({iframe: frame});

        opening.catch(() => undefined);
        await clock.tickAsync(0);
        assert.calledOnceWithExactly(webex.internal.services.get, 'webex-devices-client');
        assert.strictEqual(frame.getAttribute('src'), `${editorOrigin}/webview.html?iframe=true`);
        assert.strictEqual(frame.referrerPolicy, 'origin');
        const postMessage = sandbox.stub(frame.contentWindow, 'postMessage');

        receiveFromEditor({method: 'whiteboard.ready'});
        await clock.tickAsync(0);
        assert.calledOnceWithExactly(
          postMessage,
          sinon.match({
            method: 'whiteboard.setWebexContext',
            params: sinon.match({boardUrl, useHostNetworking: true, userId}),
          }),
          editorOrigin
        );
        assert.notProperty(postMessage.firstCall.args[0].params, 'ciToken');

        receiveFromEditor({
          method: 'whiteboard.getCapability',
          id: 'pdf-export-capability',
          params: {capabilities: ['warhol-download']},
        });
        await clock.tickAsync(0);
        assert.calledWithExactly(
          postMessage,
          {
            jsonrpc: '2.0',
            id: 'pdf-export-capability',
            result: {capabilities: {'warhol-download': 'true'}},
          },
          editorOrigin
        );

        receiveFromEditor({method: 'whiteboard.getContent', id: 'snapshot'});
        await clock.tickAsync(0);
        assert.calledOnce(register);
        assert.calledOnce(getContents);
        receiveFromEditor({method: 'whiteboard.onLoadComplete', id: 'loaded', params: {boardUrl}});
        receiveFromEditor({method: 'whiteboard.onWhiteboardLoaded'});
        assert.deepEqual(await opening, {status: 'ready', canStopSharing: false});
        assert.propertyVal(facade.getState(), 'canStartSharing', canStartSharing);

        if (canStartSharing) {
          assert.calledOnce(fetchMeetingInfoInternal);
        } else {
          assert.notCalled(fetchMeetingInfoInternal);
          const error = await assert.isRejected(facade.createAndShare());

          assert.propertyVal(error, 'code', 'WHITEBOARD_UNAVAILABLE');
        }
      } finally {
        const closing = facade.close();

        await clock.tickAsync(3_000);
        await closing;
        frame.remove();
        sandbox.restore();
      }
    });
  });

  [
    ['http://preview.example.test/meetings/', true],
    ['https://preview.example.test/meetings/', false],
  ].forEach(([appUrl, isSecureContext]) => {
    it(`keeps editor networking unavailable for ${appUrl} in an unsupported context`, async () => {
      const getWebexObject = sinon.stub();
      const sandbox = sinon.createSandbox();
      const frame = document.createElement('iframe');

      sandbox.stub(global, 'window').value({location: new URL(appUrl), isSecureContext});
      document.body.appendChild(frame);
      const meeting = {
        getWebexObject,
        getWhiteboardSnapshot: () => ({
          status: 'ready',
          hasContentShare: false,
          startPermission: 'allowed',
          share: {boardUrl, memberId: 'presenter'},
        }),
      };

      try {
        const facade = Object.getOwnPropertyDescriptor(Meeting.prototype, 'whiteboard').get.call(
          meeting
        );
        const error = await assert.isRejected(facade.open({iframe: frame}));

        assert.propertyVal(error, 'code', 'WHITEBOARD_UNAVAILABLE');
        assert.notCalled(getWebexObject);
        assert.isFalse(frame.hasAttribute('src'));
      } finally {
        frame.remove();
        sandbox.restore();
      }
    });
  });

  it('keeps the editor download capability disabled if no download permission is supplied', async () => {
    const {webex} = fixture();
    const session = createHostWhiteboardSession(webex, boardUrl);
    const {signal} = new AbortController();

    try {
      const response = await session.networking.handleRequest(
        'whiteboard.getCapability',
        {capabilities: ['warhol-download']},
        signal
      );

      assert.deepEqual(response, {capabilities: {'warhol-download': 'false'}});
    } finally {
      await session.close();
    }
  });

  it('only advertises the editor download capability while the current policy allows it', async () => {
    const {webex} = fixture();
    const canDownloadPdf = sinon.stub().returns(true);
    const session = createHostWhiteboardSession(webex, boardUrl, undefined, canDownloadPdf);
    const {signal} = new AbortController();
    const getCapabilities = () =>
      session.networking.handleRequest(
        'whiteboard.getCapability',
        {capabilities: ['warhol-download', 'unrelated-capability']},
        signal
      );

    try {
      assert.notCalled(canDownloadPdf);
      assert.deepEqual(await getCapabilities(), {
        capabilities: {'warhol-download': 'true', 'unrelated-capability': 'false'},
      });
      assert.calledOnceWithExactly(canDownloadPdf);

      canDownloadPdf.returns(false);
      assert.deepEqual(await getCapabilities(), {
        capabilities: {'warhol-download': 'false', 'unrelated-capability': 'false'},
      });
    } finally {
      await session.close();
    }
  });

  it('loads a snapshot from a catalog host with a distinct socket path and relays activity', async () => {
    const {
      webex,
      connection,
      channels,
      request,
      getContents,
      getChannel,
      encryptText,
      decryptText,
      publishEncrypted,
    } = fixture();
    const activity = {operation: 'fixture stroke'};
    const received = sinon.spy();

    getContents.callsFake(async () => {
      const [, receive] = connection.on.withArgs('event:board.activity').firstCall.args;
      const data = {
        eventType: 'board.activity',
        payload: activity,
        envelope: {channelId: 'first', encryptionKeyUrl: key},
      };

      ['unrelated-binding', connection.binding].forEach((route) => {
        const envelope = {headers: {route}, data};

        connection.socket.emit('message', {data: envelope});
        receive(envelope);
      });

      return {body: {items: [{encryptionKeyUrl: key, payload: 'encrypted snapshot'}]}};
    });
    const {signal} = new AbortController();
    const session = createHostWhiteboardSession(webex, boardUrl, 'Fixture user');

    assert.notCalled(getChannel);
    assert.notCalled(request);

    try {
      const context = await session.getContext(signal);

      assert.include(context, {userId, userName: 'Fixture user'});
      assert.deepEqual(context.boardChannel, {channelUrl: boardUrl, format});
      assert.notProperty(context, 'ciToken');
      assert.notCalled(request);

      session.networking.subscribe(received);
      assert.deepEqual(
        await session.networking.handleRequest('whiteboard.getContent', {}, signal),
        {
          content: ['persisted native string'],
        }
      );
      assert.calledOnceWithExactly(webex.internal.services.isValidHost, 'mercury.example.test');
      assert.calledOnceWithExactly(decryptText, key, 'encrypted snapshot');
      assert.calledOnceWithExactly(received, JSON.stringify(activity));

      await session.networking.handleRequest(
        'whiteboard.addContents',
        {messages: ['native draft'], format},
        signal
      );
      assert.calledOnceWithExactly(encryptText, key, 'native draft');
      assert.calledWithMatch(request, {
        method: 'POST',
        uri: `${boardUrl}/contents`,
        body: [
          {
            payload: 'encrypted draft',
            format,
            contentType: 'STRING',
            encryptionKeyUrl: key,
            device: 'BROWSER',
          },
        ],
      });

      encryptText.resolves('encrypted activity');
      await session.networking.handleRequest(
        'whiteboard.publishRealtimeMessage',
        {message: 'native activity'},
        signal
      );
      assert.calledWithExactly(encryptText, key, 'native activity');
      assert.calledOnceWithExactly(
        publishEncrypted,
        sinon.match({channelId: 'first'}),
        {payload: 'encrypted activity', encryptionKeyUrl: key},
        'STRING'
      );
    } finally {
      await session.close();
    }

    assert.calledOnce(connection.disconnect);
    assert.isFalse(channels.has('first'));
  });

  it('reloads after a sequence gap on the connected socket and drops superseded activity', async () => {
    const {webex, connection, getContents, register, decryptText, publishEncrypted} = fixture();
    const {signal} = new AbortController();
    const session = createHostWhiteboardSession(webex, boardUrl);
    const received = sinon.spy();
    const mercuryState = sinon.spy();
    let beganSnapshot;
    let finishSnapshot;
    const snapshotStarted = new Promise((resolve) => {
      beganSnapshot = resolve;
    });

    getContents.onSecondCall().callsFake(() => {
      beganSnapshot();

      return new Promise((resolve) => {
        finishSnapshot = resolve;
      });
    });
    getContents.onThirdCall().resolves({
      body: {items: [{payload: 'encrypted current snapshot', encryptionKeyUrl: key}]},
    });
    decryptText.withArgs(key, 'encrypted current snapshot').resolves('current snapshot');
    session.networking.subscribe(received, mercuryState);

    try {
      await session.networking.handleRequest('whiteboard.getContent', {}, signal);
      const emitSequenceMismatch = () => connection.socket.emit('sequence-mismatch');
      const [, receive] = connection.on.withArgs('event:board.activity').firstCall.args;
      const sendActivity = (message) => {
        const envelope = {
          headers: {route: connection.binding},
          data: {
            eventType: 'board.activity',
            envelope: {channelId: 'first', encryptionKeyUrl: key},
            payload: {message},
          },
        };

        connection.socket.emit('message', {data: envelope});
        receive(envelope);
      };

      emitSequenceMismatch();
      emitSequenceMismatch();
      assert.isTrue(connection.connected);
      assert.deepEqual(mercuryState.args, [['offline'], ['online']]);
      const reload = session.networking.handleRequest('whiteboard.getContent', {}, signal);

      reload.catch(() => undefined);
      await snapshotStarted;
      sendActivity('superseded activity');
      emitSequenceMismatch();
      sendActivity('current activity');
      assert.deepEqual(mercuryState.args, [['offline'], ['online']]);
      const blockedWrite = await assert.isRejected(
        session.networking.handleRequest(
          'whiteboard.publishRealtimeMessage',
          {message: 'before reload'},
          signal
        )
      );

      assert.propertyVal(blockedWrite, 'code', 'WHITEBOARD_STATE_UNAVAILABLE');
      assert.notCalled(received);
      finishSnapshot({
        body: {items: [{payload: 'encrypted superseded snapshot', encryptionKeyUrl: key}]},
      });
      assert.deepEqual(await reload, {content: ['current snapshot']});
      assert.callCount(getContents, 3);
      assert.calledOnce(register);
      assert.calledOnceWithExactly(received, JSON.stringify({message: 'current activity'}));
      await session.networking.handleRequest(
        'whiteboard.publishRealtimeMessage',
        {message: 'after reload'},
        signal
      );
      assert.calledOnce(publishEncrypted);
    } finally {
      await session.close();
    }
  });

  it('delivers Board activity in socket order when Mercury finishes the second transform first', async () => {
    const {webex, connection} = fixture();
    const session = createHostWhiteboardSession(webex, boardUrl);
    const {signal} = new AbortController();
    const received = sinon.spy();
    const clock = sinon.useFakeTimers();

    session.networking.subscribe(received);
    try {
      await session.networking.handleRequest('whiteboard.getContent', {}, signal);
      const first = captureActivity(connection, 'first ciphertext');
      const second = captureActivity(connection, 'second ciphertext');

      second.data = {...second.data, payload: {message: 'second'}};
      completeActivity(connection, second);
      connection.socket.emit('message', {data: second});
      completeActivity(connection, second);
      await clock.tickAsync(0);
      assert.notCalled(received);

      completeActivity(connection, first, {message: 'first'});
      await clock.tickAsync(0);
      assert.deepEqual(received.args, [['{"message":"first"}'], ['{"message":"second"}']]);
    } finally {
      await session.close();
      clock.restore();
    }
  });

  for (const failure of ['invalid activity', 'failed decryption', 'stalled transform']) {
    it(`recovers a live board from ${failure} without delivering superseded activity`, async () => {
      const {webex, connection, decryptText, getContents} = fixture();
      const session = createHostWhiteboardSession(webex, boardUrl);
      const {signal} = new AbortController();
      const received = sinon.spy();
      const mercuryState = sinon.spy();
      const clock = sinon.useFakeTimers();

      decryptText.withArgs(key, 'unreadable ciphertext').rejects(new Error('Fixture error'));
      session.networking.subscribe(received, mercuryState);
      try {
        await session.networking.handleRequest('whiteboard.getContent', {}, signal);
        const original = captureActivity(
          connection,
          failure === 'invalid activity' ? null : 'unreadable ciphertext'
        );

        if (failure === 'failed decryption') completeActivity(connection, original);
        if (failure === 'stalled transform') {
          await clock.tickAsync(14_999);
          assert.notCalled(mercuryState);
          await clock.tickAsync(1);
        } else {
          await clock.tickAsync(0);
        }
        assert.deepEqual(mercuryState.args, [['offline'], ['online']]);
        assert.notCalled(received);

        await session.networking.handleRequest('whiteboard.getContent', {}, signal);
        completeActivity(connection, original, {message: 'superseded'});
        const current = captureActivity(connection, 'current ciphertext');

        completeActivity(connection, current, {message: 'current'});
        await clock.tickAsync(0);
        assert.calledTwice(getContents);
        assert.calledOnceWithExactly(received, '{"message":"current"}');
      } finally {
        await session.close();
        clock.restore();
      }
    });
  }

  it('follows a validated Board pagination cursor without adding the first page query again', async () => {
    const {webex, request, getContents, decryptText} = fixture();
    const session = createHostWhiteboardSession(webex, boardUrl);
    const {signal} = new AbortController();
    const next = `${boardUrl}/contents?contentsLimit=100&cursor=opaque%3Dvalue`;
    const secondPage = request.withArgs(sinon.match({method: 'GET', uri: next}));

    getContents.resolves({
      headers: {link: `<${next}>; rel="next"`},
      body: {items: [{encryptionKeyUrl: key, payload: 'first page'}]},
    });
    secondPage.resolves({body: {items: [{encryptionKeyUrl: key, payload: 'second page'}]}});
    decryptText.withArgs(key, 'first page').resolves('first');
    decryptText.withArgs(key, 'second page').resolves('second');
    session.networking.subscribe(sinon.spy());

    try {
      assert.deepEqual(
        await session.networking.handleRequest('whiteboard.getContent', {}, signal),
        {content: ['first', 'second']}
      );
      assert.calledOnceWithExactly(getContents, {
        method: 'GET',
        uri: `${boardUrl}/contents`,
        qs: {contentsLimit: 100},
        disableTransform: true,
      });
      assert.calledOnceWithExactly(secondPage, {method: 'GET', uri: next, disableTransform: true});
    } finally {
      await session.close();
    }
  });

  it('encrypts and publishes outgoing Board activity in RPC order', async () => {
    const {webex, encryptText, publishEncrypted} = fixture();
    const session = createHostWhiteboardSession(webex, boardUrl);
    const {signal} = new AbortController();
    const clock = sinon.useFakeTimers();
    let finishEncrypting;
    let finishPublishing;

    encryptText.withArgs(key, 'first').returns(
      new Promise((resolve) => {
        finishEncrypting = resolve;
      })
    );
    encryptText.withArgs(key, 'second').resolves('encrypted second');
    publishEncrypted.onFirstCall().returns(
      new Promise((resolve) => {
        finishPublishing = resolve;
      })
    );
    session.networking.subscribe(sinon.spy());

    try {
      await session.networking.handleRequest('whiteboard.getContent', {}, signal);
      const outgoing = ['first', 'second'].map((message) =>
        session.networking.handleRequest('whiteboard.publishRealtimeMessage', {message}, signal)
      );
      const published = Promise.all(outgoing);

      published.catch(() => undefined);
      await clock.tickAsync(0);
      assert.calledOnceWithExactly(encryptText, key, 'first');
      assert.notCalled(publishEncrypted);
      finishEncrypting('encrypted first');
      await clock.tickAsync(0);
      assert.calledOnceWithExactly(encryptText, key, 'first');
      assert.calledOnce(publishEncrypted);
      finishPublishing();
      await published;
      assert.deepEqual(
        publishEncrypted.getCalls().map(({args}) => args[1].payload),
        ['encrypted first', 'encrypted second']
      );
    } finally {
      await session.close();
      clock.restore();
    }
  });

  it('publishes for the recovered socket without sending activity encrypted before the gap', async () => {
    const {webex, connection, encryptText, publishEncrypted} = fixture();
    const session = createHostWhiteboardSession(webex, boardUrl);
    const {signal} = new AbortController();
    const clock = sinon.useFakeTimers();
    let finishEncrypting;

    encryptText.withArgs(key, 'stale').returns(
      new Promise((resolve) => {
        finishEncrypting = resolve;
      })
    );
    session.networking.subscribe(sinon.spy());

    try {
      await session.networking.handleRequest('whiteboard.getContent', {}, signal);
      const stale = assert.isRejected(
        session.networking.handleRequest(
          'whiteboard.publishRealtimeMessage',
          {message: 'stale'},
          signal
        )
      );

      await clock.tickAsync(0);
      assert.calledOnceWithExactly(encryptText, key, 'stale');
      connection.socket.emit('sequence-mismatch');
      await stale;
      await session.networking.handleRequest('whiteboard.getContent', {}, signal);
      await session.networking.handleRequest(
        'whiteboard.publishRealtimeMessage',
        {message: 'current'},
        signal
      );
      finishEncrypting('encrypted stale');
      await clock.tickAsync(0);
      assert.calledOnceWithExactly(
        publishEncrypted,
        sinon.match({channelId: 'first'}),
        {payload: 'encrypted draft', encryptionKeyUrl: key},
        'STRING'
      );
    } finally {
      await session.close();
      clock.restore();
    }
  });

  for (const terminal of ['offline.permanent', 'offline.replaced']) {
    it(`retires only the owned Board connection on ${terminal}`, async () => {
      const {webex, connection, channels} = fixture();
      const session = createHostWhiteboardSession(webex, boardUrl);
      const {signal} = new AbortController();
      const mercuryState = sinon.spy();

      session.networking.subscribe(sinon.spy(), mercuryState);
      try {
        await session.networking.handleRequest('whiteboard.getContent', {}, signal);
        const [, retire] = connection.on.withArgs(terminal).firstCall.args;

        retire();
        assert.notCalled(mercuryState);
        assert.notCalled(connection.disconnect);

        connection.connected = false;
        connection.on.withArgs('offline').firstCall.args[1]();
        if (terminal === 'offline.replaced') {
          retire({code: 4001});
          assert.calledOnceWithExactly(mercuryState, 'offline');
        }
        retire();
        assert.deepEqual(mercuryState.args, [['offline'], ['terminal']]);
        await session.close();
        assert.calledOnce(connection.disconnect);
        assert.isFalse(channels.has('first'));
        assert.calledOnceWithExactly(connection.off.withArgs(terminal), terminal, retire);
      } finally {
        await session.close();
      }
    });
  }

  for (const reconnects of [true, false]) {
    it(`${reconnects ? 'cancels' : 'enforces'} the Board deadline when reconnect ${
      reconnects ? 'succeeds' : 'never completes'
    }`, async () => {
      const {webex, connection} = fixture();
      const session = createHostWhiteboardSession(webex, boardUrl);
      const {signal} = new AbortController();
      const mercuryState = sinon.spy();
      const clock = sinon.useFakeTimers();

      session.networking.subscribe(sinon.spy(), mercuryState);
      try {
        await session.networking.handleRequest('whiteboard.getContent', {}, signal);
        connection.connected = false;
        connection.on.withArgs('offline').firstCall.args[1]();
        await clock.tickAsync(59_999);
        assert.calledOnceWithExactly(mercuryState, 'offline');
        assert.notCalled(connection.disconnect);

        if (reconnects) {
          connection.connected = true;
          connection.on.withArgs('online').firstCall.args[1]();
        }
        await clock.tickAsync(1);

        assert.deepEqual(mercuryState.args, [['offline'], [reconnects ? 'online' : 'terminal']]);
        if (reconnects) assert.notCalled(connection.disconnect);
        else assert.calledOnce(connection.disconnect);
      } finally {
        await session.close();
        clock.restore();
      }
    });
  }

  ['sequence gap', 'socket reconnect', 'socket switchover'].forEach((recovery) => {
    it(`drops activity decrypted after a ${recovery} when it arrived before recovery`, async () => {
      const {webex, connection} = fixture();
      const {signal} = new AbortController();
      const session = createHostWhiteboardSession(webex, boardUrl);
      const received = sinon.spy();
      const mercuryState = sinon.spy();
      let decryptStarted;
      let resolveDecryption;
      const decrypting = new Promise((resolve) => {
        decryptStarted = resolve;
      });
      const board = {
        processActivityEvent: Board.prototype.processActivityEvent,
        decryptSingleContent: (_key, payload) => {
          if (payload === 'before recovery') {
            decryptStarted();

            return new Promise((resolve) => {
              resolveDecryption = resolve;
            });
          }

          return Promise.resolve({message: payload});
        },
      };
      const mercury = {
        webex: {internal: {board}},
        _getEventHandlers: Mercury.prototype._getEventHandlers,
        _setTimeOffset: sinon.spy(),
        _applyOverrides: sinon.spy(),
        _emit(name, envelope) {
          if (name === 'event:board.activity') {
            connection.on.withArgs(name).firstCall.args[1](envelope);
          }
        },
      };
      const prepareSocket = (socket) => {
        socket.logger = {debug: sinon.spy(), warn: sinon.spy()};
        sinon.stub(socket, '_acknowledge');

        return socket;
      };
      const emitActivity = (socket, sequenceNumber, payload) => {
        let processing;

        socket.prependOnceListener('message', (event) => {
          processing = Mercury.prototype._onmessage.call(mercury, event);
        });
        socket.onmessage({
          data: JSON.stringify({
            sequenceNumber,
            headers: {route: connection.binding},
            data: {
              eventType: 'board.activity',
              envelope: {channelId: 'first', encryptionKeyUrl: key},
              payload,
            },
          }),
        });

        return processing;
      };

      session.networking.subscribe(received, mercuryState);
      try {
        await session.networking.handleRequest('whiteboard.getContent', {}, signal);
        const originalSocket = prepareSocket(connection.socket);
        const oldActivity = emitActivity(originalSocket, 8, 'before recovery');

        await decrypting;
        if (recovery === 'sequence gap') {
          await emitActivity(originalSocket, 10, 'current activity');
        } else {
          const replacement = prepareSocket(new Socket());
          const observeSocket = connection.on.withArgs('change:socket').firstCall.args[1];

          if (recovery === 'socket reconnect') {
            connection.connected = false;
            connection.socket = null;
            observeSocket();
            connection.on.withArgs('offline').firstCall.args[1]();
          } else {
            await emitActivity(replacement, 7, 'speculative activity');
          }

          connection.socket = replacement;
          observeSocket();
          if (recovery === 'socket reconnect') {
            connection.connected = true;
            connection.on.withArgs('online').firstCall.args[1]();
          }
          assert.equal(originalSocket.listenerCount('message'), 0);
          await emitActivity(replacement, 8, 'current activity');
        }

        assert.deepEqual(mercuryState.args, [['offline'], ['online']]);
        assert.notCalled(received);
        await session.networking.handleRequest('whiteboard.getContent', {}, signal);
        if (recovery === 'socket switchover') {
          // Mercury forwards late sequence gaps from a retained socket through the channel.
          originalSocket.on('sequence-mismatch', () => {
            connection.on.withArgs('sequence-mismatch').firstCall?.args[1]();
          });
          originalSocket.emit('sequence-mismatch');
          assert.deepEqual(mercuryState.args, [['offline'], ['online']]);
        }
        resolveDecryption({message: 'before recovery'});
        await oldActivity;
        assert.calledOnceWithExactly(received, JSON.stringify({message: 'current activity'}));
      } finally {
        await session.close();
        assert.equal(connection.socket.listenerCount('message'), 0);
        assert.equal(connection.socket.listenerCount('sequence-mismatch'), 0);
      }
    });
  });

  it('requires a fresh same-board snapshot after reconnect before allowing writes', async () => {
    const {webex, connection, getContents, register, encryptText, publishEncrypted} = fixture();
    const session = createHostWhiteboardSession(webex, boardUrl);
    const {signal} = new AbortController();
    const mercuryState = sinon.spy();
    const received = sinon.spy();
    const writes = [
      ['whiteboard.publishRealtimeMessage', {message: 'reconnected activity'}],
      ['whiteboard.addContents', {messages: ['reconnected draft'], format}],
    ];
    const assertWritesUnavailable = async () => {
      for (const [method, params] of writes) {
        const error = await assert.isRejected(
          session.networking.handleRequest(method, params, signal)
        );

        assert.propertyVal(error, 'code', 'WHITEBOARD_STATE_UNAVAILABLE');
      }
      assert.notCalled(encryptText);
      assert.notCalled(publishEncrypted);
    };

    session.networking.subscribe(received, mercuryState);
    let offline;
    let online;

    try {
      await session.networking.handleRequest('whiteboard.getContent', {}, signal);
      [, offline] = connection.on.withArgs('offline').firstCall.args;
      [, online] = connection.on.withArgs('online').firstCall.args;

      connection.connected = false;
      offline();
      offline();
      assert.calledOnceWithExactly(mercuryState, 'offline');
      await assertWritesUnavailable();

      connection.connected = true;
      online();
      online();
      assert.deepEqual(
        mercuryState.getCalls().map(({args}) => args),
        [['offline'], ['online']]
      );
      await assertWritesUnavailable();

      assert.deepEqual(
        await session.networking.handleRequest('whiteboard.getContent', {}, signal),
        {
          content: [''],
        }
      );
      assert.calledTwice(getContents);
      assert.calledOnce(register);

      for (const [method, params] of writes) {
        await session.networking.handleRequest(method, params, signal);
      }
      assert.calledOnceWithExactly(
        publishEncrypted,
        sinon.match({channelId: 'first'}),
        {payload: 'encrypted draft', encryptionKeyUrl: key},
        'STRING'
      );
    } finally {
      await session.close();
    }

    assert.calledOnceWithExactly(connection.off.withArgs('offline'), 'offline', offline);
    assert.calledOnceWithExactly(connection.off.withArgs('online'), 'online', online);
    mercuryState.resetHistory();
    offline();
    online();
    assert.notCalled(mercuryState);
    assert.notCalled(received);
  });

  it('reports a failed Mercury publish once and reloads the same board after online', async () => {
    const {webex, connection, getContents, register, encryptText, publishEncrypted} = fixture();
    const session = createHostWhiteboardSession(webex, boardUrl);
    const {signal} = new AbortController();
    const params = {message: 'unconfirmed activity'};
    let reload;
    const mercuryState = sinon.spy((state) => {
      if (state === 'online') {
        reload = session.networking.handleRequest('whiteboard.getContent', {}, signal);
      }
    });

    session.networking.subscribe(sinon.spy(), mercuryState);
    try {
      await session.networking.handleRequest('whiteboard.getContent', {}, signal);
      publishEncrypted.rejects(new Error('INVALID_STATE_ERROR'));
      await assert.isRejected(
        session.networking.handleRequest('whiteboard.publishRealtimeMessage', params, signal)
      );
      assert.calledOnceWithExactly(mercuryState, 'offline');
      assert.propertyVal(
        await assert.isRejected(
          session.networking.handleRequest('whiteboard.publishRealtimeMessage', params, signal)
        ),
        'code',
        'WHITEBOARD_STATE_UNAVAILABLE'
      );
      assert.calledOnceWithExactly(encryptText, key, params.message);

      const [, online] = connection.on.withArgs('online').firstCall.args;

      online();
      assert.deepEqual(await reload, {content: ['']});
      assert.deepEqual(
        mercuryState.getCalls().map(({args}) => args),
        [['offline'], ['online']]
      );
      assert.calledTwice(getContents);
      assert.calledOnce(register);
      assert.calledOnceWithExactly(
        publishEncrypted,
        sinon.match({channelId: 'first'}),
        {payload: 'encrypted draft', encryptionKeyUrl: key},
        'STRING'
      );
    } finally {
      await session.close();
    }
  });

  it('settles an interrupted snapshot before announcing online and allowing a new snapshot', async () => {
    const {webex, connection, getContents, decryptText, publishEncrypted} = fixture();
    const session = createHostWhiteboardSession(webex, boardUrl);
    const {signal} = new AbortController();
    const mercuryState = sinon.spy();
    let resolveInterruptedRead;
    let readStarted;
    const reading = new Promise((resolve) => {
      readStarted = resolve;
    });

    getContents.onSecondCall().callsFake(() => {
      readStarted();

      return new Promise((resolve) => {
        resolveInterruptedRead = resolve;
      });
    });
    getContents.onThirdCall().resolves({
      body: {items: [{encryptionKeyUrl: key, payload: 'fresh snapshot'}]},
    });
    decryptText.withArgs(key, 'stale snapshot').resolves('stale content');
    decryptText.withArgs(key, 'fresh snapshot').resolves('fresh content');
    session.networking.subscribe(sinon.spy(), mercuryState);

    try {
      await session.networking.handleRequest('whiteboard.getContent', {}, signal);
      const [, offline] = connection.on.withArgs('offline').firstCall.args;
      const [, online] = connection.on.withArgs('online').firstCall.args;
      const interrupted = session.networking.handleRequest('whiteboard.getContent', {}, signal);

      interrupted.catch(() => undefined);
      await reading;
      connection.connected = false;
      offline();
      connection.connected = true;
      online();
      assert.calledOnceWithExactly(mercuryState, 'offline');
      assert.calledTwice(getContents);

      resolveInterruptedRead({
        body: {items: [{encryptionKeyUrl: key, payload: 'stale snapshot'}]},
      });
      assert.deepEqual(await interrupted, {content: ['fresh content']});
      assert.calledThrice(getContents);
      assert.deepEqual(
        mercuryState.getCalls().map(({args}) => args),
        [['offline'], ['online']]
      );
      assert.propertyVal(
        await assert.isRejected(
          session.networking.handleRequest(
            'whiteboard.publishRealtimeMessage',
            {message: 'before the editor reloads'},
            signal
          )
        ),
        'code',
        'WHITEBOARD_STATE_UNAVAILABLE'
      );
      assert.notCalled(publishEncrypted);
      assert.deepEqual(
        await session.networking.handleRequest('whiteboard.getContent', {}, signal),
        {
          content: [''],
        }
      );
    } finally {
      await session.close();
    }
  });

  for (const url of [
    'wss://unknown.example.test/socket',
    'ws://mercury.example.test/socket',
    'wss://name@mercury.example.test/socket',
    'wss://mercury.example.test/socket#fragment',
  ]) {
    it(`rejects an invalid Board socket route (${url}) before connecting`, async () => {
      const {webex, register, connection, channels} = fixture();
      const session = createHostWhiteboardSession(webex, boardUrl);
      const {signal} = new AbortController();

      register.resolves({body: {webSocketUrl: url, binding: connection.binding}});
      session.networking.subscribe(sinon.spy());
      try {
        const error = await assert.isRejected(
          session.networking.handleRequest('whiteboard.getContent', {}, signal)
        );

        assert.propertyVal(error, 'stage', 'board-realtime-route');
        assert.notCalled(webex.internal.board.realtime.connectByOpenNewMercuryConnection);
        assert.isFalse(channels.has('first'));
      } finally {
        await session.close();
      }
    });
  }

  for (const outcome of ['resolve', 'reject']) {
    it(`keeps a timed-out save serialized until its POST ${outcome}s`, async () => {
      const {webex, request, encryptText} = fixture();
      const clock = sinon.useFakeTimers();
      const session = createHostWhiteboardSession(webex, boardUrl);
      const {signal} = new AbortController();
      const saveRequest = new AbortController();
      const post = request.withArgs(sinon.match({method: 'POST', uri: `${boardUrl}/contents`}));
      let finish;
      let fail;
      let started;
      const writing = new Promise((resolve) => {
        started = resolve;
      });

      post.onFirstCall().callsFake(() => {
        started();
        return new Promise((resolve, reject) => {
          finish = resolve;
          fail = reject;
        });
      });
      webex.internal.board.config.numberContentsPerPageForAdd = 1;
      session.networking.subscribe(sinon.spy());

      try {
        await session.networking.handleRequest('whiteboard.getContent', {}, signal);
        const cancelled = assert.isRejected(
          session.networking.handleRequest(
            'whiteboard.addContents',
            {messages: ['first draft', 'cancelled page'], format},
            saveRequest.signal
          )
        );

        await writing;
        setTimeout(() => saveRequest.abort(), 20_000);
        await clock.tickAsync(20_000);
        assert.propertyVal(await cancelled, 'code', 'WHITEBOARD_ABORTED');
        const next = session.networking.handleRequest(
          'whiteboard.addContents',
          {messages: ['next draft'], format},
          signal
        );

        await clock.tickAsync(0);
        assert.calledOnce(post);
        if (outcome === 'resolve') finish({body: {}});
        else fail(new Error('Uncertain save transport failure'));
        assert.deepEqual(await next, {});
        assert.calledTwice(post);
        assert.calledOnceWithExactly(encryptText.withArgs(key, 'first draft'), key, 'first draft');
        assert.calledOnceWithExactly(encryptText.withArgs(key, 'next draft'), key, 'next draft');
        assert.notCalled(encryptText.withArgs(key, 'cancelled page'));
      } finally {
        finish?.({body: {}});
        await session.close();
        clock.restore();
      }
    });
  }

  it('reopens during a stalled save and reloads before resuming outbound edits', async () => {
    const {webex, request, getContents, publishEncrypted} = fixture();
    const clock = sinon.useFakeTimers();
    const first = createHostWhiteboardSession(webex, boardUrl);
    const retry = createHostWhiteboardSession(webex, boardUrl);
    const {signal} = new AbortController();
    const mercuryState = sinon.spy();
    const post = request.withArgs(sinon.match({method: 'POST', uri: `${boardUrl}/contents`}));
    let finish;
    let started;
    const writing = new Promise((resolve) => {
      started = resolve;
    });

    post.onFirstCall().callsFake(() => {
      started();
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    first.networking.subscribe(sinon.spy());

    try {
      await first.networking.handleRequest('whiteboard.getContent', {}, signal);
      const cancelled = assert.isRejected(
        first.networking.handleRequest(
          'whiteboard.addContents',
          {messages: ['retired draft'], format},
          signal
        )
      );

      await writing;
      await first.close();
      assert.propertyVal(await cancelled, 'code', 'WHITEBOARD_ABORTED');
      retry.networking.subscribe(sinon.spy(), mercuryState);
      const snapshot = retry.networking.handleRequest('whiteboard.getContent', {}, signal);

      await clock.tickAsync(0);
      assert.calledTwice(getContents);
      assert.deepEqual(await snapshot, {content: ['']});
      assert.propertyVal(
        await assert.isRejected(
          retry.networking.handleRequest(
            'whiteboard.addContents',
            {messages: ['new editor draft'], format},
            signal
          )
        ),
        'code',
        'WHITEBOARD_STATE_UNAVAILABLE'
      );
      assert.propertyVal(
        await assert.isRejected(
          retry.networking.handleRequest(
            'whiteboard.publishRealtimeMessage',
            {message: 'outbound edit'},
            signal
          )
        ),
        'code',
        'WHITEBOARD_STATE_UNAVAILABLE'
      );
      assert.notCalled(publishEncrypted);
      assert.calledOnce(post);
      assert.notCalled(mercuryState);

      getContents.onThirdCall().resolves({
        body: {items: [{payload: 'encrypted retired draft', encryptionKeyUrl: key}]},
      });
      finish({body: {}});
      await clock.tickAsync(0);
      assert.deepEqual(mercuryState.args, [['offline'], ['online']]);
      assert.deepEqual(await retry.networking.handleRequest('whiteboard.getContent', {}, signal), {
        content: ['persisted native string'],
      });
      await retry.networking.handleRequest(
        'whiteboard.addContents',
        {messages: ['new editor draft'], format},
        signal
      );
      assert.calledTwice(post);
    } finally {
      finish?.({body: {}});
      await Promise.all([first.close(), retry.close()]);
      clock.restore();
    }
  });

  it('removes its channel after failed disconnect so the same board can reopen', async () => {
    const {webex, connection, channels, register} = fixture();
    const first = createHostWhiteboardSession(webex, boardUrl);
    const retry = createHostWhiteboardSession(webex, boardUrl);
    const {signal} = new AbortController();

    first.networking.subscribe(sinon.spy());
    try {
      await first.networking.handleRequest('whiteboard.getContent', {}, signal);
      connection.disconnect.rejects(new Error('Fixture disconnect failure'));
      await first.close();
      assert.calledOnce(connection.disconnect);
      assert.isFalse(channels.has('first'));
      retry.networking.subscribe(sinon.spy());
      assert.deepEqual(await retry.networking.handleRequest('whiteboard.getContent', {}, signal), {
        content: [''],
      });
      assert.calledTwice(register);
    } finally {
      await Promise.all([first.close(), retry.close()]);
    }
  });

  it('preserves a replacement channel when an earlier disconnect rejects', async () => {
    const {webex, connection, channels} = fixture();
    const session = createHostWhiteboardSession(webex, boardUrl);
    const {signal} = new AbortController();
    const replacement = {disconnect: sinon.stub().resolves()};
    let fail;

    session.networking.subscribe(sinon.spy());
    try {
      await session.networking.handleRequest('whiteboard.getContent', {}, signal);
      connection.disconnect.returns(
        new Promise((_resolve, reject) => {
          fail = reject;
        })
      );
      const closing = session.close();

      channels.set('first', replacement);
      fail(new Error('Fixture disconnect failure'));
      await closing;
      assert.strictEqual(channels.get('first'), replacement);
      assert.notCalled(replacement.disconnect);
    } finally {
      fail?.(new Error('Fixture disconnect failure'));
      await session.close();
    }
  });

  it('cancels a pending Mercury connection so the editor can reopen the same board', async () => {
    const {webex, connection, channels} = fixture();
    const {connectByOpenNewMercuryConnection: connect} = webex.internal.board.realtime;
    const first = createHostWhiteboardSession(webex, boardUrl);
    const retry = createHostWhiteboardSession(webex, boardUrl);
    const {signal} = new AbortController();
    let started;
    const connecting = new Promise((resolve) => {
      started = resolve;
    });

    connect.onFirstCall().callsFake(
      () =>
        new Promise((_resolve, reject) => {
          connection.disconnect.callsFake(async () =>
            reject(new Error('Mercury connection cancelled'))
          );
          started();
        })
    );
    first.networking.subscribe(sinon.spy());
    const initial = assert.isRejected(
      first.networking.handleRequest('whiteboard.getContent', {}, signal)
    );

    try {
      await connecting;
      await first.close();
      await initial;
      assert.calledOnce(connection.disconnect);
      assert.isFalse(channels.has('first'));

      retry.networking.subscribe(sinon.spy());
      assert.deepEqual(await retry.networking.handleRequest('whiteboard.getContent', {}, signal), {
        content: [''],
      });
      assert.calledTwice(connect);
    } finally {
      await Promise.all([first.close(), retry.close()]);
    }
  });
});

describe('Whiteboard sharing adapter', () => {
  const boardUrl = 'https://board.example.test/channels/first';
  const previousBoardUrl = 'https://board.example.test/channels/previous';
  const whiteboardFloorUrl = 'https://locus.example.test/floor/whiteboard';
  const memberId = 'presenter';
  const deviceId = 'fixture-device';
  const personUrl = 'fixture-participant-url';

  function fixture(participantIds = ['presenter', 'viewer']) {
    const content = {name: CONTENT, floor: {disposition: null}};
    const whiteboard = {name: WHITEBOARD, url: whiteboardFloorUrl};
    const members = Object.fromEntries(
      participantIds.map((id) => [
        id,
        {id, status: 'IN_MEETING', participant: {type: 'USER', identity: id}},
      ])
    );
    const createChannel = sinon
      .stub()
      .resolves({channelUrl: boardUrl, kmsResourceUrl: 'fixture-kro'});
    const changeMeetingFloor = sinon.stub().resolves();
    const request = sinon.stub().resolves({body: {kmsResponse: 'wrapped-kms-response'}});
    const removeAuthorization = sinon.stub().resolves();
    const decryptKmsMessage = sinon.stub().resolves({
      authorizations: [{authId: 'fixture-auth', bearer: 'fixture-resource-token'}],
    });
    const encryptText = sinon.stub().resolves('encrypted title');
    const webex = {
      request,
      internal: {
        board: {createChannel},
        services: {getServiceFromUrl: sinon.stub().returns({name: 'board'})},
        encryption: {
          encryptText,
          kms: {
            createUnboundKeys: sinon.stub().resolves([{uri: 'fixture-title-key'}]),
            prepareRequest: sinon.stub().resolves({wrapped: 'wrapped-kms-request'}),
            decryptKmsMessage,
            removeAuthorization,
          },
        },
      },
    };
    const meeting = {
      joinedWith: {state: 'JOINED'},
      selfId: memberId,
      deviceUrl: deviceId,
      selfUserPolicies: {supportWhiteboard: true},
      inMeetingActions: {canShareWhiteBoard: true},
      getWhiteboardStartPermission: Meeting.prototype.getWhiteboardStartPermission,
      locusInfo: {mediaShares: [content, whiteboard], self: {url: personUrl}},
      isJoined: () => meeting.joinedWith.state === 'JOINED',
      isLocusCall: () => false,
      getMembers: () => ({membersCollection: {getAll: () => members}}),
      meetingRequest: {changeMeetingFloor},
      getWebexObject: () => webex,
    };
    const getSnapshot = () => {
      meeting.locusInfo.parsedLocus = {
        ...meeting.locusInfo.parsedLocus,
        mediaShares: MediaSharesUtils.parse(meeting.locusInfo.mediaShares),
      };

      return Meeting.prototype.getWhiteboardSnapshot.call(meeting);
    };
    const sharing = createWhiteboardSharing(meeting, getSnapshot, {localPilot: true});

    return {
      meeting,
      content,
      whiteboard,
      members,
      createChannel,
      changeMeetingFloor,
      removeAuthorization,
      request,
      decryptKmsMessage,
      encryptText,
      sharing,
      getSnapshot,
    };
  }

  for (const [label, previousOwner] of [
    ['an active screen share', undefined],
    ['their own shared board', {id: memberId, deviceUrl: deviceId}],
    [
      'a board shared from another device on their account',
      {id: memberId, deviceUrl: 'other-device'},
    ],
    ['another participant’s board', {id: 'viewer', deviceUrl: 'viewer-device'}],
  ]) {
    it(`requests one hosted whiteboard grant to replace ${label}`, async () => {
      const {meeting, content, whiteboard, getSnapshot, changeMeetingFloor} = fixture();
      const sandbox = sinon.createSandbox();
      const clock = sandbox.useFakeTimers();

      if (previousOwner) {
        whiteboard.floor = {disposition: FLOOR_ACTION.GRANTED, beneficiary: previousOwner};
        whiteboard.resourceUrl = previousBoardUrl;
      } else {
        content.floor = {disposition: FLOOR_ACTION.GRANTED};
      }
      meeting.getWhiteboardSnapshot = getSnapshot;
      meeting.getWebexObject().internal.services.get = sandbox
        .stub()
        .returns('https://whiteboard.webex.com');
      sandbox.stub(global, 'window').value({
        location: new URL('https://whiteboard-sdk.webex.com/samples/browser-plugin-meetings/'),
        isSecureContext: true,
      });
      const facade = Object.getOwnPropertyDescriptor(Meeting.prototype, 'whiteboard').get.call(
        meeting
      );

      try {
        assert.include(facade.getState(), {
          canStartSharing: true,
          canStopSharing: previousOwner?.deviceUrl === deviceId && previousOwner?.id === memberId,
        });

        const starting = facade.createAndShare();
        const confirmed = sinon.spy();

        starting.then(confirmed, () => undefined);
        await clock.tickAsync(0);
        assert.calledOnceWithExactly(changeMeetingFloor, {
          disposition: FLOOR_ACTION.GRANTED,
          personUrl,
          deviceUrl: deviceId,
          uri: whiteboardFloorUrl,
          resourceUrl: boardUrl,
          resourceToken: 'fixture-resource-token',
          skipLocusRetry: true,
        });

        if (previousOwner) {
          whiteboard.requestedResource = {url: boardUrl};
          meeting.whiteboardController.reconcile();
          await clock.tickAsync(0);
          assert.isTrue(facade.getState().hasShare);
          assert.strictEqual(whiteboard.resourceUrl, previousBoardUrl);
          delete whiteboard.requestedResource;
        }
        assert.notCalled(confirmed);

        content.floor = {disposition: FLOOR_ACTION.RELEASED};
        whiteboard.floor = {
          disposition: FLOOR_ACTION.GRANTED,
          beneficiary: {id: memberId, deviceUrl: deviceId},
        };
        whiteboard.resourceUrl = boardUrl;
        meeting.whiteboardController.reconcile();

        await starting;
        assert.include(facade.getState(), {
          hasShare: true,
          canStartSharing: true,
          canStopSharing: true,
        });
        assert.calledOnce(changeMeetingFloor);
      } finally {
        meeting.whiteboardController.reset();
        sandbox.restore();
      }
    });
  }

  it('waits for a pending screen-share request before creating a hosted board', async () => {
    const {meeting, content, getSnapshot, createChannel} = fixture();
    const sharing = createWhiteboardSharing(meeting, getSnapshot, {
      localPilot: false,
      isEditorAvailable: () => true,
    });

    content.floor = {disposition: FLOOR_ACTION.ACCEPTED};
    const error = await assert.isRejected(
      sharing.create({operationId: 'pending-content'}, new AbortController().signal)
    );

    assert.propertyVal(error, 'code', 'WHITEBOARD_STATE_UNAVAILABLE');
    assert.notCalled(createChannel);
  });

  it('checks pending whiteboard linking before creating, granting, or revoking a hosted board', async () => {
    const {
      meeting,
      whiteboard,
      getSnapshot,
      createChannel,
      changeMeetingFloor,
      removeAuthorization,
    } = fixture();
    const sharing = createWhiteboardSharing(meeting, getSnapshot, {
      localPilot: false,
      isEditorAvailable: () => true,
    });
    const {signal} = new AbortController();
    const operationId = 'pending-whiteboard';

    whiteboard.resourceUrl = 'https://board.example.test/channels/previous';
    whiteboard.floor = {
      disposition: FLOOR_ACTION.GRANTED,
      beneficiary: {id: 'viewer', deviceUrl: 'viewer-device'},
    };
    const expectedShare = getSnapshot().share;
    const options = {operationId, expectedShare};

    whiteboard.requestedResource = {url: 'https://board.example.test/channels/pending'};
    const error = await assert.isRejected(sharing.create(options, signal));

    assert.propertyVal(error, 'code', 'WHITEBOARD_CONFLICT');
    assert.notCalled(createChannel);

    delete whiteboard.requestedResource;
    await sharing.create(options, signal);
    const grant = await sharing.prepare({...options, boardUrl}, signal);

    whiteboard.requestedResource = {url: boardUrl};
    const start = {...options, boardUrl, memberId, deviceId, resourceToken: grant.resourceToken};

    assert.strictEqual(await sharing.start(start, signal), 'rejected');
    assert.notCalled(changeMeetingFloor);
    assert.propertyVal(
      await assert.isRejected(grant.revokeOwnedGrants()),
      'code',
      'WHITEBOARD_CLEANUP_FAILED'
    );
    assert.notCalled(removeAuthorization);

    delete whiteboard.requestedResource;
    await grant.revokeOwnedGrants();
    assert.calledOnceWithExactly(removeAuthorization, {
      authId: 'fixture-auth',
      kroUri: 'fixture-kro',
    });
  });

  it('submits only the encrypted board title', async () => {
    const {createChannel, encryptText, sharing} = fixture();

    await sharing.create(
      {title: 'Fixture board title', operationId: 'create'},
      new AbortController().signal
    );

    assert.calledOnceWithExactly(encryptText, 'fixture-title-key', 'Fixture board title');
    assert.calledOnceWithExactly(
      createChannel,
      {},
      {
        properties: {
          darkTheme: false,
          name: 'encrypted title',
          nameEncryptionKeyUrl: 'fixture-title-key',
        },
        format: {version: 'v7', capabilities: []},
      }
    );
  });

  it('retries a definitively rejected Board authorization on the same saved board', async () => {
    const {createChannel, decryptKmsMessage, request, sharing} = fixture();
    const {signal} = new AbortController();
    const operationId = 'rejected-grant';

    request.onFirstCall().rejects(Object.assign(new Error('Fixture rejection'), {statusCode: 403}));
    await sharing.create({operationId}, signal);

    const error = await assert.isRejected(sharing.prepare({boardUrl, operationId}, signal));

    assert.include(error, {
      code: 'WHITEBOARD_OPERATION_FAILED',
      stage: 'authorize',
      statusCode: 403,
    });
    assert.propertyVal(
      await sharing.prepare({boardUrl, operationId}, signal),
      'resourceToken',
      'fixture-resource-token'
    );
    assert.calledOnce(createChannel);
    assert.calledTwice(request);
    assert.calledOnce(decryptKmsMessage);
  });

  for (const [label, failedStub, extra] of [
    ['losing the HTTP response', 'request', {}],
    ['a Board service failure', 'request', {statusCode: 503}],
    ['KMS decryption failure after an accepted PUT', 'decryptKmsMessage', {statusCode: 403}],
  ]) {
    it(`holds the uncertain grant without authorizing it twice after ${label}`, async () => {
      const state = fixture();
      const {signal} = new AbortController();
      const operationId = 'uncertain-grant';

      state[failedStub].rejects(Object.assign(new Error('Fixture authorization failed'), extra));
      await state.sharing.create({operationId}, signal);

      for (let attempt = 0; attempt < 2; attempt += 1) {
        // eslint-disable-next-line no-await-in-loop
        const error = await assert.isRejected(
          state.sharing.prepare({boardUrl, operationId}, signal)
        );

        assert.include(error, {code: 'WHITEBOARD_OUTCOME_UNKNOWN', stage: 'authorize'});
      }
      assert.calledOnce(state.request);
      assert.notCalled(state.removeAuthorization);
    });
  }

  for (const [initialRevokeFailed, code] of [
    [false, 'WHITEBOARD_OPERATION_FAILED'],
    [true, 'WHITEBOARD_CLEANUP_FAILED'],
  ]) {
    it(`revokes only the grant with missing bearer when the first revoke ${
      initialRevokeFailed ? 'fails' : 'succeeds'
    }`, async () => {
      const {
        getSnapshot,
        sharing,
        whiteboard,
        createChannel,
        decryptKmsMessage,
        changeMeetingFloor,
        removeAuthorization,
      } = fixture();
      const sandbox = sinon.createSandbox();
      const clock = sandbox.useFakeTimers();
      const controller = new WhiteboardController({getSnapshot, sharing});
      const exactGrant = {authId: 'invalid-bearer-grant', kroUri: 'fixture-kro'};

      decryptKmsMessage.onFirstCall().resolves({authorizations: [{authId: exactGrant.authId}]});
      if (initialRevokeFailed) {
        removeAuthorization.onFirstCall().rejects(new Error('Fixture revoke failure'));
      }

      try {
        assert.include(await assert.isRejected(controller.facade.createAndShare()), {
          code,
          stage: 'authorize',
        });
        assert.calledOnceWithExactly(removeAuthorization, exactGrant);
        assert.notCalled(changeMeetingFloor);

        const starting = controller.facade.createAndShare();

        starting.catch(() => undefined);
        await clock.tickAsync(0);
        assert.calledOnce(createChannel);
        assert.calledTwice(decryptKmsMessage);
        assert.callCount(removeAuthorization, initialRevokeFailed ? 2 : 1);
        assert.alwaysCalledWithExactly(removeAuthorization, exactGrant);
        assert.calledOnce(changeMeetingFloor);

        whiteboard.resourceUrl = boardUrl;
        whiteboard.floor = {
          disposition: FLOOR_ACTION.GRANTED,
          beneficiary: {id: memberId, devices: [{url: deviceId}]},
        };
        controller.reconcile();
        await starting;
      } finally {
        controller.reset();
        sandbox.restore();
      }
    });
  }

  it('uses Locus sharing restrictions even when the whiteboard capability is granted', async () => {
    const {meeting, createChannel, sharing} = fixture();

    meeting.locusInfo.parsedLocus = {self: {isSharingBlocked: true}};

    const error = await assert.isRejected(
      sharing.create({operationId: 'blocked'}, new AbortController().signal)
    );

    assert.propertyVal(error, 'code', 'WHITEBOARD_SHARE_NOT_ALLOWED');
    assert.notCalled(createChannel);
  });

  it('rejects a cross-organization sharing restriction before creating a Board', async () => {
    const {meeting, createChannel, changeMeetingFloor, sharing} = fixture();

    meeting.orgId = 'local-org';
    meeting.meetingInfo = {orgId: 'external-org', externalUserWBShare: false};

    const error = await assert.isRejected(
      sharing.create({operationId: 'external-blocked'}, new AbortController().signal)
    );

    assert.propertyVal(error, 'code', 'WHITEBOARD_SHARE_NOT_ALLOWED');
    assert.notCalled(createChannel);
    assert.notCalled(changeMeetingFloor);
  });

  it('replaces another signed-in presenter with one grant and no release', async () => {
    const {whiteboard, getSnapshot, sharing, changeMeetingFloor} = fixture();
    const previousBoardUrl = 'https://board.example.test/channels/previous';
    const {signal} = new AbortController();
    const operationId = 'replacement-operation';

    whiteboard.resourceUrl = previousBoardUrl;
    whiteboard.floor = {
      disposition: FLOOR_ACTION.GRANTED,
      beneficiary: {id: 'viewer', devices: [{url: 'viewer-device'}]},
    };
    const expectedShare = getSnapshot().share;

    assert.isTrue(sharing.supportsWhiteboardReplacement);
    assert.include(expectedShare, {
      boardUrl: previousBoardUrl,
      memberId: 'viewer',
      deviceId: 'viewer-device',
    });
    assert.deepEqual(await sharing.create({operationId, expectedShare}, signal), {boardUrl});
    const grant = await sharing.prepare({boardUrl, operationId, expectedShare}, signal);

    assert.notCalled(changeMeetingFloor);
    assert.strictEqual(whiteboard.resourceUrl, previousBoardUrl);
    assert.propertyVal(whiteboard.floor, 'disposition', FLOOR_ACTION.GRANTED);
    assert.strictEqual(
      await sharing.start(
        {
          boardUrl,
          operationId,
          resourceToken: grant.resourceToken,
          memberId,
          deviceId,
          expectedShare,
        },
        signal
      ),
      'accepted'
    );
    assert.calledOnceWithExactly(changeMeetingFloor, {
      disposition: FLOOR_ACTION.GRANTED,
      personUrl,
      deviceUrl: deviceId,
      uri: whiteboardFloorUrl,
      resourceUrl: boardUrl,
      resourceToken: 'fixture-resource-token',
      skipLocusRetry: true,
    });
  });

  it('rejects an intervening board before Start and revokes only the unused new grant', async () => {
    const {whiteboard, getSnapshot, sharing, changeMeetingFloor, removeAuthorization} = fixture();
    const {signal} = new AbortController();
    const operationId = 'stale-replacement-operation';

    whiteboard.resourceUrl = 'https://board.example.test/channels/previous';
    whiteboard.floor = {
      disposition: FLOOR_ACTION.GRANTED,
      beneficiary: {id: 'viewer', devices: [{url: 'viewer-device'}]},
    };
    const expectedShare = getSnapshot().share;

    await sharing.create({operationId, expectedShare}, signal);
    const grant = await sharing.prepare({boardUrl, operationId, expectedShare}, signal);

    whiteboard.resourceUrl = 'https://board.example.test/channels/intervening';
    assert.strictEqual(
      await sharing.start(
        {
          boardUrl,
          operationId,
          resourceToken: grant.resourceToken,
          memberId,
          deviceId,
          expectedShare,
        },
        signal
      ),
      'rejected'
    );
    assert.notCalled(changeMeetingFloor);

    await grant.revokeOwnedGrants();
    assert.calledOnceWithExactly(removeAuthorization, {
      authId: 'fixture-auth',
      kroUri: 'fixture-kro',
    });
    assert.propertyVal(
      whiteboard,
      'resourceUrl',
      'https://board.example.test/channels/intervening'
    );
    assert.propertyVal(whiteboard.floor, 'disposition', FLOOR_ACTION.GRANTED);
    assert.notCalled(changeMeetingFloor);
  });

  it('recovers a Board rejection and rechecks both floors before Start', async () => {
    const {content, createChannel, changeMeetingFloor, removeAuthorization, sharing} = fixture();
    const {signal} = new AbortController();
    const operationId = 'fixture-operation';

    createChannel
      .onFirstCall()
      .rejects(Object.assign(new Error('Fixture rejection'), {statusCode: 403}));
    const rejected = await assert.isRejected(sharing.create({operationId}, signal));

    assert.propertyVal(rejected, 'code', 'WHITEBOARD_CREATE_REJECTED');
    assert.propertyVal(rejected, 'statusCode', 403);
    assert.deepEqual(await sharing.recoverCreation(operationId, signal), {status: 'not-created'});

    assert.deepEqual(await sharing.create({operationId}, signal), {boardUrl});
    const grant = await sharing.prepare({boardUrl, operationId}, signal);
    const start = {
      boardUrl,
      operationId,
      resourceToken: grant.resourceToken,
      memberId,
      deviceId,
      expectedShare: null,
    };

    content.floor.disposition = FLOOR_ACTION.GRANTED;
    assert.strictEqual(await sharing.start(start, signal), 'rejected');
    assert.notCalled(changeMeetingFloor);
    content.floor.disposition = FLOOR_ACTION.RELEASED;
    assert.strictEqual(await sharing.start(start, signal), 'accepted');
    assert.calledOnceWithExactly(changeMeetingFloor, {
      disposition: FLOOR_ACTION.GRANTED,
      personUrl,
      deviceUrl: deviceId,
      uri: whiteboardFloorUrl,
      resourceUrl: boardUrl,
      resourceToken: 'fixture-resource-token',
      skipLocusRetry: true,
    });
    await grant.revokeOwnedGrants();
    assert.calledOnceWithExactly(removeAuthorization, {
      authId: 'fixture-auth',
      kroUri: 'fixture-kro',
    });
  });

  for (const participantIds of [
    ['presenter', 'viewer', 'third'],
    ['presenter', 'viewer', 'third', 'fourth'],
  ]) {
    it(`starts sharing with ${participantIds.length} signed-in participants`, async () => {
      const {sharing, changeMeetingFloor} = fixture(participantIds);
      const {signal} = new AbortController();
      const operationId = 'fixture-operation';

      assert.deepEqual(await sharing.create({operationId}, signal), {boardUrl});
      const grant = await sharing.prepare({boardUrl, operationId}, signal);

      assert.strictEqual(
        await sharing.start(
          {
            boardUrl,
            operationId,
            resourceToken: grant.resourceToken,
            memberId,
            deviceId,
            expectedShare: null,
          },
          signal
        ),
        'accepted'
      );
      assert.calledOnceWithExactly(changeMeetingFloor, {
        disposition: FLOOR_ACTION.GRANTED,
        personUrl,
        deviceUrl: deviceId,
        uri: whiteboardFloorUrl,
        resourceUrl: boardUrl,
        resourceToken: 'fixture-resource-token',
        skipLocusRetry: true,
      });
    });
  }

  describe('hosted Close for all', () => {
    let clock;
    let state;
    let controller;

    beforeEach(() => {
      clock = sinon.useFakeTimers();
      state = fixture();
      state.whiteboard.resourceUrl = previousBoardUrl;
      state.whiteboard.floor = {
        disposition: FLOOR_ACTION.GRANTED,
        beneficiary: {id: memberId, devices: [{url: deviceId}]},
      };
      controller = new WhiteboardController({
        getSnapshot: state.getSnapshot,
        sharing: createWhiteboardSharing(state.meeting, state.getSnapshot, {
          localPilot: false,
          isEditorAvailable: () => true,
        }),
      });
    });

    afterEach(() => {
      controller.reset();
      clock.restore();
    });

    it('releases a board presented by this device and waits for Locus to confirm', async () => {
      assert.isTrue(controller.facade.getState().canStopSharing);
      const previousFloor = state.whiteboard.floor;
      const finished = sinon.spy();
      const stopping = controller.facade.stopSharing();

      stopping.then(finished, () => undefined);
      await clock.tickAsync(0);
      assert.calledOnceWithExactly(state.changeMeetingFloor, {
        disposition: FLOOR_ACTION.RELEASED,
        personUrl,
        deviceUrl: deviceId,
        uri: whiteboardFloorUrl,
        resourceUrl: previousBoardUrl,
        skipLocusRetry: true,
      });
      assert.notCalled(finished);
      assert.isTrue(controller.facade.getState().hasShare);

      state.whiteboard.floor = {disposition: FLOOR_ACTION.RELEASED};
      controller.reconcile();
      await stopping;
      assert.calledOnce(finished);
      assert.include(controller.facade.getState(), {hasShare: false, canStopSharing: false});
      assert.notCalled(state.removeAuthorization);

      state.whiteboard.floor = previousFloor;
      controller.reconcile();
      assert.isTrue(controller.facade.getState().canStopSharing);
    });

    it('blocks release if Locus reports a pending replacement before dispatch', async () => {
      const stopping = assert.isRejected(controller.facade.stopSharing());

      state.whiteboard.requestedResource = {url: boardUrl};
      assert.propertyVal(await stopping, 'code', 'WHITEBOARD_NOT_OWNER');
      assert.include(controller.facade.getState(), {hasShare: true, canStopSharing: false});
      assert.notCalled(state.changeMeetingFloor);

      delete state.whiteboard.requestedResource;
      assert.isTrue(controller.facade.getState().canStopSharing);
    });
  });

  describe('localhost pilot Close for all', () => {
    let clock;
    let state;
    let controller;

    beforeEach(async () => {
      clock = sinon.useFakeTimers();
      state = fixture();
      controller = new WhiteboardController({
        getSnapshot: state.getSnapshot,
        sharing: state.sharing,
      });
      const starting = controller.facade.createAndShare();

      starting.catch(() => undefined);
      await clock.tickAsync(0);
      assert.calledOnce(state.changeMeetingFloor);
      state.whiteboard.resourceUrl = boardUrl;
      state.whiteboard.floor = {
        disposition: FLOOR_ACTION.GRANTED,
        beneficiary: {id: memberId, devices: [{url: deviceId}]},
      };
      controller.reconcile();
      await starting;
    });

    afterEach(() => {
      controller.reset();
      clock.restore();
    });

    it('requests the legacy release once and waits for the floor before cleaning up', async () => {
      const finished = sinon.spy();
      const stopping = controller.facade.stopSharing();

      stopping.then(finished, () => undefined);
      assert.strictEqual(controller.facade.stopSharing(), stopping);
      await clock.tickAsync(0);
      assert.calledTwice(state.changeMeetingFloor);
      assert.deepEqual(state.changeMeetingFloor.secondCall.args, [
        {
          disposition: FLOOR_ACTION.RELEASED,
          personUrl,
          deviceUrl: deviceId,
          uri: whiteboardFloorUrl,
          resourceUrl: boardUrl,
          skipLocusRetry: true,
        },
      ]);
      assert.notCalled(finished);
      assert.notCalled(state.removeAuthorization);

      state.whiteboard.floor = {disposition: FLOOR_ACTION.RELEASED};
      controller.reconcile();
      await stopping;
      assert.calledOnce(finished);
      assert.calledOnceWithExactly(state.removeAuthorization, {
        authId: 'fixture-auth',
        kroUri: 'fixture-kro',
      });
    });

    it('retries the failed authorization cleanup after Stop without issuing another release', async () => {
      state.removeAuthorization.onFirstCall().rejects(new Error('Fixture revoke failure'));
      const stopping = assert.isRejected(controller.facade.stopSharing());

      await clock.tickAsync(0);
      state.whiteboard.floor = {disposition: FLOOR_ACTION.RELEASED};
      controller.reconcile();
      assert.propertyVal(await stopping, 'code', 'WHITEBOARD_CLEANUP_FAILED');
      assert.calledOnce(state.removeAuthorization);
      assert.calledTwice(state.changeMeetingFloor);

      await controller.facade.stopSharing();
      assert.calledTwice(state.removeAuthorization);
      assert.alwaysCalledWithExactly(state.removeAuthorization, {
        authId: 'fixture-auth',
        kroUri: 'fixture-kro',
      });
      assert.calledTwice(state.changeMeetingFloor);
    });

    it('waits for an in-flight timed-out revoke to settle before retrying', async () => {
      let rejectRevoke;

      state.removeAuthorization.onFirstCall().returns(
        new Promise((resolve, reject) => {
          rejectRevoke = reject;
        })
      );
      const stopping = assert.isRejected(controller.facade.stopSharing());

      await clock.tickAsync(0);
      state.whiteboard.floor = {disposition: FLOOR_ACTION.RELEASED};
      controller.reconcile();
      await clock.tickAsync(30_001);
      await stopping;

      const retry = assert.isRejected(controller.facade.stopSharing());

      assert.propertyVal(await retry, 'code', 'WHITEBOARD_CLEANUP_FAILED');
      assert.calledOnce(state.removeAuthorization);
      assert.calledTwice(state.changeMeetingFloor);

      rejectRevoke(new Error('Fixture delayed revoke failure'));
      await clock.tickAsync(0);
      await controller.facade.stopSharing();
      assert.calledTwice(state.removeAuthorization);
      assert.calledTwice(state.changeMeetingFloor);
    });

    it('closes the original share after another signed-in participant joins', async () => {
      state.members.third = {
        id: 'third',
        status: 'IN_MEETING',
        participant: {type: 'USER', identity: 'third'},
      };
      const stopping = controller.facade.stopSharing();

      stopping.catch(() => undefined);
      await clock.tickAsync(0);
      assert.calledTwice(state.changeMeetingFloor);
      assert.propertyVal(
        state.changeMeetingFloor.secondCall.args[0],
        'disposition',
        FLOOR_ACTION.RELEASED
      );
      assert.notCalled(state.removeAuthorization);

      state.whiteboard.floor = {disposition: FLOOR_ACTION.RELEASED};
      controller.reconcile();
      await stopping;
      assert.calledOnceWithExactly(state.removeAuthorization, {
        authId: 'fixture-auth',
        kroUri: 'fixture-kro',
      });
    });

    for (const [label, change] of [
      [
        'a replacement board',
        ({whiteboard}) => {
          whiteboard.resourceUrl = `${boardUrl}/replacement`;
        },
      ],
      [
        'a device handoff',
        ({whiteboard}) => {
          whiteboard.floor.beneficiary.devices = [{url: 'other-device'}];
        },
      ],
      [
        'an active screen share',
        ({content}) => {
          content.floor.disposition = FLOOR_ACTION.GRANTED;
        },
      ],
      [
        'a guest joins',
        ({members}) => {
          members.guest = {
            id: 'guest',
            status: 'IN_MEETING',
            participant: {type: 'USER', identity: 'guest', guest: true},
          };
        },
      ],
    ]) {
      it(`rechecks the active share and blocks release after ${label}`, async () => {
        const stopping = assert.isRejected(controller.facade.stopSharing());

        change(state);
        assert.propertyVal(await stopping, 'code', 'WHITEBOARD_NOT_OWNER');
        assert.calledOnce(state.changeMeetingFloor);
        assert.notCalled(state.removeAuthorization);
      });
    }

    it('does not resend an uncertain release while the original share is active', async () => {
      state.changeMeetingFloor.onSecondCall().rejects(new Error('Fixture network error'));
      const stopping = assert.isRejected(controller.facade.stopSharing());

      await clock.tickAsync(30_000);
      assert.propertyVal(await stopping, 'code', 'WHITEBOARD_TIMEOUT');
      assert.propertyVal(
        await assert.isRejected(controller.facade.stopSharing()),
        'code',
        'WHITEBOARD_NOT_OWNER'
      );
      assert.calledTwice(state.changeMeetingFloor);
    });
  });
});
