import * as Err from '../core/Err';
import {createErrDetailsObject as err, normalizeRecoveryFailure} from '../core/Utils';
import * as Agent from './types';
import AqmReqs from '../core/aqm-reqs';
import {HTTP_METHODS} from '../../types';
import {WCC_API_GATEWAY} from '../constants';
import {AGENT_CHANNEL_EVENTS, AGENT_CHANNEL_STATE_ENVELOPES} from '../core/constants';
import {CC_EVENTS} from '../config/types';

/**
 * Agent Service provides methods to manage agent states and operations
 * @param routing - AqmReqs instance for making API requests
 * @ignore
 */
export default function routingAgent(routing: AqmReqs) {
  return {
    /**
     * Reloads the agent session.
     * @param p.useV2 - When true, uses the V2 endpoint and accepts both V1 and V2 relogin
     *   success notifications; otherwise uses the V1 endpoint.
     * @public
     */
    reload: routing.req((p: {useV2?: boolean}) => ({
      host: WCC_API_GATEWAY,
      url: p.useV2 ? '/v2/agents/reload' : '/v1/agents/reload',
      data: {},
      err,
      notifSuccess: {
        bind: {
          type: p.useV2
            ? [CC_EVENTS.AGENT_RELOGIN_SUCCESS, AGENT_CHANNEL_EVENTS.AGENT_CHANNEL_RELOGIN_SUCCESS]
            : CC_EVENTS.AGENT_RELOGIN_SUCCESS,
          data: {
            type: p.useV2
              ? [
                  CC_EVENTS.AGENT_RELOGIN_SUCCESS,
                  AGENT_CHANNEL_EVENTS.AGENT_CHANNEL_RELOGIN_SUCCESS,
                ]
              : CC_EVENTS.AGENT_RELOGIN_SUCCESS,
          },
        },
        msg: {} as Agent.ReloginSuccess | Agent.ChannelReloginSuccess,
      },
      notifFail: {
        bind: {
          type: CC_EVENTS.AGENT_RELOGIN_FAILED,
          data: {type: CC_EVENTS.AGENT_RELOGIN_FAILED},
        },
        errId: 'Service.aqm.agent.reload',
      },
    })),
    /**
     * Logs out the agent.
     * @param p.data - Logout parameters
     * @param p.useV2 - When true, uses the V2 endpoint; otherwise uses V1.
     * @public
     */
    logout: routing.req((p: {data: Agent.Logout; useV2?: boolean}) => ({
      url: p.useV2 ? '/v2/agents/logout' : '/v1/agents/logout',
      host: WCC_API_GATEWAY,
      data: p.data,
      err,
      notifSuccess: {
        bind: {
          type: CC_EVENTS.AGENT_LOGOUT,
          data: {type: CC_EVENTS.AGENT_LOGOUT_SUCCESS},
        },
        msg: {} as Agent.LogoutSuccess,
      },
      notifFail: {
        bind: {
          type: CC_EVENTS.AGENT_LOGOUT,
          data: {type: CC_EVENTS.AGENT_LOGOUT_FAILED},
        },
        errId: 'Service.aqm.agent.logout',
      },
    })),
    /**
     * Logs in the agent to a station.
     * @param p.data - Station login parameters
     * @param p.useV2 - When true, uses the V2 endpoint; otherwise uses V1.
     * @public
     */
    stationLogin: routing.req((p: {data: Agent.UserStationLogin; useV2?: boolean}) => ({
      url: p.useV2 ? '/v2/agents/login' : '/v1/agents/login',
      host: WCC_API_GATEWAY,
      data: p.data,
      err: (e: any) => {
        const failure = normalizeRecoveryFailure(e);

        return new Err.Details('Service.aqm.agent.stationLogin', {
          status: failure.status ?? 0,
          type: e.response?.data?.errorType,
          trackingId: failure.trackingId ?? '',
          ...(failure.reason ? {reason: failure.reason} : {}),
          ...(failure.reasonCode !== undefined ? {reasonCode: failure.reasonCode} : {}),
        });
      },
      notifSuccess: {
        bind: {
          type: CC_EVENTS.AGENT_STATION_LOGIN,
          data: {type: CC_EVENTS.AGENT_STATION_LOGIN_SUCCESS},
        },
        msg: {} as Agent.StationLoginSuccess,
      },
      notifFail: {
        bind: {
          type: CC_EVENTS.AGENT_STATION_LOGIN,
          data: {type: CC_EVENTS.AGENT_STATION_LOGIN_FAILED},
        },
        errId: 'Service.aqm.agent.stationLoginFailed',
      },
    })),
    /**
     * Changes the agent's state
     * @param p.data - State change parameters
     * @public
     */
    stateChange: routing.req((p: {data: Agent.StateChange}) => ({
      url: '/v1/agents/session/state',
      host: WCC_API_GATEWAY,
      data: p.data,
      err,
      method: HTTP_METHODS.PUT,
      notifSuccess: {
        bind: {
          type: CC_EVENTS.AGENT_STATE_CHANGE,
          data: {type: CC_EVENTS.AGENT_STATE_CHANGE_SUCCESS},
        },
        msg: {} as Agent.StateChangeSuccess,
      },
      notifFail: {
        bind: {
          type: CC_EVENTS.AGENT_STATE_CHANGE,
          data: {type: CC_EVENTS.AGENT_STATE_CHANGE_FAILED},
        },
        errId: 'Service.aqm.agent.stateChange',
      },
    })),
    /**
     * Retrieves list of buddy agents
     * @param p.data - Buddy agent query parameters
     * @public
     */
    buddyAgents: routing.req((p: {data: Agent.BuddyAgents}) => ({
      url: `/v1/agents/buddyList`,
      host: WCC_API_GATEWAY,
      data: {...p.data},
      err,
      method: HTTP_METHODS.POST,
      notifSuccess: {
        bind: {
          type: CC_EVENTS.AGENT_BUDDY_AGENTS,
          data: {type: CC_EVENTS.AGENT_BUDDY_AGENTS_SUCCESS},
        },
        msg: {} as Agent.BuddyAgentsSuccess,
      },
      notifFail: {
        bind: {
          type: CC_EVENTS.AGENT_BUDDY_AGENTS,
          data: {type: CC_EVENTS.AGENT_BUDDY_AGENTS_RETRIEVE_FAILED},
        },
        errId: 'Service.aqm.agent.BuddyAgentsRetrieveFailed',
      },
    })),
    /**
     * V2: changes the agent's state on the given channels. The backend sends one
     * `AgentChannelStateChanged` per channel; this resolves on the first one and
     * ContactCenter waits for the rest.
     * @param p.data - Channel state change parameters
     * @public
     */
    stateChangeV2: routing.req((p: {data: Agent.ChannelStateChangeRequest}) => ({
      url: '/v2/agents/session/state',
      host: WCC_API_GATEWAY,
      data: p.data,
      err,
      method: HTTP_METHODS.PUT,
      notifSuccess: {
        bind: {
          type: AGENT_CHANNEL_STATE_ENVELOPES,
          data: {type: AGENT_CHANNEL_EVENTS.AGENT_CHANNEL_STATE_CHANGED},
        },
        msg: {} as Agent.ChannelStateChangeSuccess,
      },
      notifFail: {
        bind: {
          type: AGENT_CHANNEL_STATE_ENVELOPES,
          data: {type: AGENT_CHANNEL_EVENTS.AGENT_CHANNEL_STATE_CHANGE_FAILED},
        },
        errId: 'Service.aqm.agent.stateChange',
      },
    })),
  };
}
