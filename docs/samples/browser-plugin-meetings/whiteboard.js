/* eslint-env browser */
/* A sample UI for the meeting-bound SDK API. Warhol networking stays in the SDK/editor. */
window.createMeetingWhiteboardControls = function createMeetingWhiteboardControls(getMeeting) {
  const root = document.getElementById('whiteboard-controls');
  const host = document.getElementById('whiteboard-editor');
  const status = document.getElementById('whiteboard-status');
  const title = document.getElementById('whiteboard-title');
  const createButton = document.getElementById('whiteboard-new');
  const createNote = document.getElementById('whiteboard-create-note');
  const stopButton = document.getElementById('whiteboard-stop');
  const retryButton = document.getElementById('whiteboard-retry-share');
  const content = document.getElementById('screenshare-content');
  const toggle = document.getElementById('screenshare-toggle');
  const remoteShare = document.getElementById('remote-screenshare');
  const remotePreviewNote = document.getElementById('remote-whiteboard-preview-note');
  let current;
  let client;
  let closing = Promise.resolve();
  let visibilityTask;

  const messages = {
    WHITEBOARD_UNAVAILABLE: 'Whiteboards are unavailable in this meeting or environment. An approved whiteboard integration is required.',
    WHITEBOARD_TEST_MEETING_REQUIRED: 'Use a regular non-Space meeting with a distinct signed-in account for each participant.',
    WHITEBOARD_CREATE_REJECTED: 'The Board service rejected whiteboard creation.',
    WHITEBOARD_SHARE_NOT_ALLOWED: 'You do not have permission to start a whiteboard in this meeting.',
    WHITEBOARD_STATE_UNAVAILABLE: 'Checking the current whiteboard share. The meeting is still synchronizing.',
    WHITEBOARD_CONFLICT: 'The presentation or whiteboard request changed. Wait for the meeting to update before trying again.',
    WHITEBOARD_NOT_OWNER: 'This device cannot stop the current whiteboard share.',
    WHITEBOARD_TIMEOUT: 'The whiteboard request timed out.',
    WHITEBOARD_OUTCOME_UNKNOWN: 'Webex has not confirmed the whiteboard request.',
    WHITEBOARD_CLEANUP_FAILED: 'Webex could not finish cleaning up whiteboard authorization.',
  };

  const startBlockedMessages = {
    unavailable: 'Whiteboard sharing is unavailable in this meeting or environment.',
    synchronizing: 'Waiting for the meeting to synchronize.',
    'screen-share-active': 'This meeting’s whiteboard integration cannot replace the active screen share.',
    'whiteboard-active': 'A whiteboard is already shared. Start a new board after the current share ends.',
    pending: 'Waiting for whiteboard sharing permissions.',
    denied: messages.WHITEBOARD_SHARE_NOT_ALLOWED,
    'sharing-blocked': 'Sharing is restricted. Ask the host or presenter to make you the presenter.',
    'external-organization': 'Only participants from the meeting’s organization can start a whiteboard.',
    away: 'Return to the meeting to start a whiteboard.',
    interpreter: 'The interpreter role cannot start a whiteboard.',
    breakout: 'Return to the main session to start a whiteboard in this sample.',
    'operation-pending': 'A whiteboard request is in progress.',
  };

  const disconnectedMessage = 'You are no longer connected to this meeting. Rejoin to reopen the whiteboard.';
  const departureMessages = new Map([
    ['INACTIVE', 'Webex disconnected this device for inactivity. Rejoin the meeting to reopen the whiteboard.'],
    ['MEDIA_RELEASED', 'Webex ended this device’s meeting media session. Rejoin the meeting to reopen the whiteboard.'],
    ['SELF_REMOVED', 'Webex removed you from the meeting.'],
    ['MEETING_INACTIVE_TERMINATING', 'The meeting ended.'],
    ['MEETING_CONNECTION_FAILED', 'The meeting connection failed. Rejoin to reopen the whiteboard.'],
    ['NO_MEETINGS_TO_SYNC', 'Webex did not find this meeting during synchronization. Rejoin to reopen the whiteboard.'],
    ['LOCUS_DTO_SYNC_FAILED', 'The meeting could not be synchronized. Rejoin to reopen the whiteboard.'],
  ]);

  function active(context) {
    return current === context && getMeeting() === context.meeting;
  }

  function show(message) {
    status.textContent = message;
  }

  function sharingErrorMessage(error, context, action) {
    if (action === 'stop') {
      if (error.code === 'WHITEBOARD_UNAVAILABLE') return 'Close for all is unavailable for this meeting.';
      if (error.code === 'WHITEBOARD_CONFLICT') return 'The whiteboard share changed before the close was confirmed.';
      if (error.code === 'WHITEBOARD_TIMEOUT') return 'Webex has not confirmed that the whiteboard closed.';
    }
    if (error.code === 'WHITEBOARD_CONFLICT' || error.code === 'WHITEBOARD_SHARE_NOT_ALLOWED') {
      const {startBlockedReason} = context.api.getState();
      return startBlockedMessages[startBlockedReason] || messages[error.code];
    }
    if (error.code === 'WHITEBOARD_CREATE_REJECTED' && Number.isInteger(error.statusCode)) {
      return `The Board service rejected whiteboard creation (HTTP ${error.statusCode}).`;
    }
    if (error.code === 'WHITEBOARD_OUTCOME_UNKNOWN') {
      const phaseMessages = {
        create: 'Webex has not confirmed board creation.',
        authorize: 'Webex has not confirmed whiteboard authorization.',
        share: 'Webex has not confirmed the meeting share.',
      };
      return phaseMessages[error.stage] || messages[error.code];
    }
    return messages[error.code] || 'The whiteboard request could not be completed.';
  }

  function openingErrorMessage(error) {
    const stages = {
      'editor-connect': 'The hosted whiteboard editor did not initialize',
      'editor-context': 'The hosted whiteboard editor did not respond to initialization. Check that it allows this site’s origin',
      'editor-render': 'The hosted whiteboard editor did not finish loading the board',
      'board-access': 'This account could not open the shared board through the Board service',
      'board-registration': 'The Board service could not register this editor for live updates',
      'board-realtime-route': 'The Board service returned a live-update server outside the SDK’s trusted routes',
      'board-realtime-busy': 'A live-update connection for this board is still in use in this browser',
      'board-realtime': 'The SDK could not establish the board’s WebSocket connection',
      'board-content': 'The SDK could not load the board’s saved content',
    };
    const message = stages[error.stage];

    if (!message) return messages[error.code] || 'The whiteboard could not be opened.';

    const status = Number.isInteger(error.statusCode) ? ` (HTTP ${error.statusCode})` : '';
    return `${message}${status}.`;
  }

  function controls() {
    const state = current?.api.getState();
    const usable = state?.status === 'ready' && !current.reconnecting;
    const busy = current?.mutation;
    const canStart = usable && state.canStartSharing && !busy;
    const unavailable = state?.status === 'unavailable';
    const blocked = unavailable ? 'Join a supported meeting to use whiteboards.' : startBlockedMessages[state?.startBlockedReason];
    createButton.disabled = !canStart || Boolean(current?.retryShare);
    title.disabled = createButton.disabled;
    createNote.textContent = blocked || (canStart && state.hasShare
      ? 'New Whiteboard replaces the current board after Webex confirms the new share.'
      : 'Where supported, New Whiteboard can replace an active screen share. Screen capture is not required.');
    stopButton.disabled = !usable || Boolean(busy) || !state.canStopSharing;
    retryButton.hidden = !current?.retryShare;
    retryButton.disabled = !canStart;

    const interactive = Boolean(current?.frame && current.frameRevision === current.presentationRevision &&
      (state?.hasShare || state?.status === 'synchronizing' || current.reconnecting));

    remoteShare.hidden = interactive;
    remotePreviewNote.hidden = !state?.hasShare || interactive;
  }

  function removeFrame(context, frame) {
    frame?.remove();
    context.frames.delete(frame);
  }

  function clearRetry(context) {
    clearTimeout(context.timer);
    context.timer = undefined;
  }

  function reset(message = 'Select and join a regular signed-in meeting to use whiteboards.') {
    const previous = current;
    current = undefined;
    if (previous) {
      clearRetry(previous);
      previous.listeners.forEach(([event, handler]) => previous.meeting.off(event, handler));
      previous.frames.forEach((frame) => { frame.hidden = true; });
      // Close invalidates SDK editor work immediately; remove our DOM after its bounded exit.
      let retirement;
      try {
        retirement = Promise.resolve(previous.api.close()).catch(() => undefined);
      } catch {
        retirement = Promise.resolve();
      }
      closing = Promise.all([closing, retirement]).then(() => {
        previous.frames.forEach((frame) => frame.remove());
        previous.frames.clear();
      });
    }
    host.hidden = true;
    show(message);
    controls();
  }

  function visible() {
    for (let element = root; element; element = element.parentElement) {
      const style = getComputedStyle(element);
      if (element.hidden || element.classList.contains('collapsed') || style.display === 'none' ||
          style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0' ||
          style.getPropertyValue('content-visibility') === 'hidden') return false;
      const bounds = element.getBoundingClientRect();
      if (style.display !== 'contents' &&
          ((/hidden|clip|auto|scroll/.test(style.overflowX) && bounds.width <= 0) ||
           (/hidden|clip|auto|scroll/.test(style.overflowY) && bounds.height <= 0))) return false;
    }
    return root.getBoundingClientRect().width > 0 && content.getBoundingClientRect().height > 0;
  }

  function updateVisibility() {
    const expanded = !content.classList.contains('collapsed');
    toggle.setAttribute('aria-expanded', String(expanded));
    const concealed = !visible();
    if (concealed && root.contains(document.activeElement)) toggle.focus();
    root.inert = concealed;
  }

  function visibilityChanged() {
    updateVisibility();
    cancelAnimationFrame(visibilityTask);
    visibilityTask = requestAnimationFrame(() => {
      updateVisibility();
      if (current?.blank && visible()) queueOpen();
    });
  }

  function reveal() {
    content.classList.remove('collapsed');
    const arrow = toggle.querySelector('.arrow');
    arrow.classList.replace('fa-angle-down', 'fa-angle-up');
    visibilityChanged();
  }

  function blankFrame(context) {
    const frame = document.createElement('iframe');
    frame.title = 'Webex whiteboard';
    frame.className = 'whiteboard-frame';
    // Do not set src or srcdoc: the SDK registers its listener before navigation.
    host.hidden = false;
    host.appendChild(frame);
    context.frames.add(frame);
    return frame;
  }

  function queueOpen(retry = false) {
    const context = current;
    if (!context || !active(context)) return;
    if (context.reconnecting) return;
    if (context.api.getState().status === 'unavailable' && !context.frame && !context.blank) {
      show('Join a supported meeting to use whiteboards.');
      controls();
      return;
    }
    if (!retry) {
      clearRetry(context);
      context.retries = 0;
    }
    context.queued = true;
    if (!context.opening) drain(context);
  }

  async function drain(context) {
    context.opening = true;
    controls();
    while (active(context) && context.queued) {
      context.queued = false;
      await closing;
      if (!active(context) || context.reconnecting) break;
      const revision = context.presentationRevision;
      const frame = context.blank || blankFrame(context);
      context.blank = undefined;
      if (!context.mutation && !context.shareFailure) {
        show(context.api.getState().hasShare ? 'Opening the interactive whiteboard…' : 'Checking the current whiteboard share…');
      }
      try {
        const result = await context.api.open({iframe: frame});
        if (!active(context)) break;
        clearRetry(context);
        context.retries = 0;
        switch (result.status) {
          case 'ready':
            if (context.frame && context.frame !== frame) removeFrame(context, context.frame);
            context.frame = frame;
            context.frameRevision = revision;
            context.shareFailure = undefined;
            if (!context.reconnecting && revision === context.presentationRevision) show('Whiteboard ready.');
            break;
          case 'unchanged':
            context.frameRevision = revision;
            context.shareFailure = undefined;
            if (!context.reconnecting && revision === context.presentationRevision) show('Whiteboard ready.');
            break;
          case 'no-share':
            if (context.frame) removeFrame(context, context.frame);
            context.frame = undefined;
            host.hidden = true;
            if (!context.reconnecting && revision === context.presentationRevision) {
              show(context.shareFailure || (context.mutation === 'share'
                ? 'Starting the whiteboard share…' : 'No whiteboard is being shared.'));
            }
            break;
          case 'needs-visible-frame':
            context.blank = frame;
            if (!context.reconnecting && revision === context.presentationRevision) {
              show('Opening the shared whiteboard when Screen share is visible…');
              reveal();
            }
            break;
          default:
            throw new Error('Unexpected whiteboard result');
        }
      } catch (error) {
        if (!active(context)) break;
        if (context.reconnecting || revision !== context.presentationRevision) continue;
        if (error.code !== 'WHITEBOARD_STATE_UNAVAILABLE' && error.code !== 'WHITEBOARD_ABORTED') {
          if (context.frame) removeFrame(context, context.frame);
          context.frame = undefined;
        }
        if (error.code === 'WHITEBOARD_ABORTED') {
          if (!context.queued) show('The whiteboard share changed.');
        } else {
          show(openingErrorMessage(error));
        }
        if (error.code === 'WHITEBOARD_STATE_UNAVAILABLE' && !context.queued && context.retries < 3) {
          context.retries += 1;
          context.timer = setTimeout(() => {
            context.timer = undefined;
            if (active(context)) queueOpen(true);
          }, 250);
        } else if (error.code === 'WHITEBOARD_STATE_UNAVAILABLE' && context.retries >= 3) {
          show('The meeting is still synchronizing. Rejoin if the whiteboard stays unavailable.');
        }
      } finally {
        if (frame !== context.frame && frame !== context.blank) removeFrame(context, frame);
        if (active(context)) {
          host.hidden = !context.frame && !context.blank;
          updateVisibility();
        }
      }
    }
    context.opening = false;
    if (active(context)) controls();
  }

  function select() {
    const meeting = getMeeting();
    if (current?.meeting === meeting) {
      controls();
      return;
    }
    reset();
    if (!meeting) return;
    const api = meeting.whiteboard;
    if (!api || typeof api.open !== 'function' || typeof api.getState !== 'function') {
      show('Whiteboards are unavailable with this SDK.');
      return;
    }
    const context = {meeting, api, frames: new Set(), listeners: [], retries: 0, presentationRevision: 0};
    current = context;
    const listen = (event, handler) => {
      context.listeners.push([event, handler]);
      meeting.on(event, handler);
    };
    const reconcile = () => {
      if (!active(context)) return;
      controls();
      queueOpen();
    };
    ['meeting:startedSharingWhiteboard', 'meeting:stoppedSharingWhiteboard',
      'meeting:startedSharingRemote', 'meeting:stoppedSharingRemote'].forEach((event) => listen(event, () => {
      context.presentationRevision += 1;
      reconcile();
    }));
    listen('meeting:actionsUpdate', reconcile);
    // Admission can change whiteboard availability while the presentation stays the same.
    listen('meeting:self:guestAdmitted', () => queueMicrotask(reconcile));
    ['meeting:self:isSharingBlocked', 'meeting:self:brbUpdate', 'meeting:self:rolesChanged',
      'meeting:breakouts:update', 'meeting:breakouts:leave', 'meeting:meetingInfoAvailable'].forEach((event) =>
      listen(event, () => {
        // Some events fire before the SDK finishes applying the update.
        queueMicrotask(() => { if (active(context)) controls(); });
      })
    );
    listen('meeting:reconnectionSuccess', () => {
      if (!active(context)) return;
      context.reconnecting = false;
      reconcile();
    });
    listen('meeting:reconnectionStarting', () => {
      if (!active(context)) return;
      context.reconnecting = true;
      clearRetry(context);
      show('Reconnecting to the meeting. Keeping the current whiteboard view.');
      controls();
    });
    listen('meeting:reconnectionFailure', () => {
      if (!active(context)) return;
      context.reconnecting = true;
      clearRetry(context);
      show('Meeting reconnection failed. Rejoin the meeting to reopen the whiteboard.');
      controls();
    });
    listen('meeting:stateChange', reconcile);
    listen('meeting:self:left', (reason) => {
      if (active(context)) reset(departureMessages.get(reason) || disconnectedMessage);
    });
    controls();
    queueOpen();
  }

  function joinedMeeting() {
    // An explicit successful rejoin starts a new sample context after a failed reconnect.
    if (current?.meeting === getMeeting() && current.reconnecting) reset();
    const previous = current;
    select();
    if (current === previous) queueOpen();
  }

  async function mutate(action, options) {
    const context = current;
    if (!context || !active(context) || context.mutation || context.reconnecting) return;
    const permission = action === 'share' ? 'canStartSharing' : 'canStopSharing';
    if (!context.api.getState()[permission]) return;
    const revision = context.presentationRevision;
    context.mutation = action;
    if (action === 'share') context.shareFailure = undefined;
    const pendingMessage = action === 'share'
      ? 'Starting the whiteboard share…'
      : 'Closing the whiteboard for everyone…';
    show(pendingMessage);
    controls();
    try {
      await closing;
      if (!active(context) || context.reconnecting) return;
      if (revision !== context.presentationRevision || !context.api.getState()[permission]) {
        show(messages.WHITEBOARD_CONFLICT);
        queueOpen();
        return;
      }
      if (action === 'share') await context.api.createAndShare(options);
      else await context.api.stopSharing();
      if (!active(context)) return;
      context.retryShare = undefined;
      if (status.textContent === pendingMessage) {
        show(action === 'share' ? 'Whiteboard sharing confirmed.' : 'Whiteboard closed for everyone.');
      }
    } catch (error) {
      if (!active(context)) return;
      const message = sharingErrorMessage(error, context, action);
      if (action === 'share' && error.code !== 'WHITEBOARD_CONFLICT') context.shareFailure = message;
      show(message);
      const retryable = ['WHITEBOARD_STATE_UNAVAILABLE', 'WHITEBOARD_TIMEOUT',
        'WHITEBOARD_OUTCOME_UNKNOWN', 'WHITEBOARD_OPERATION_FAILED', 'WHITEBOARD_CLEANUP_FAILED'].includes(error.code);
      if (action === 'share') {
        if (retryable) context.retryShare = options || {};
        if (error.code === 'WHITEBOARD_CONFLICT') context.retryShare = undefined;
      }
    } finally {
      context.mutation = undefined;
      if (active(context)) controls();
    }
  }

  function meetingRemoved({meetingId, reason}) {
    if (current?.meeting.id === meetingId) {
      reset(departureMessages.get(reason) || disconnectedMessage);
    }
  }

  function setClient(next) {
    if (client === next) return;
    reset();
    client?.meetings.off('meeting:removed', meetingRemoved);
    client = next;
    client?.meetings.on('meeting:removed', meetingRemoved);
  }

  createButton.addEventListener('click', () => {
    const value = title.value.trim();
    mutate('share', value ? {title: value} : undefined);
  });
  stopButton.addEventListener('click', () => mutate('stop'));
  retryButton.addEventListener('click', () => mutate('share', current?.retryShare));
  toggle.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggle.click();
    }
  });
  window.addEventListener('resize', visibilityChanged);
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) setClient(undefined);
  });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;

    const previous = current;
    visibilityChanged();
    select();
    if (current === previous) queueOpen();
  });
  updateVisibility();
  controls();
  return {select, joined: joinedMeeting, reset, setClient, visibilityChanged};
};
