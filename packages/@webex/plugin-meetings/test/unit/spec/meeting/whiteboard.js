import 'jsdom-global/register';
import {assert} from '@webex/test-helper-chai';
import sinon from 'sinon';
import {CONTENT, FLOOR_ACTION, WHITEBOARD} from '@webex/plugin-meetings/src/constants';
import MediaSharesUtils from '@webex/plugin-meetings/src/locus-info/mediaSharesUtils';
import Meeting from '@webex/plugin-meetings/src/meeting';
import {
  resolveHostedWhiteboardEditorUrl,
  WhiteboardEditorOpenError,
} from '@webex/plugin-meetings/src/meeting/whiteboard-frame';
import createHostWhiteboardSession from '@webex/plugin-meetings/src/meeting/whiteboard-host-networking';
import {createWhiteboardTestSharing} from '@webex/plugin-meetings/src/meeting/whiteboard-test-sharing';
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
  const presentation = {boardUrl, memberId, deviceId, floorId: 'whiteboard-floor'};
  const resourceToken = 'fixture-resource-token';
  const context = {ciToken: JSON.stringify({access_token: 'fixture-access-token'})};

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
    };
    getContext = sinon.stub().resolves(context);
    getEditor = sinon.stub().resolves({url: editorUrl, origin: editorOrigin, getContext});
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
          ...context,
          boardUrl,
          loadAction: 'open',
          useHostNetworking: false,
          useLiveAnnotationBoard: false,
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

  describe('localhost replacement', () => {
    const previousPresentation = {
      boardUrl: 'https://board.example.test/channels/previous',
      memberId: 'other-member',
      deviceId: 'other-device',
      floorId: 'previous-floor',
    };

    beforeEach(() => {
      sharing.supportsLocalhostReplacement = true;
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

  describe('conditional replacement', () => {
    const previousShare = {
      boardUrl: 'https://board.example.test/channels/previous',
      memberId: 'other-member',
      deviceId: 'other-device',
      floorId: 'previous-floor',
    };

    beforeEach(() => {
      sharing.supportsConditionalReplacement = true;
      snapshot = {...snapshot, share: previousShare};
    });

    it('passes the captured floor to the adapter and waits for confirmation', async () => {
      assert.isTrue(controller.facade.getState().canStartSharing);
      const replacing = controller.facade.createAndShare();
      const completed = sinon.spy();

      replacing.then(completed, () => undefined);
      await clock.tickAsync(0);
      const [{operationId}, signal] = sharing.create.firstCall.args;

      assert.calledOnceWithExactly(
        sharing.prepare,
        {boardUrl, operationId, expectedShare: previousShare},
        signal
      );
      assert.calledOnceWithExactly(
        sharing.start,
        {boardUrl, operationId, memberId, deviceId, resourceToken, expectedShare: previousShare},
        signal
      );
      assert.notCalled(completed);

      snapshot = {...snapshot, share: presentation};
      controller.reconcile();
      await replacing;

      assert.calledOnce(completed);
      assert.notCalled(sharing.stop);
    });

    it('rejects replacement when the current grant has no floor identity', async () => {
      snapshot = {...snapshot, share: {...previousShare, floorId: undefined}};

      assert.isFalse(controller.facade.getState().canStartSharing);
      const error = await assert.isRejected(controller.facade.createAndShare());

      assert.propertyVal(error, 'code', 'WHITEBOARD_CONFLICT');
      assert.notCalled(sharing.create);
      assert.notCalled(sharing.start);
    });

    it('rejects a replaced floor with the same board and device before dispatching Start', async () => {
      const revokeOwnedGrants = sinon.stub().resolves();

      sharing.prepare.callsFake(async () => {
        snapshot = {...snapshot, share: {...previousShare, floorId: 'new-floor'}};

        return {resourceToken, revokeOwnedGrants};
      });

      const error = await assert.isRejected(controller.facade.createAndShare());

      assert.propertyVal(error, 'code', 'WHITEBOARD_CONFLICT');
      assert.notCalled(sharing.start);
      assert.calledOnceWithExactly(revokeOwnedGrants);
    });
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

  it('does not retry a saved board against a different presentation', async () => {
    sharing.supportsConditionalReplacement = true;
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

    for (const [label, identity] of [
      ['another participant', {memberId: 'other-member'}],
      ['another device on the same account', {deviceId: 'other-device'}],
      ['a grant without a release identity', {floorId: undefined}],
    ]) {
      it(`does not request release for ${label}`, async () => {
        snapshot = {...snapshot, share: {...presentation, ...identity}};

        const error = await assert.isRejected(controller.facade.stopSharing());

        assert.propertyVal(error, 'code', 'WHITEBOARD_NOT_OWNER');
        assert.notCalled(sharing.stop);
      });
    }

    it('does not report a replacement as a close for everyone', async () => {
      const stopping = assert.isRejected(controller.facade.stopSharing());

      await clock.tickAsync(0);
      assert.calledOnce(sharing.stop);
      snapshot = {...snapshot, share: {...presentation, floorId: 'replacement-grant'}};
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
        userId: 'fixture-user',
        boardChannel: {
          channelUrl: boardUrl,
          format: {version: 'v7', capabilities: []},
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
      name: 'waits for a missing whiteboard policy field',
      selfUserPolicies: {},
      expected: 'pending',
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

  [
    'https://web-sdk.webex.com/samples/browser-plugin-meetings/',
    'https://preview.example.test/meetings/',
  ].forEach((appUrl) => {
    it(`opens a confirmed shared board on ${appUrl} using SDK sign-in`, async () => {
      const {webex, register, getContents} = fixture();
      const sandbox = sinon.createSandbox();
      const clock = sandbox.useFakeTimers();
      const frame = document.createElement('iframe');
      const host = frame.ownerDocument.defaultView;
      const editorOrigin = 'https://whiteboard.webex.com';

      webex.internal.services.get = sandbox.stub().returns(editorOrigin);
      sandbox.stub(global, 'window').value({location: new URL(appUrl), isSecureContext: true});
      sandbox.stub(frame, 'getBoundingClientRect').returns({width: 640, height: 480});
      document.body.appendChild(frame);

      const meeting = {
        selfId: 'viewer',
        getWebexObject: () => webex,
        getWhiteboardSnapshot: () => ({
          status: 'ready',
          hasContentShare: false,
          startPermission: 'allowed',
          share: {boardUrl, memberId: 'presenter'},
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
          startBlockedReason: 'unavailable',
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

        receiveFromEditor({method: 'whiteboard.getContent', id: 'snapshot'});
        await clock.tickAsync(0);
        assert.calledOnce(register);
        assert.calledOnce(getContents);
        receiveFromEditor({method: 'whiteboard.onLoadComplete', id: 'loaded', params: {boardUrl}});
        receiveFromEditor({method: 'whiteboard.onWhiteboardLoaded'});
        assert.deepEqual(await opening, {status: 'ready', canStopSharing: false});

        const error = await assert.isRejected(facade.createAndShare());

        assert.propertyVal(error, 'code', 'WHITEBOARD_UNAVAILABLE');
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

      receive({headers: {route: 'unrelated-binding'}, data});
      receive({headers: {route: connection.binding}, data});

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

describe('Local whiteboard test sharing', () => {
  const boardUrl = 'https://board.example.test/channels/first';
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
    const sharing = createWhiteboardTestSharing(meeting, getSnapshot);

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

  it('holds an ambiguous injector request and does not try to authorize it twice', async () => {
    const {request, removeAuthorization, sharing} = fixture();
    const {signal} = new AbortController();
    const operationId = 'uncertain-grant';

    request.rejects(new Error('Fixture lost the service response'));
    await sharing.create({operationId}, signal);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      // eslint-disable-next-line no-await-in-loop
      const error = await assert.isRejected(sharing.prepare({boardUrl, operationId}, signal));

      assert.include(error, {code: 'WHITEBOARD_OUTCOME_UNKNOWN', stage: 'authorize'});
    }
    assert.calledOnce(request);
    assert.notCalled(removeAuthorization);
  });

  it('revokes only the returned grant when authorization has no usable bearer', async () => {
    const {decryptKmsMessage, changeMeetingFloor, removeAuthorization, sharing} = fixture();
    const {signal} = new AbortController();
    const operationId = 'missing-bearer';

    decryptKmsMessage.resolves({authorizations: [{authId: 'fixture-auth'}]});
    await sharing.create({operationId}, signal);

    const error = await assert.isRejected(sharing.prepare({boardUrl, operationId}, signal));

    assert.include(error, {code: 'WHITEBOARD_OPERATION_FAILED', stage: 'authorize'});
    assert.calledOnceWithExactly(removeAuthorization, {
      authId: 'fixture-auth',
      kroUri: 'fixture-kro',
    });
    assert.notCalled(changeMeetingFloor);
  });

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

    assert.isTrue(sharing.supportsLocalhostReplacement);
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
      });
    });
  }

  describe('Close for all', () => {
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
