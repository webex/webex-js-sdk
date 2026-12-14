import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import {Services, ServicesV2} from '@webex/webex-core';
import MeetingInfoUtil from '@webex/plugin-meetings/src/meeting-info/util';
import MeetingInfoUtilV2 from '@webex/plugin-meetings/src/meeting-info/utilv2';
import {DESTINATION_TYPE} from '@webex/plugin-meetings/src/constants';

const baseUrl = 'https://conversation.example.com/conversation/api/v1';
const alternateHost = 'conversation-alternate.example.com';
const destination = `${baseUrl}/conversations/test-space`;

[
  {
    name: 'services v1',
    Plugin: Services,
    load(services, clusterId) {
      services._getCatalog().updateServiceUrls('postauth', [
        {
          name: 'conversation',
          defaultUrl: baseUrl,
          hosts: [
            {id: clusterId, host: new URL(baseUrl).host, priority: 1},
            {id: clusterId, host: alternateHost, priority: 2},
          ],
        },
        {
          name: 'unrelated',
          defaultUrl: 'https://unrelated.example.com/api/v1',
          hosts: [{id: clusterId, host: 'unrelated.example.com', priority: 1}],
        },
      ]);
    },
  },
  {
    name: 'services v2',
    Plugin: ServicesV2,
    load(services, clusterId) {
      services.updateCatalog('postauth', {
        activeServices: {conversation: clusterId, unrelated: clusterId},
        services: [
          {
            id: clusterId,
            serviceName: 'conversation',
            serviceUrls: [
              {baseUrl, priority: 1},
              {baseUrl: baseUrl.replace(new URL(baseUrl).host, alternateHost), priority: 2},
            ],
          },
          {
            id: clusterId,
            serviceName: 'unrelated',
            serviceUrls: [{baseUrl: 'https://unrelated.example.com/api/v1', priority: 1}],
          },
        ],
      });
    },
  },
].forEach(({name, Plugin, load}) => {
  describe(`meeting-info conversation URL detection with ${name}`, () => {
    [
      {name: 'meeting-info v1', Util: MeetingInfoUtil, classify: 'generateOptions'},
      {name: 'meeting-info v2', Util: MeetingInfoUtilV2, classify: 'getDestinationType'},
    ].forEach(({name: utilityName, Util, classify}) => {
      describe(utilityName, () => {
        ['identityLookup', 'conversation'].forEach((clusterService) => {
          describe(`cluster ID ending in ${clusterService}`, () => {
            let webex;

            beforeEach(() => {
              webex = new MockWebex();
              const services = new Plugin(undefined, {parent: webex});

              webex.internal.services = services;
              load(services, `urn:TEAM:us-east-1_int13:${clusterService}`);
            });

            [
              {label: 'recognises a conversation URL', value: destination, expected: true},
              {
                label: 'recognises an alternate catalog host',
                value: destination.replace(new URL(baseUrl).host, alternateHost),
                expected: true,
              },
              {
                label: 'rejects another service sharing the cluster ID',
                value: 'https://unrelated.example.com/api/v1/resource',
                expected: false,
              },
              {
                label: 'rejects an unknown host',
                value: 'https://unknown.example.com/conversation/api/v1/conversations/test-space',
                expected: false,
              },
              {
                label: 'rejects a lookalike host',
                value: destination.replace(
                  'conversation.example.com',
                  'conversation.example.com.evil.example'
                ),
                expected: false,
              },
              {
                label: 'rejects another path on the catalog host',
                value: 'https://conversation.example.com/unrelated/test-space',
                expected: false,
              },
              {label: 'rejects a malformed URL', value: 'not a URL', expected: false},
            ].forEach(({label, value, expected}) => {
              it(label, () => {
                assert.strictEqual(Util.isConversationUrl(value, webex), expected);
              });
            });

            it('classifies the destination without an explicit type', async () => {
              assert.deepEqual(await Util[classify]({destination, webex}), {
                destination,
                type: DESTINATION_TYPE.CONVERSATION_URL,
              });
            });
          });
        });
      });
    });
  });
});
