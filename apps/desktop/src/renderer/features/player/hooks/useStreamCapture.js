import { useEffect, useRef } from "react";
import { getReadyWebContentsId } from "../services/webviewLifecycle";

export const CAPTURE_START_TIMEOUT_MS = 10_000;

/** One existing main-process capture, with bounded startup and late-session cleanup. */
export function useStreamCapture({
  mediaIdentity, sourceId, captureKey, captureNonce = 0, webviewRef,
  onSession, setCandidateUrl, setCandidateContext, onFailure,
}) {
  const callbacks = useRef(null);
  callbacks.current = { onSession, setCandidateUrl, setCandidateContext, onFailure };
  const { mediaType, mediaId, season, episode } = mediaIdentity;

  useEffect(() => {
    let disposed = false;
    let stopped = false;
    let openedSessionId = null;
    const release = (id) => {
      if (!id) return;
      try { Promise.resolve(window.electron?.endStreamCapture?.(id)).catch(() => {}); } catch {}
    };
    const fail = (code, error) => {
      if (disposed || stopped) return;
      stopped = true;
      callbacks.current.onFailure?.({ ok: false, stage: "capture_start", code, error });
    };
    callbacks.current.onSession(null);
    callbacks.current.setCandidateUrl(null);
    callbacks.current.setCandidateContext(null);
    const timer = window.setTimeout(() => fail(
      "capture_start_timeout", "Download capture did not start in time. Retry preparation.",
    ), CAPTURE_START_TIMEOUT_MS);
    const identity = mediaType === "tv" ? { mediaType, mediaId, season, episode } : { mediaType, mediaId };
    Promise.resolve().then(() => window.electron?.beginStreamCapture?.({
      mediaIdentity: identity, sourceId, webContentsId: getReadyWebContentsId(webviewRef.current),
    })).then((session) => {
      if (disposed || stopped) {
        release(session?.id);
        return;
      }
      if (typeof session?.id !== "string" || !session.id) {
        fail("capture_failed", "Orion could not start download capture. Retry preparation.");
        return;
      }
      openedSessionId = session.id;
      callbacks.current.onSession(openedSessionId);
    }).catch(() => fail("capture_failed", "Orion could not start download capture. Retry preparation."))
      .finally(() => window.clearTimeout(timer));
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      release(openedSessionId);
    };
  }, [mediaType, mediaId, season, episode, sourceId, captureKey, captureNonce, webviewRef]);
}