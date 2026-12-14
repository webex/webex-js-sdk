/*!
 * Copyright (c) 2015-2020 Cisco Systems, Inc. See LICENSE file.
 */

import {assert} from '@webex/test-helper-chai';
import sinon from 'sinon';
import WebexCore, {config, PayloadTransformerInterceptor} from '@webex/webex-core';
import '@webex/internal-plugin-board';

describe('plugin-board payload transformer', () => {
  const boardUrl = 'https://board.example.test/channels/fixture/contents';
  const encryptedItem = {
    contentId: 'fixture-content',
    encryptionKeyUrl: 'https://encryption.example.test/keys/fixture',
    payload: 'fixture ciphertext',
  };
  let webex;
  let interceptor;

  beforeEach(() => {
    webex = {
      config: {
        payloadTransformer: {
          predicates: config.payloadTransformer.predicates.filter(
            ({name}) => name === 'decryptContents'
          ),
          transforms: config.payloadTransformer.transforms.filter(
            ({name}) => name === 'decryptContents'
          ),
        },
      },
      internal: {
        services: {getServiceFromUrl: sinon.stub()},
        board: {
          decryptContents: sinon.stub().resolves([{contentId: 'fixture-content', data: 'plain'}]),
        },
      },
      transform: WebexCore.prototype.transform,
      applyNamedTransform: WebexCore.prototype.applyNamedTransform,
    };
    webex.internal.services.getServiceFromUrl.withArgs(boardUrl).returns({name: 'board'});
    interceptor = new PayloadTransformerInterceptor({webex});
  });

  for (const item of [
    encryptedItem,
    {...encryptedItem, payload: undefined, file: {scr: 'fixture encrypted file'}},
  ]) {
    it(`decrypts a discovered Board ${item.file ? 'file' : 'string'} response`, async () => {
      const response = {options: {uri: boardUrl}, body: {items: [{...item}]}};
      const body = response.body;

      assert.strictEqual(await interceptor.onResponse(response.options, response), response);
      assert.calledOnceWithExactly(webex.internal.services.getServiceFromUrl, boardUrl);
      assert.calledOnceWithExactly(webex.internal.board.decryptContents, body);
      assert.deepEqual(response.body.items, [{contentId: 'fixture-content', data: 'plain'}]);
    });
  }

  for (const {uri, service} of [
    {uri: 'https://locus.example.test/meetings/fixture', service: {name: 'locus'}},
    {
      uri: 'https://conversation.example.test/conversations/fixture',
      service: {name: 'conversation'},
    },
    {uri: 'https://unknown.example.test/channels/fixture/contents', service: undefined},
    {uri: 'https://board.example.test/unlisted/contents', service: undefined},
    {uri: undefined, service: undefined},
  ]) {
    it(`preserves a lookalike response from ${
      service?.name || uri || 'a missing request URL'
    }`, async () => {
      const response = {
        options: {uri, service: 'board'},
        uri: boardUrl,
        body: {items: [{...encryptedItem}]},
      };
      const items = response.body.items;

      webex.internal.services.getServiceFromUrl.withArgs(uri).returns(service);

      assert.strictEqual(await interceptor.onResponse(response.options, response), response);
      assert.calledOnceWithExactly(webex.internal.services.getServiceFromUrl, uri);
      assert.notCalled(webex.internal.board.decryptContents);
      assert.strictEqual(response.body.items, items);
      assert.deepEqual(items, [encryptedItem]);
    });
  }

  for (const {description, items} of [
    {description: 'an empty list', items: []},
    {description: 'no content ID', items: [{...encryptedItem, contentId: undefined}]},
    {description: 'no encryption key', items: [{...encryptedItem, encryptionKeyUrl: undefined}]},
    {description: 'no payload or file', items: [{...encryptedItem, payload: undefined}]},
  ]) {
    it(`preserves the existing Board shape guard for ${description}`, async () => {
      const response = {options: {uri: boardUrl}, body: {items}};

      assert.strictEqual(await interceptor.onResponse(response.options, response), response);
      assert.notCalled(webex.internal.board.decryptContents);
      assert.strictEqual(response.body.items, items);
    });
  }

  it('preserves disableTransform for callers loading raw Board content', async () => {
    const response = {
      options: {uri: boardUrl, disableTransform: true},
      body: {items: [encryptedItem]},
    };

    assert.strictEqual(await interceptor.onResponse(response.options, response), response);
    assert.notCalled(webex.internal.board.decryptContents);
    assert.notCalled(webex.internal.services.getServiceFromUrl);
    assert.deepEqual(response.body.items, [encryptedItem]);
  });

  it('preserves explicit named decryption without requiring an HTTP response', async () => {
    const body = {items: [{...encryptedItem}]};

    assert.strictEqual(await webex.applyNamedTransform('inbound', 'decryptContents', body), body);
    assert.calledOnceWithExactly(webex.internal.board.decryptContents, body);
    assert.notCalled(webex.internal.services.getServiceFromUrl);
    assert.deepEqual(body.items, [{contentId: 'fixture-content', data: 'plain'}]);
  });
});
