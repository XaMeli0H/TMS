// Whether the app has been running since an earlier page (docs/mobile.md, the full-screen record's
// Back). The tab bar marks the shell as ready after its first commit; a record view that opens later
// was reached by a navigation inside the app, so its Back goes back in history. One opened by the
// first load of the page (a shared link, a reload) has nothing of ours to go back to: its Back goes
// to the list instead.
let ready = false;

export function markShellReady(): void {
  ready = true;
}

export function shellWasReady(): boolean {
  return ready;
}
