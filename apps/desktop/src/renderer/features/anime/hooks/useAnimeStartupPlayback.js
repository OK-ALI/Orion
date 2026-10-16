import { useEffect } from 'react';
import { getReadyWebContentsId } from '../../player/services/webviewLifecycle';

/** AniEmbed may restore its timestamp without starting the restored video.
 * Consume that one explicit Resume intent through Orion's existing native controls.
 * General sources, AniLink, subsequent pauses and seek ownership stay with their owners. */
export function useAnimeStartupPlayback({ anime, sourceId, playing, webviewRef, playbackIntentRef }) {
  const active = anime?.active && anime.state === 'verified' && sourceId === 'aniembed';
  const url = anime?.url;
  useEffect(() => {
    const intent = playbackIntentRef.current;
    const target = Number(intent?.position);
    if (!active || !playing || intent?.type !== 'resume' || !(target > 0)) return;
    let cancelled = false, timer, attempts = 0, owned = null;
    const startedAt = Date.now();
    const current = () => !cancelled && playbackIntentRef.current === intent && (!owned || webviewRef.current === owned);
    const poll = async () => {
      if (!current() || ++attempts > 90) return;
      const view = webviewRef.current;
      const id = getReadyWebContentsId(view);
      if (id) {
        owned = view;
        try {
          const progress = await window.electron?.queryVideoProgress?.(id);
          if (!current()) return;
          if (Number(progress?.lastPlaybackGestureAt) >= startedAt) return;
          if (progress && Number.isFinite(progress.duration) && progress.duration > 0) {
            if (!progress.paused) return;
            if (progress.readyState >= 1 && Math.abs(progress.currentTime - target) <= 7) {
              try { await window.electron?.controlVideo?.(id, 'play'); } catch {} 
              return;
            }
          }
        } catch { /* The ordinary source-health owner reports startup failures. */ }
      }
      if (current()) timer = setTimeout(poll, 1000);
    };
    poll();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [active, url, sourceId, playing, webviewRef, playbackIntentRef]);
}
