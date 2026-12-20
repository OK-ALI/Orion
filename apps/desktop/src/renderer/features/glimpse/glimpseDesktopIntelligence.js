export const GLIMPSE_LIKES_KEY = "orion.desktop.glimpse.likes.v1";
export const GLIMPSE_PREFS_KEY = "orion.desktop.glimpse.prefs.v1";
export const GLIMPSE_DEAD_CLIPS_KEY = "orion.desktop.glimpse.deadClips.v1";
const MAX_DEAD_CLIPS = 128;

export const GLIMPSE_SCENE_CHANNELS = Object.freeze([
  { id: "movieclips", name: "Movieclips", channelId: "UC3gNmTGu-TTbFPpfSs5kNkg", region: "hollywood", language: "en", anime: false, defaultKind: "scene" },
  { id: "boxoffice-scenes", name: "Boxoffice Movie Scenes", channelId: "UCfk4Df9QxO267wlFbStSyAw", region: "hollywood", language: "en", anime: false, defaultKind: "scene" },
  { id: "flashback-fm", name: "Flashback FM", channelId: "UC-GAhNmY6bkuuRPUSaRI_oQ", region: "hollywood", language: "en", anime: false, defaultKind: "scene" },
  { id: "shemaroo-comedy", name: "Shemaroo Comedy", channelId: "UC0PKLLmL8pIJLjOI1gBH_pA", region: "bollywood", language: "hi", anime: false, defaultKind: "scene" },
  { id: "yrf", name: "YRF", channelId: "UCbTLwN10NoCU4WDzLf1JMOA", region: "bollywood", language: "hi", anime: false, defaultKind: "clip" },
  { id: "dharma", name: "Dharma Productions", channelId: "UCKQKIY2YlI4L5QVg7hhfjrQ", region: "bollywood", language: "hi", anime: false, defaultKind: "clip" },
  { id: "red-chillies", name: "Red Chillies Entertainment", channelId: "UCjJKg01HAP01xCLVhDmnLhw", region: "bollywood", language: "hi", anime: false, defaultKind: "clip" },
  { id: "gkids", name: "GKIDS Films", channelId: "UCb9ME2w6Y_4jChUVlWdltVg", region: "asian", language: "en", anime: true, defaultKind: "clip" },
  { id: "crunchyroll", name: "Crunchyroll Collection", channelId: "UC6pGDc4bFGD1_36IKv3FnYg", region: "asian", language: "ja", anime: true, defaultKind: "clip" },
]);

const SKIP_RSS_TITLE = /\b(#shorts?|jukebox|full audio|lyrical|lyric video|video song|full song|making of|behind the scenes|interview|podcast|soundtrack|ost|live stream|premiere)\b/i;
const GENERIC_SEGMENT = /\b(non[- ]?stop|back to back|best of|top \d+|superhit|hilarious|funny scenes?|comedy scenes?|best scenes?|iconic scenes?|movieclips|shemaroo|boxoffice|flashback fm|joblo|gkids|crunchyroll|dharma|red chillies|yrf|official|compilation)\b/i;
const SCENE_KEYWORDS = /\b(scene|fight|chase|escape|ending|opening|comedy|funny|moment|showdown|battle|duel|monologue|dialogue|best part|iconic)\b/i;
const TRAILER_KEYWORDS = /\b(official trailer|main trailer|final trailer|red band trailer|full trailer|theatrical trailer|tv spot|trailer)\b/i;
const TEASER_KEYWORDS = /\b(teaser trailer|official teaser|teaser|first look|promo)\b/i;

const GENRE_LABELS = Object.freeze({
  12: "Adventure", 14: "Fantasy", 16: "Animation", 18: "Drama", 27: "Horror",
  28: "Action", 35: "Comedy", 36: "History", 37: "Western", 53: "Thriller",
  80: "Crime", 99: "Documentary", 878: "Sci-Fi", 9648: "Mystery",
  10749: "Romance", 10751: "Family", 10752: "War", 10759: "Action",
  10762: "Kids", 10765: "Sci-Fi", 10768: "War",
});

function decodeXml(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

function extractTag(block, tag) {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(block);
  return match ? decodeXml(match[1].trim()) : null;
}

function cleanSegment(segment) {
  const cleaned = String(segment || "")
    .replace(/#[A-Za-z0-9_]+/g, "")
    .replace(/\((19|20)\d{2}\)/g, "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\s+(part|ep\.?|episode|season|cour|vol\.?)\s*\d+.*$/i, "")
    .replace(/\b(official|hd|4k|uhd|full movie|movie clip|clip|scene|comedy|promo|teaser|trailer|highlights?|compilation)\b\s*$/i, "")
    .replace(/\b(from|feat\.?|ft\.?)\b.*$/i, "")
    .replace(/["""'']/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || cleaned.length < 2 || cleaned.length > 64) return null;
  if ((cleaned.match(/,/g) || []).length >= 2) return null;
  if (/^\d+$/.test(cleaned)) return null;
  return cleaned;
}

export function inferCandidateTitlesFromClipName(rawTitle) {
  const normalized = String(rawTitle || "").replace(/\s+/g, " ").trim();
  if (!normalized || normalized.length < 3 || SKIP_RSS_TITLE.test(normalized)) return null;
  const yearMatch = /\((19|20)\d{2}\)/.exec(normalized);
  const year = yearMatch ? yearMatch[0].slice(1, 5) : null;
  const segments = normalized.split(/\s*[|–—•]\s*|\s+-\s+|\s*:\s*/);
  const scored = [];
  const seen = new Set();
  segments.forEach((rawSeg, index) => {
    const title = cleanSegment(rawSeg);
    if (!title) return;
    const key = title.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    if (GENERIC_SEGMENT.test(title)) return;
    const words = title.split(/\s+/).length;
    let score = words <= 4 ? 4 : words <= 6 ? 2 : -3;
    if (index === 0) score += 2;
    if (index === 1) score += 1.5;
    if (title.includes(",")) score -= 3;
    scored.push({ title, score });
  });
  if (!scored.length) return null;
  scored.sort((a, b) => b.score - a.score);
  return { titles: scored.slice(0, 3).map((item) => item.title), year };
}

export function parseYouTubeRssXml(xml, channel) {
  if (typeof xml !== "string" || !xml.includes("<entry")) return [];
  const entries = [];
  const blocks = xml.match(/<entry>[\s\S]*?<\/entry>/gi) || [];
  for (const block of blocks) {
    const videoKey = extractTag(block, "yt:videoId");
    const rawTitle = extractTag(block, "title");
    if (!videoKey || !/^[A-Za-z0-9_-]{11}$/.test(videoKey) || !rawTitle) continue;
    const inferred = inferCandidateTitlesFromClipName(rawTitle);
    entries.push({
      id: `rss:${channel.id}:${videoKey}`,
      videoKey,
      title: inferred?.titles?.[0] || rawTitle,
      clipTitle: rawTitle,
      year: inferred?.year || null,
      channelId: channel.id,
      channelName: channel.name,
      region: channel.region,
      language: channel.language,
      anime: Boolean(channel.anime),
      kind: classifyGlimpseClipKind(channel.defaultKind, rawTitle, channel.name),
      genreIds: channel.anime ? [16] : [],
      mediaType: channel.anime ? "tv" : "movie",
      publishedAt: extractTag(block, "published"),
      thumbnail: `https://i.ytimg.com/vi/${videoKey}/hqdefault.jpg`,
    });
  }
  return entries;
}

export function classifyGlimpseClipKind(videoType, clipTitle, channel) {
  const type = String(videoType || "").trim().toLowerCase();
  const title = String(clipTitle || "");
  const ch = String(channel || "").toLowerCase();
  if (TEASER_KEYWORDS.test(title) && !SCENE_KEYWORDS.test(title)) return "teaser";
  if (TRAILER_KEYWORDS.test(title) && !SCENE_KEYWORDS.test(title)) return "trailer";
  if (type === "scene" || SCENE_KEYWORDS.test(title)) return "scene";
  if (type === "trailer") return "trailer";
  if (GLIMPSE_SCENE_CHANNELS.some((entry) => ch.includes(entry.name.toLowerCase()))) return "scene";
  return "clip";
}

export const GLIMPSE_PREFS_EVENT = "orion:glimpse-prefs-changed";

export function defaultGlimpsePrefs() {
  return {
    startMuted: true,
    autoAdvance: false,
    ambientGlow: true,
    rememberPosition: false,
    smartRecommendations: true,
    useLibrary: false,
    prioritizeScenes: true,
    sorts: { discover: "manual", liked: "manual" },
    position: null,
  };
}

export function readGlimpsePrefs() {
  try {
    const parsed = JSON.parse(localStorage.getItem(GLIMPSE_PREFS_KEY) || "null");
    const base = defaultGlimpsePrefs();
    if (!parsed || typeof parsed !== "object") return base;
    return {
      ...base,
      ...parsed,
      sorts: {
        discover: parsed.sorts?.discover || "manual",
        liked: parsed.sorts?.liked || "manual",
      },
      position: parsed.rememberPosition && parsed.position?.reel?.videoKey
        ? { tab: parsed.position.tab === "liked" ? "liked" : "discover", reel: parsed.position.reel }
        : null,
    };
  } catch {
    return defaultGlimpsePrefs();
  }
}

export function saveGlimpsePrefs(prefs) {
  try {
    localStorage.setItem(GLIMPSE_PREFS_KEY, JSON.stringify(prefs));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(GLIMPSE_PREFS_EVENT, { detail: prefs }));
    }
  } catch {}
}

export function readGlimpseLikes() {
  try {
    const parsed = JSON.parse(localStorage.getItem(GLIMPSE_LIKES_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveGlimpseLikes(likes) {
  try { localStorage.setItem(GLIMPSE_LIKES_KEY, JSON.stringify(likes.slice(0, 200))); } catch {}
}

export function readDeadClips() {
  try {
    const parsed = JSON.parse(localStorage.getItem(GLIMPSE_DEAD_CLIPS_KEY) || "[]");
    return new Set(Array.isArray(parsed) ? parsed.slice(-MAX_DEAD_CLIPS) : []);
  } catch {
    return new Set();
  }
}

export function markDeadClip(videoKey) {
  if (!videoKey) return new Set();
  const next = readDeadClips();
  next.delete(videoKey);
  next.add(videoKey);
  const trimmed = [...next].slice(-MAX_DEAD_CLIPS);
  try { localStorage.setItem(GLIMPSE_DEAD_CLIPS_KEY, JSON.stringify(trimmed)); } catch {}
  return new Set(trimmed);
}

export function buildTasteProfile(likes = [], saved = [], watched = {}, useLibrary = false) {
  const genreWeights = {};
  let animeWeight = 0;
  const savedKeys = new Set();
  const watchedKeys = new Set();

  for (const like of likes) {
    if (like?.anime) animeWeight += 2;
    for (const gid of like?.genreIds || []) {
      genreWeights[gid] = (genreWeights[gid] || 0) + 2;
    }
  }
  if (useLibrary) {
    for (const item of saved || []) {
      const type = item?.media_type === "tv" ? "tv" : "movie";
      savedKeys.add(`${type}_${item?.id}`);
      for (const gid of item?.genre_ids || []) {
        genreWeights[gid] = (genreWeights[gid] || 0) + 1;
      }
    }
    for (const [k, val] of Object.entries(watched || {})) {
      if (val) watchedKeys.add(k);
    }
  }
  return { genreWeights, animeWeight, savedKeys, watchedKeys };
}

export function rankGlimpseReels(reels, { prefs, profile, deadClips, sessionSeed = 1 }) {
  const candidates = reels.filter((reel) => !deadClips?.has(reel.videoKey));
  const hash = (key) => {
    let h = sessionSeed >>> 0;
    for (let i = 0; i < key.length; i += 1) {
      h = Math.imul(h ^ key.charCodeAt(i), 16777619) >>> 0;
    }
    return (h % 1000) / 1000;
  };
  const scored = candidates.map((reel) => {
    let score = hash(reel.videoKey);
    let reason = "";
    if (prefs?.prioritizeScenes && (reel.kind === "scene" || reel.kind === "clip")) score += 3;
    if (prefs?.smartRecommendations && profile) {
      const tmdbKey = reel.tmdbId ? `${reel.mediaType}_${reel.tmdbId}` : "";
      if (prefs.useLibrary && tmdbKey && profile.savedKeys.has(tmdbKey)) {
        score += 4;
        reason = "On your Watchlist";
      } else if (prefs.useLibrary && tmdbKey && profile.watchedKeys.has(tmdbKey)) {
        score -= 3;
      }
      if (reel.anime && profile.animeWeight > 0) {
        score += 2.5;
        if (!reason) reason = "Because you like Anime";
      }
      const matched = (reel.genreIds || []).filter((g) => (profile.genreWeights[g] || 0) > 0);
      if (matched.length === 1 && !reason) {
        const label = GENRE_LABELS[matched[0]];
        if (label) reason = `Because you like ${label}`;
      } else if (matched.length > 1 && !reason) {
        reason = "Similar to your Likes";
      }
      score += matched.length * 1.2;
    }
    return { ...reel, score, reason };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored;
}
