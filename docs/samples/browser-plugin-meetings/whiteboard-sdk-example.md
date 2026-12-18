# In-meeting whiteboards with the Meetings SDK

Use the signed-in SDK instance that joins the meeting. Mount the editor in a visible part of your app.
The SDK opens the currently presented board using each participant's own authorization. The hosted
editor must support your app's HTTPS origin. The production start route requires a trusted HTTPS
`*.webex.com` origin. An HTTPS Amplify preview still needs an editor-approved host; changing sample
code does not grant that approval.

| SDK method | Use it to |
| --- | --- |
| `getState()` | Read whether a board is presented and whether the participant can start or stop sharing. This is a synchronous snapshot. |
| `createAndShare({title})` | Create and request sharing of a fresh board. An eligible hosted start can replace the current screen share or whiteboard. The promise resolves when the SDK confirms the share for the presenting device. |
| `open({iframe})` | Open the shared board in a mounted, blank iframe. `ready` means the editor loaded. `unchanged` means the current editor is already displaying the board. |
| `stopSharing()` | Request the end of the current whiteboard share from its presenting device when `canStopSharing` is true. The promise waits for the confirmed meeting update. |
| `close()` | Close the local editor and release its SDK resources. The saved board and meeting share remain available. |

Call the following after joining a meeting. Connect its `create` and `stop` functions to your buttons,
and apply `canStartSharing` and `canStopSharing` from `renderState`. Give the container enough space
for the editor. The `reportError` callback can display a message using the error's stable `code`.
Explain that hosted **New Whiteboard** can replace the current presentation with a fresh board.
The initiating participant can be the current presenter or any other participant with sharing
permission. Keep the current presentation visible until Locus confirms the new board. The SDK
requests a single grant, and Locus decides competing requests. **Close for all** is available to
the device presenting the board. The SDK checks the board and presenting device before sending
the request. Locus releases the board active when it processes the request, so a concurrent
replacement may also close. The saved board remains available. The localhost pilot requires
screen sharing to end before starting or replacing a board.

The editor shows **Export as PDF** for participants whose device and meeting settings allow it.
Click the editor's download button to save a snapshot. The SDK supplies the permission through the
existing `open({iframe})` flow. Each download uses the board visible in that editor.

```js
function attachWhiteboard(meeting, container, renderState, reportError) {
  const whiteboard = meeting.whiteboard;
  const events = [
    'meeting:startedSharingWhiteboard',
    'meeting:stoppedSharingWhiteboard',
    'meeting:startedSharingRemote',
    'meeting:stoppedSharingRemote',
    'meeting:actionsUpdate',
    'meeting:meetingInfoAvailable',
    'meeting:self:guestAdmitted',
    'meeting:reconnectionSuccess',
  ];
  let editor;
  let disposed = false;
  let opening = Promise.resolve();

  function renderControls() {
    if (!disposed) renderState(whiteboard.getState());
  }

  function refresh() {
    if (disposed) return;
    renderControls();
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

  async function mutate(action) {
    try {
      const operation = action();
      renderControls();
      return await operation;
    } finally {
      renderControls();
    }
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
    create: (title) => mutate(() => whiteboard.createAndShare({title})),
    stop: () => mutate(() => whiteboard.stopSharing()),
    refresh,
    dispose,
  };
}
```

The Start event sends the presenter and viewers through the same refresh function. The first
refresh after join covers a board already being presented. For a participant who waits in the lobby,
`meeting:self:guestAdmitted` runs the same refresh when the host admits them. When the app reveals
the editor after it was hidden, call `refresh()` again so `open()` can measure the frame.
Call `dispose()` when switching meetings. The [Meetings sample](index.html) also demonstrates
error messages, collapsed panels, remote preview, and reconnect behavior. [Sample controller](whiteboard.js)

## Hosted acceptance

Use the [authorized hosted sample](https://whiteboard-sdk.webex.com/samples/browser-plugin-meetings/)
or another preview on an origin trusted by the editor. Verify the Webex OAuth redirect and the
editor's parent-origin policy on that URL. Record the origin and build revision with the test result.

1. Use two browser profiles with separate Webex accounts. Open the default sample in one profile
   and the `?meetings` variant in the other. Join the same meeting and expand **Screen share** in
   both.
2. With screen sharing idle, confirm the presenter has `canStartSharing: true` and click
   **New Whiteboard**. Verify that both sample instances open the same board automatically.
3. Check drawing in both directions, persisted content after reopening, and reconnect. Have an
   eligible participant join after the board is already shared. Verify that the current board
   opens automatically and **New Whiteboard** becomes available when their sharing permission
   resolves. Repeat with the host admitting the participant from the lobby and verify that a single
   **Join Meeting** click is enough. Click **New Whiteboard** and verify that everyone switches to the
   newly confirmed board.
4. Repeat with a published screen share. For an eligible participant, verify that **New Whiteboard**
   remains available and its note explains that it can replace the active share. Click it without
   an extra confirmation or a preliminary Stop. Both samples must switch only when Locus confirms
   the new whiteboard, presenter, and device. Test both self and another participant as the screen
   presenter. After confirmed takeover, verify that the previous presenter's local screen video
   and shared audio stop rather than continuing to publish behind the board.
5. While the board is shared, publish a screen through the existing Screen share controls. Verify
   that the confirmed screen presentation replaces the board view, with ordinary remote video and
   shared audio intact. Cover both multistream and transcoded meeting modes; shared audio remains
   limited to the modes already supported by the sample.
6. Race a screen-share start with **New Whiteboard**. Verify the UI follows the presentation Webex
   confirms, does not issue an extra release, and does not report an unconfirmed request as success.
   A rejected or uncertain request must preserve the confirmed view and its existing recovery flow.
7. While the first board is shared, use **New Whiteboard** from its presenter, then from a different
   eligible participant. Include a third signed-in viewer. Verify that each click creates a fresh
   board and all viewers switch after the grant. Draw on the outgoing board just before switching,
   then reopen it and check that the last stroke was saved. Verify that the prior share stays
   visible if the replacement fails. Check that a participant barred by meeting policy cannot
   create a board. Repeat with the same account moving between devices and race two starts while
   the old board is visible.
8. Verify that hosted **Close for all** is enabled on the presenting device and disabled for
   viewers, including another device signed in to the same account. Click it and verify all
   editors close after the meeting update and participants stay in the meeting. Race Close with
   **New Whiteboard** and check that every client follows the confirmed floor. In the local
   pilot, exercise Close with screen sharing idle and verify that screen sharing disables New.
9. Open a board with export permitted and verify the editor's download button saves a PDF
   containing both participants' drawings. Continue drawing after the download. Repeat from
   a newly opened editor with the organization policy disabled and with a participant blocked
   by the meeting's external export policy. The download button should be unavailable in both cases.

The isolated localhost pilot uses an integration editor and legacy floor requests. Record the
hosted build revision and the result of each live scenario.
[SDK contract](../../../packages/@webex/plugin-meetings/src/meeting/docs/README.md)
