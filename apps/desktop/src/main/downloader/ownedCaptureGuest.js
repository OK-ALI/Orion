/** Find an unambiguous, already-attached Player guest owned by the trusted sender. */
function findAttachedCaptureGuest({ sender, mainWindow, contents, playerSession }) {
  if (!sender || sender.isDestroyed?.() || !mainWindow || mainWindow.isDestroyed?.()
    || mainWindow.webContents !== sender || !playerSession) return null;
  let found = null;
  for (const guest of contents || []) {
    try {
      if (guest.isDestroyed() || guest.getType() !== 'webview'
        || guest.hostWebContents?.id !== sender.id || guest.session !== playerSession
        || !Number.isInteger(guest.id) || guest.id <= 0) continue;
      if (found !== null) return null; // Never guess between multiple guests.
      found = guest.id;
    } catch {} // A concurrently destroyed guest cannot become capture authority.
  }
  return found;
}
module.exports = { findAttachedCaptureGuest };
