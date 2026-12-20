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
        label="Start muted"
        description="Open Glimpse with muted audio. You can unmute any time during a session."
      >
        <Toggle
          checked={Boolean(prefs.startMuted)}
          onChange={(value) => update("startMuted", value)}
          aria-label="Glimpse: Start muted"
        />
      </CleanRow>
      <Divider />
      <CleanRow
        label="Auto-advance"
        description="Automatically move to the next clip when the current clip finishes."
      >
        <Toggle
          checked={Boolean(prefs.autoAdvance)}
          onChange={(value) => update("autoAdvance", value)}
          aria-label="Glimpse: Auto-advance"
        />
      </CleanRow>
      <Divider />
      <CleanRow
        label="Ambient glow"
        description="Let artwork colors glow softly behind the Glimpse stage."
      >
        <Toggle
          checked={Boolean(prefs.ambientGlow)}
          onChange={(value) => update("ambientGlow", value)}
          aria-label="Glimpse: Ambient glow"
        />
      </CleanRow>
      <Divider />
      <CleanRow
        label="Remember my place"
        description="Restore your last tab and clip when you reopen Glimpse."
      >
        <Toggle
          checked={Boolean(prefs.rememberPosition)}
          onChange={(value) => update("rememberPosition", value)}
          aria-label="Glimpse: Remember my place"
        />
      </CleanRow>
      <Divider />
      <CleanRow
        label="Smart recommendations"
        description="Rank upcoming Discover clips from your Likes when sort is set to Manual. Everything stays on this computer."
      >
        <Toggle
          checked={Boolean(prefs.smartRecommendations)}
          onChange={(value) => update("smartRecommendations", value)}
          aria-label="Glimpse: Smart recommendations"
        />
      </CleanRow>
      <Divider />
      <CleanRow
        label="Use my Library"
        description="Boost titles on your Watchlist and soften titles you already watched. Requires Smart recommendations."
      >
        <Toggle
          checked={Boolean(prefs.useLibrary)}
          disabled={!prefs.smartRecommendations}
          onChange={(value) => update("useLibrary", value)}
          aria-label="Glimpse: Use my Library"
        />
      </CleanRow>
      <Divider />
      <CleanRow
        label="Prioritize scenes & clips"
        description="Show authentic movie and anime scenes ahead of official trailers."
      >
        <Toggle
          checked={Boolean(prefs.prioritizeScenes)}
          onChange={(value) => update("prioritizeScenes", value)}
          aria-label="Glimpse: Prioritize scenes and clips"
        />
      </CleanRow>
    </div>
  );
}
