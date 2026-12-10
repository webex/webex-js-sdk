/* eslint-env worker */
import {KeepaliveStatusMessage, WorkerMessageType} from '../../common/types';

let keepaliveTimer: NodeJS.Timeout | undefined;
let keepAliveRetryCount = 0;

const clearKeepaliveTimer = () => {
  if (keepaliveTimer) {
    clearInterval(keepaliveTimer);
    keepaliveTimer = undefined;
  }
};

const messageHandler = (event: MessageEvent) => {
  const {type} = event.data;

  if (type === WorkerMessageType.START_KEEPALIVE) {
    const {interval, retryCountThreshold} = event.data;
    clearKeepaliveTimer();
    keepAliveRetryCount = 0;

    keepaliveTimer = setInterval(() => {
      if (keepAliveRetryCount < retryCountThreshold) {
        postMessage({
          type: WorkerMessageType.SEND_KEEPALIVE,
        });
      }
    }, interval * 1000);
  }

  if (type === WorkerMessageType.KEEPALIVE_RESULT) {
    if (event.data.err === undefined) {
      if (keepAliveRetryCount > 0) {
        postMessage({
          type: WorkerMessageType.KEEPALIVE_SUCCESS,
          statusCode: event.data.statusCode,
        } as KeepaliveStatusMessage);
      }
      keepAliveRetryCount = 0;
    } else {
      keepAliveRetryCount += 1;
      postMessage({
        type: WorkerMessageType.KEEPALIVE_FAILURE,
        err: event.data.err,
        keepAliveRetryCount,
      } as KeepaliveStatusMessage);
    }
  }

  if (type === WorkerMessageType.CLEAR_KEEPALIVE) {
    clearKeepaliveTimer();
    keepAliveRetryCount = 0;
  }
};

// eslint-disable-next-line no-restricted-globals
self.addEventListener('message', messageHandler);
export default messageHandler;
