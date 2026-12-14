# In-meeting whiteboards with the Meetings SDK

Use the signed-in SDK instance that joins the meeting. Mount the editor in a visible part of your app.
The SDK opens the currently presented board using each participant's own authorization. The hosted
editor must support your app's HTTPS origin.

| SDK method | Use it to |
| --- | --- |
| `getState()` | Read whether a board is presented and whether the participant can start or stop sharing. This is a synchronous snapshot. |
| `createAndShare({title})` | Request a new whiteboard. The promise resolves when the SDK confirms the share for the presenting device. |
| `open({iframe})` | Open the shared board in a mounted, blank iframe. `ready` means the editor loaded. `unchanged` means the current editor is already displaying the board. |
| `stopSharing()` | Request the end of the current share from its presenting device. |
| `close()` | Close the local editor and release its SDK resources. The saved board and meeting share remain available. |

Call the following after joining a meeting. Connect its `create` and `stop` functions to your buttons,
and apply `canStartSharing` and `canStopSharing` from `renderState`. Give the container enough space
for the editor. The `reportError` callback can display a message using the error's stable `code`.

```js
function attachWhiteboard(meeting, container, renderState, reportError) {
  const whiteboard = meeting.whiteboard;
  const events = [
    'meeting:startedSharingWhiteboard',
    'meeting:stoppedSharingWhiteboard',
    'meeting:startedSharingRemote',
    'meeting:stoppedSharingRemote',
    'meeting:actionsUpdate',
    'meeting:reconnectionSuccess',
  ];
  let editor;
  let disposed = false;
  let opening = Promise.resolve();

  function refresh() {
    if (disposed) return;
    renderState(whiteboard.getState());
    opening = opening.then(async () => {
      if (disposed) return;
      const state = whiteboard.getState();

      if (state.status === 'synchronizing') return;
      if (!state.hasShare) {
        await whiteboard.close();
        editor?.remove();
        editor = undefined;
        return;
      }

      const iframe = document.createElement('iframe');
      iframe.title = 'Webex whiteboard';
      iframe.style.width = '100%';
      iframe.style.height = '520px';
      container.append(iframe);
      try {
        const {status} = await whiteboard.open({iframe});
        if (!disposed && status === 'ready') {
          editor?.remove();
          editor = iframe;
        } else if (status === 'no-share') {
          editor?.remove();
          editor = undefined;
        }
      } finally {
        if (editor !== iframe) iframe.remove();
      }
    }).catch((error) => { if (!disposed) reportError(error); });
  }

  async function dispose() {
    if (disposed) return;
    disposed = true;
    events.forEach((event) => meeting.off(event, refresh));
    meeting.off('meeting:self:left', onLeave);
    try {
      await whiteboard.close();
    } finally {
      editor?.remove();
    }
  }

  function onLeave() {
    dispose().catch(reportError);
  }

  events.forEach((event) => meeting.on(event, refresh));
  meeting.on('meeting:self:left', onLeave);
  refresh();

  return {
    create: (title) => whiteboard.createAndShare({title}),
    stop: () => whiteboard.stopSharing(),
    refresh,
    dispose,
  };
}
```

The Start event sends the presenter and viewers through the same refresh function. The first
refresh after join covers a board already being presented. When the app reveals the editor after
it was hidden, call `refresh()` again so `open()` can measure the frame. Call `dispose()` when
switching meetings. The [Meetings sample](index.html) also demonstrates
error messages, collapsed panels, remote preview, and reconnect behavior. [Sample controller](whiteboard.js)

## Amplify acceptance

Use the preview generated for the feature branch. Verify the Webex OAuth redirect and the editor's
parent-origin policy on that URL. The access token form supports controlled testing with each
participant's own token. Record the origin and release build along with the test result.

1. Join the same meeting from the preview and the Webex Web Client. Start a board in the Web Client
   and confirm the sample opens automatically. Check drawing in both directions and reload from
   saved content.
2. When `canStartSharing` is true for the preview, click **New Whiteboard** and verify the Web Client
   opens the new board automatically. Verify late join and reconnect with the same board.
3. Test replacement and **Close for all** after the corresponding service capabilities are enabled.
   Include a same-account device handoff and confirm that ordinary screen sharing and audio work.

The current hosted build can follow an authorized Webex share. Hosted creation, replacement, and
release require the production Board and Locus contracts. The isolated localhost pilot uses an
integration editor and legacy floor requests. [SDK contract](../../../packages/@webex/plugin-meetings/src/meeting/docs/README.md)
