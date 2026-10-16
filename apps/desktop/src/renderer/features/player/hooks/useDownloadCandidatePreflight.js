import { useEffect } from "react";

const MAX_CONCURRENT_PROBES = 2;

export function useDownloadCandidatePreflight({
  active, target, playing, captureSessionId,
  preflightRef, recoveryRef, onVerified, setActive, setPlaying, setShowDownload, onFailure,
}) {
  useEffect(() => {
    if (!active || !target || !playing || !captureSessionId) return undefined;
    let disposed = false;
    let listing = false;
    const pending = new Set();
    const handled = () => disposed || recoveryRef.current.handledSession === captureSessionId;
    const verify = async (candidate) => {
      try {
        let result;
        try {
          result = await window.electron?.preflightStream?.(candidate.id);
        } catch {
          result = { ok: false, code: "network", error: "Orion could not verify this source. Try another source." };
        }
        if (handled()) return;
        if (result?.ok && result?.verified === true) {
          recoveryRef.current.handledSession = captureSessionId;
          onVerified(candidate.id);
          setActive(false);
          setPlaying(false);
          setShowDownload(true);
          return;
        }
        recoveryRef.current.lastFailure = result || {
          ok: false, code: "network", error: "Orion could not verify this source. Try another source.",
        };
      } finally {
        pending.delete(candidate.id);
      }
    };
    const scan = async () => {
      if (listing || pending.size >= MAX_CONCURRENT_PROBES || handled()) return;
      listing = true;
      try {
        const streams = await window.electron?.listStreamCandidates?.({ sessionId: captureSessionId });
        if (handled()) return;
        if (!Array.isArray(streams)) throw new Error("Invalid candidate list");
        for (const candidate of streams) {
          if (handled() || pending.size >= MAX_CONCURRENT_PROBES) break;
          if (!candidate?.id || candidate.sessionId !== captureSessionId
            || candidate.sourceId !== target.sourceId || pending.has(candidate.id)) continue;
          const attemptKey = `${candidate.id}:${candidate.contextRevision || 0}`;
          const attempts = [...preflightRef.current].filter((key) => key.startsWith(`${candidate.id}:`)).length;
          if (preflightRef.current.has(attemptKey) || attempts >= 3) continue;
          preflightRef.current.add(attemptKey);
          pending.add(candidate.id);
          // Both requests still use native bounded, same-context media-byte verification.
          void verify(candidate).catch(() => {});
        }
      } catch {
        if (handled()) return;
        const failure = {
          ok: false, code: "candidate_listing_failed", stage: "candidate_listing",
          error: "Orion could not list captured streams. Retry preparation.",
        };
        recoveryRef.current.lastFailure = failure;
        onFailure?.(failure);
      } finally {
        listing = false;
      }
    };
    void scan();
    const timer = window.setInterval(scan, 1000);
    const listener = window.electron?.onM3u8Found?.(() => { void scan(); });
    return () => {
      disposed = true;
      window.clearInterval(timer);
      if (listener) window.electron?.offM3u8Found?.(listener);
    };
  }, [active, target, playing, captureSessionId, preflightRef,
    recoveryRef, onVerified, setActive, setPlaying, setShowDownload, onFailure]);
}
