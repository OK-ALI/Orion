import { useEffect, useState } from "react";
import { CleanRow, Toggle } from "../components/SettingsControls";
import { Divider, SectionGroupHeader } from "./SystemSettings";
import {
  GLIMPSE_PREFS_EVENT,
  readGlimpsePrefs,
  saveGlimpsePrefs,
} from "../../glimpse/glimpseDesktopIntelligence";

export default function GlimpseSettingsSection({ sectionRef }) {
  const [prefs, setPrefs] = useState(() => readGlimpsePrefs());

  useEffect(() => {
    const sync = (event) => setPrefs(event?.detail || readGlimpsePrefs());
    window.addEventListener(GLIMPSE_PREFS_EVENT, sync);
    return () => window.removeEventListener(GLIMPSE_PREFS_EVENT, sync);
  }, []);

  const update = (key, value) => {
    const next = { ...prefs, [key]: value };
    if (key === "rememberPosition" && !value) next.position = null;
    setPrefs(next);
    saveGlimpsePrefs(next);
  };

  return (
    <div ref={sectionRef} style={{ scrollMarginTop: 80 }}>
      <SectionGroupHeader
        title="Glimpse"
        subtitle="Playback, ambient glow, and on-device smart recommendations for Glimpse"
      />
      <CleanRow
        title="Start muted"
        description="Open Glimpse with muted audio. You can unmute any time during a session."
        right={(
          <Toggle
            value={Boolean(prefs.startMuted)}
            onChange={(value) => update("startMuted", value)}
            title="Glimpse: Start muted"
          />
        )}
      />
      <Divider />
      <CleanRow
        title="Auto-advance"
        description="Automatically move to the next clip when the current clip finishes."
        right={(
          <Toggle
            value={Boolean(prefs.autoAdvance)}
            onChange={(value) => update("autoAdvance", value)}
            title="Glimpse: Auto-advance"
          />
        )}
      />
      <Divider />
      <CleanRow
        title="Ambient glow"
        description="Let artwork colors glow softly behind the Glimpse stage."
        right={(
          <Toggle
            value={Boolean(prefs.ambientGlow)}
            onChange={(value) => update("ambientGlow", value)}
            title="Glimpse: Ambient glow"
          />
        )}
      />
      <Divider />
      <CleanRow
        title="Remember my place"
        description="Restore your last tab and clip when you reopen Glimpse."
        right={(
          <Toggle
            value={Boolean(prefs.rememberPosition)}
            onChange={(value) => update("rememberPosition", value)}
            title="Glimpse: Remember my place"
          />
        )}
      />
      <Divider />
      <CleanRow
        title="Smart recommendations"
        description="Rank upcoming Discover clips from your Likes when sort is set to Manual. Everything stays on this computer."
        right={(
          <Toggle
            value={Boolean(prefs.smartRecommendations)}
            onChange={(value) => update("smartRecommendations", value)}
            title="Glimpse: Smart recommendations"
          />
        )}
      />
      <Divider />
      <CleanRow
        title="Use my Library"
        description="Boost titles on your Watchlist and soften titles you already watched. Requires Smart recommendations."
        right={(
          <Toggle
            value={Boolean(prefs.useLibrary)}
            disabled={!prefs.smartRecommendations}
            onChange={(value) => update("useLibrary", value)}
            title="Glimpse: Use my Library"
          />
        )}
      />
      <Divider />
      <CleanRow
        title="Prioritize scenes & clips"
        description="Show authentic movie and anime scenes ahead of official trailers."
        right={(
          <Toggle
            value={Boolean(prefs.prioritizeScenes)}
            onChange={(value) => update("prioritizeScenes", value)}
            title="Glimpse: Prioritize scenes and clips"
          />
        )}
      />
    </div>
  );
}
