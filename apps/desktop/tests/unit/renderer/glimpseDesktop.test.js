import { describe, expect, it } from "vitest";
import {
  GLIMPSE_SCENE_CHANNELS,
  buildTasteProfile,
  classifyGlimpseClipKind,
  defaultGlimpsePrefs,
  inferCandidateTitlesFromClipName,
  parseYouTubeRssXml,
  rankGlimpseReels,
} from "../../../src/renderer/features/glimpse/glimpseDesktopIntelligence";
import {
  GLIMPSE_MOVIE_GENRES,
  GLIMPSE_TV_GENRES,
  createGlimpseWrapperUrl,
  glimpseFailureMessage,
} from "../../../src/renderer/features/glimpse/glimpseDesktopCatalog";
import { DESKTOP_GUIDES } from "../../../src/renderer/components/common/guideContent";
import { SECTION_NAV } from "../../../src/renderer/features/settings/settingsConstants";

describe("Desktop Glimpse Intelligence, Scene Hubs & Guides", () => {
  it("exposes all 9 verified official YouTube Scene Hub channels", () => {
    expect(GLIMPSE_SCENE_CHANNELS).toHaveLength(9);
    const ids = GLIMPSE_SCENE_CHANNELS.map((c) => c.id);
    expect(ids).toContain("movieclips");
    expect(ids).toContain("shemaroo-comedy");
    expect(ids).toContain("gkids");
    expect(ids).toContain("crunchyroll");
  });

  it("extracts Bollywood/Hollywood titles cleanly from YouTube RSS XML", () => {
    const sampleXml = `
      <feed>
        <entry>
          <yt:videoId>dQw4w9WgXcQ</yt:videoId>
          <title>Hera Pheri | Iconic Comedy Scene | Shemaroo Comedy #shorts</title>
          <published>2026-12-01T12:00:00Z</published>
        </entry>
        <entry>
          <yt:videoId>abcDEF12345</yt:videoId>
          <title>Welcome | Best Comedy Scene (2007) | Shemaroo Comedy</title>
          <published>2026-12-02T12:00:00Z</published>
        </entry>
      </feed>
    `;
    const entries = parseYouTubeRssXml(sampleXml, GLIMPSE_SCENE_CHANNELS.find((c) => c.id === "shemaroo-comedy"));
    expect(entries).toHaveLength(2);
    // Entry 0 has #shorts so inferred title is null, Entry 1 extracts "Welcome"
    expect(inferCandidateTitlesFromClipName("Welcome | Best Comedy Scene (2007) | Shemaroo Comedy")?.titles[0]).toBe("Welcome");
    expect(entries[1].title).toBe("Welcome");
    expect(entries[1].year).toBe("2007");
    expect(classifyGlimpseClipKind("trailer", "Official Trailer", "Studio")).toBe("trailer");
  });

  it("ranks scenes ahead of trailers and produces clear reason labels respecting opt-in Library", () => {
    const reels = [
      { id: "1", videoKey: "aaaaaaaaaaa", title: "Big Trailer", clipTitle: "Official Trailer", kind: "trailer", genreIds: [28], anime: false },
      { id: "2", videoKey: "bbbbbbbbbbb", title: "Action Scene", clipTitle: "Highway Chase Scene", kind: "scene", genreIds: [28], anime: false },
    ];
    const profile = buildTasteProfile([{ genreIds: [28], anime: false }], [], {}, false);
    const ranked = rankGlimpseReels(reels, {
      prefs: { smartRecommendations: true, useLibrary: false, prioritizeScenes: true },
      profile,
      deadClips: new Set(),
      sessionSeed: 7,
    });
    expect(ranked[0].videoKey).toBe("bbbbbbbbbbb");
    expect(ranked[0].reason).toBe("Because you like Action");
  });

  it("builds isolated orion-trailer wrapper URLs and avoids raw YouTube iframe embeds", () => {
    const url = createGlimpseWrapperUrl("dQw4w9WgXcQ", { muted: true, privacyEnhanced: true });
    expect(url).toContain("orion-trailer://player/embed?");
    expect(url).toContain("provider=youtube");
    expect(url).toContain("key=dQw4w9WgXcQ");
    expect(url).toContain("muted=1");
    expect(url).toContain("privacy=1");
    expect(createGlimpseWrapperUrl("bad")).toBe("");
    expect(glimpseFailureMessage(153)).toContain("verify");
    expect(glimpseFailureMessage(101)).toContain("other apps");
    expect(GLIMPSE_MOVIE_GENRES.length).toBeGreaterThan(10);
    expect(GLIMPSE_TV_GENRES.length).toBeGreaterThan(5);
  });

  it("includes full Glimpse v4.0 + v5.0 preferences and Settings Jump-to-section entry", () => {
    const prefs = defaultGlimpsePrefs();
    expect(prefs.startMuted).toBe(true);
    expect(prefs.autoAdvance).toBe(false);
    expect(prefs.ambientGlow).toBe(true);
    expect(prefs.rememberPosition).toBe(false);
    expect(prefs.smartRecommendations).toBe(true);
    expect(prefs.useLibrary).toBe(false);
    expect(prefs.prioritizeScenes).toBe(true);
    expect(prefs.sorts).toEqual({ discover: "manual", liked: "manual" });
    expect(SECTION_NAV.some((s) => s.id === "glimpse")).toBe(true);
  });

  it("provides rich Phase 3-grade Contextual Guides for all 6 Desktop screens", () => {
    expect(Object.keys(DESKTOP_GUIDES).sort()).toEqual([
      "discover", "downloads", "feedback", "glimpse", "library", "settings",
    ]);
    for (const guide of Object.values(DESKTOP_GUIDES)) {
      expect(guide.sections.length).toBeGreaterThanOrEqual(3);
      expect(guide.actionLabel).toBe("Got it");
    }
    expect(DESKTOP_GUIDES.glimpse.sections.length).toBeGreaterThanOrEqual(8);
    expect(DESKTOP_GUIDES.settings.sections.length).toBeGreaterThanOrEqual(8);
    const settingsText = JSON.stringify(DESKTOP_GUIDES.settings);
    expect(settingsText).toContain("Jump to section");
    expect(settingsText).toContain("Glimpse");
  });
});
