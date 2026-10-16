import { useCallback, useEffect, useRef } from "react";
import {
  advanceDownloadSourceRecovery, resolveDownloadRecoveryConsent, DOWNLOAD_SOURCE_ATTEMPT_MS,
} from "../services/downloadSourceRecovery";

export function useDownloadSourceRecovery(options) {
  const { captureSessionId, active, consent } = options;
  const latest = useRef(options);
  latest.current = options;

  const continueRecovery = useCallback((sessionId, result) => {
    const state = latest.current;
    if (!state.active || state.captureSessionId !== sessionId) return;
    const recovery = state.recoveryRef.current;
    const next = advanceDownloadSourceRecovery(state.mediaType, state.sourceId, result, recovery);
    if (next.action === "fail") return state.fail(next.error);
    state.setPlaying(false);
    if (next.action === "consent") {
      state.setConsent({ ...next, sessionId, result });
      return;
    }
    state.setCandidateContext(null);
    state.setCandidateUrl(null);
    state.setVerifiedCandidateId("");
    state.setCaptureSessionId(null);
    recovery.lastFailure = null;
    recovery.reload = false;
    if (next.action === "refresh") {
      state.setCaptureNonce((value) => value + 1);
      return;
    }
    state.setTarget((current) => current && {
      ...current,
      sourceId: next.sourceId,
      key: current.mediaType === "movie"
        ? `movie:${current.mediaId}:${next.sourceId}`
        : `tv:${current.mediaId}:${current.season}:${current.episode}:${next.sourceId}`,
    });
    state.setPlayerSource(next.sourceId);
  }, []);

  const recover = useCallback((sessionId, result) => {
    const state = latest.current;
    if (!sessionId || sessionId !== state.captureSessionId || !state.active || state.consent) return;
    const recovery = state.recoveryRef.current;
    if (recovery.handledSession === sessionId) return;
    recovery.handledSession = sessionId;
    continueRecovery(sessionId, result);
  }, [continueRecovery]);

  const answerConsent = useCallback((approved) => {
    const state = latest.current;
    const pending = state.consent;
    state.setConsent(null);
    if (!pending || !state.active || pending.sessionId !== state.captureSessionId) return;
    resolveDownloadRecoveryConsent(state.recoveryRef.current, pending.kind, approved);
    continueRecovery(pending.sessionId, pending.result);
  }, [continueRecovery]);

  useEffect(() => {
    if (!active || !captureSessionId || consent) return undefined;
    const timer = window.setTimeout(() => recover(
      captureSessionId,
      latest.current.recoveryRef.current.lastFailure || {
        ok: false, code: "no_candidate", stage: "candidate_capture",
        error: "This source did not provide downloadable media in time.",
      },
    ), DOWNLOAD_SOURCE_ATTEMPT_MS);
    return () => window.clearTimeout(timer);
  }, [captureSessionId, active, consent, recover]);

  return { recover, answerConsent };
}
