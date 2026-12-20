// Rich contextual Guides matching real Orion Desktop screens and controls.
// Each section body can be plain text or an array of { text, emphasis } segments.
export const DESKTOP_GUIDES = Object.freeze({
  discover: {
    title: "Discover Guide",
    subtitle: "Explore streaming providers, story worlds, regions, and genres.",
    actionLabel: "Got it",
    sections: [
      {
        heading: "Switch media type",
        body: [
          { text: "Use the header switch to browse " },
          { text: "All", emphasis: "strong" },
          { text: ", " },
          { text: "Movies", emphasis: "accent" },
          { text: ", or " },
          { text: "TV Shows", emphasis: "accent" },
          { text: ". Changing the type refreshes hubs, genres, and results to match." },
        ],
      },
      {
        heading: "Editorial hubs & Provider region",
        body: [
          { text: "Under " },
          { text: "Choose your orbit", emphasis: "strong" },
          { text: ", open streaming providers like Netflix, Prime Video, Disney+, Max, or Apple TV+. Change " },
          { text: "Provider region", emphasis: "accent" },
          { text: " to check availability in your country. Availability comes from TMDB and can change." },
        ],
      },
      {
        heading: "Story worlds",
        body: [
          { text: "Select hubs such as Marvel, DC, Star Wars, or Pixar to browse " },
          { text: "curated paths", emphasis: "accent" },
          { text: " using the category tabs inside each world." },
        ],
      },
      {
        heading: "Regions & subfilters",
        body: [
          { text: "Filter between " },
          { text: "Global", emphasis: "strong" },
          { text: ", Hollywood, Bollywood, and Asian Content. Picking a region reveals language or country subfilters (for example Hindi, Tamil, K-Content, or J-Content)." },
        ],
      },
      {
        heading: "Browse by Genre & fine filters",
        body: [
          { text: "Pick any genre card to open the filtered grid. From there, narrow results by " },
          { text: "Year", emphasis: "accent" },
          { text: ", " },
          { text: "Rating", emphasis: "accent" },
          { text: ", or region, then use " },
          { text: "← Genres", emphasis: "strong" },
          { text: " to step back." },
        ],
      },
      {
        heading: "Open title details",
        body: [
          { text: "Click any card to open its full Movie or TV page for trailers, cast, streaming sources, downloads, and Library controls." },
        ],
      },
    ],
  },

  glimpse: {
    title: "Glimpse Guide",
    subtitle: "Discover movies, series, and anime through scenes and clips.",
    actionLabel: "Got it",
    sections: [
      {
        heading: "Welcome to Glimpse",
        body: [
          { text: "Browse short scenes, teasers, and clips from movies, series, and anime. Use " },
          { text: "Movie details", emphasis: "accent" },
          { text: " or " },
          { text: "Series details", emphasis: "accent" },
          { text: " to jump straight into the full title page in Orion." },
        ],
      },
      {
        heading: "Discover & Liked tabs",
        body: [
          { text: "Discover", emphasis: "strong" },
          { text: " loads fresh clips as you browse (streaming requires a connection). " },
          { text: "Liked", emphasis: "strong" },
          { text: " stores clips you saved on this device — saved clips still need a connection to stream." },
        ],
      },
      {
        heading: "Orion Feed & Scene Hubs",
        body: [
          { text: "Use the source selector to switch between the main " },
          { text: "Orion Feed (TMDB)", emphasis: "strong" },
          { text: " and " },
          { text: "All Scene Hubs (9)", emphasis: "accent" },
          { text: " — or pick a single official YouTube channel such as Movieclips, Shemaroo Comedy, YRF, Dharma, GKIDS, or Crunchyroll Collection." },
        ],
      },
      {
        heading: "Sorting & Smart Picks",
        body: [
          { text: "Discover and Liked keep separate sort orders. Smart ranking runs when Discover sort is set to " },
          { text: "Manual (smart picks)", emphasis: "strong" },
          { text: "; choosing " },
          { text: "Newest", emphasis: "accent" },
          { text: " or " },
          { text: "A–Z", emphasis: "accent" },
          { text: " keeps your exact order." },
        ],
      },
      {
        heading: "Filters & Search",
        body: [
          { text: "Open " },
          { text: "Filters", emphasis: "accent" },
          { text: " to narrow Discover by Type (All, Movies, TV Shows, Anime), Genre, Region, Language / Area, Year, or minimum Rating. Use " },
          { text: "Clear filters", emphasis: "strong" },
          { text: " to widen results again. Search stays separate for Discover and Liked." },
        ],
      },
      {
        heading: "Smart recommendations & privacy",
        body: [
          { text: "In " },
          { text: "Settings → Glimpse", emphasis: "accent" },
          { text: ", " },
          { text: "Smart recommendations", emphasis: "strong" },
          { text: " ranks upcoming clips from your Likes right on this device. Optionally enable " },
          { text: "Use my Library", emphasis: "strong" },
          { text: " to boost Watchlist titles and soften watched repeats, and toggle " },
          { text: "Prioritize scenes & clips", emphasis: "strong" },
          { text: " to keep scenes ahead of trailers." },
        ],
      },
      {
        heading: "Ambient glow & Remember my place",
        body: [
          { text: "Turn on " },
          { text: "Ambient glow", emphasis: "accent" },
          { text: " to reflect clip artwork softly behind the stage, and " },
          { text: "Remember my place", emphasis: "accent" },
          { text: " to reopen the last tab and clip when you return." },
        ],
      },
      {
        heading: "Playback, recovery & shortcuts",
        body: [
          { text: "Control audio with " },
          { text: "Mute / Unmute", emphasis: "accent" },
          { text: ", auto-move to the next reel with " },
          { text: "Auto-advance", emphasis: "strong" },
          { text: ", or use " },
          { text: "Retry", emphasis: "strong" },
          { text: ", " },
          { text: "Skip clip", emphasis: "strong" },
          { text: ", and " },
          { text: "Open on YouTube", emphasis: "accent" },
          { text: " when a clip cannot play inside Orion. Keys: " },
          { text: "↑/↓ or J/K", emphasis: "strong" },
          { text: " browse, " },
          { text: "L", emphasis: "strong" },
          { text: " Like, " },
          { text: "M", emphasis: "strong" },
          { text: " Mute, " },
          { text: "Enter", emphasis: "strong" },
          { text: " open details." },
        ],
      },
    ],
  },

  library: {
    title: "Library Guide",
    subtitle: "Manage Continue Watching, My List, Watch History, and sharing.",
    actionLabel: "Got it",
    sections: [
      {
        heading: "Library sections",
        body: [
          { text: "Use the tabs to switch between " },
          { text: "Overview", emphasis: "strong" },
          { text: ", " },
          { text: "Continue Watching", emphasis: "accent" },
          { text: ", " },
          { text: "My List", emphasis: "accent" },
          { text: ", and " },
          { text: "Watch History", emphasis: "accent" },
          { text: ". Counts reflect the titles saved on your profile." },
        ],
      },
      {
        heading: "Search & sort",
        body: [
          { text: "Filter titles quickly with " },
          { text: "Search your library", emphasis: "strong" },
          { text: ", and use the sort menu to order " },
          { text: "My List", emphasis: "accent" },
          { text: " the way you prefer. Your chosen sort stays saved." },
        ],
      },
      {
        heading: "Share / Import (.orion.json)",
        body: [
          { text: "Click " },
          { text: "Share / Import", emphasis: "accent" },
          { text: " to export one, selected, or all titles as a " },
          { text: ".orion.json", emphasis: "strong" },
          { text: " file compatible with Orion Mobile. Shared files include recommendations only — your watch history, resume times, and private activity stay off the file." },
        ],
      },
      {
        heading: "Import from friends or Mobile",
        body: [
          { text: "Choose any received " },
          { text: ".orion.json", emphasis: "strong" },
          { text: " file to preview what's new before adding titles to your Library. Existing titles stay untouched." },
        ],
      },
      {
        heading: "Manage progress & history",
        body: [
          { text: "Resume where you left off, mark titles watched or unwatched, remove individual entries, or clear " },
          { text: "Watch History", emphasis: "accent" },
          { text: " with confirmation." },
        ],
      },
    ],
  },

  downloads: {
    title: "Downloads Guide",
    subtitle: "Organize offline movies, series, anime, and subtitles.",
    actionLabel: "Got it",
    sections: [
      {
        heading: "Status tabs & grouping",
        body: [
          { text: "Switch between " },
          { text: "All", emphasis: "strong" },
          { text: ", " },
          { text: "Active", emphasis: "accent" },
          { text: ", " },
          { text: "Completed", emphasis: "accent" },
          { text: ", and " },
          { text: "Failed", emphasis: "accent" },
          { text: ". Completed episodes from the same series group cleanly into expandable cards." },
        ],
      },
      {
        heading: "Filter, sort & search",
        body: [
          { text: "Use the toolbar to filter by " },
          { text: "All media, Movies, Series, or Anime", emphasis: "strong" },
          { text: ", sort by newest, oldest, name, progress, or size, and search directly inside your downloads." },
        ],
      },
      {
        heading: "Bulk recovery controls",
        body: [
          { text: "When tasks are active or interrupted, use header actions such as " },
          { text: "Pause all", emphasis: "accent" },
          { text: ", " },
          { text: "Resume interrupted", emphasis: "accent" },
          { text: ", " },
          { text: "Retry failed", emphasis: "accent" },
          { text: ", or " },
          { text: "Clear failed", emphasis: "strong" },
          { text: ", or open " },
          { text: "Select", emphasis: "accent" },
          { text: " to check individual downloads or whole series and delete them together." },
        ],
      },
      {
        heading: "Watch offline & manage subtitles",
        body: [
          { text: "Completed downloads play locally without an internet connection. You can add or remove attached " },
          { text: "subtitles", emphasis: "accent" },
          { text: " without deleting your downloaded video file." },
        ],
      },
      {
        heading: "Download settings",
        body: [
          { text: "Click " },
          { text: "Download settings", emphasis: "accent" },
          { text: " in the header to jump straight to save location, quality, and downloader tools in Settings." },
        ],
      },
    ],
  },

  feedback: {
    title: "Feedback Guide",
    subtitle: "Report problems, suggest features, and track sent reports.",
    actionLabel: "Got it",
    sections: [
      {
        heading: "Start a report",
        body: [
          { text: "Choose " },
          { text: "Start a report", emphasis: "accent" },
          { text: " to draft a " },
          { text: "Problem", emphasis: "strong" },
          { text: ", " },
          { text: "Feature", emphasis: "strong" },
          { text: ", or " },
          { text: "General", emphasis: "strong" },
          { text: " message. Drafts stay saved on this device until you send or discard them." },
        ],
      },
      {
        heading: "Review before sending",
        body: [
          { text: "Nothing leaves your computer until you press " },
          { text: "Send", emphasis: "accent" },
          { text: ". Use the diagnostic preview to inspect every optional detail included with your report." },
        ],
      },
      {
        heading: "Feedback IDs & History",
        body: [
          { text: "Sent reports receive an " },
          { text: "Orion Feedback ID", emphasis: "accent" },
          { text: " you can copy. Your last 50 sent reports stay in " },
          { text: "Feedback History", emphasis: "strong" },
          { text: " locally, where you can choose " },
          { text: "Add more information", emphasis: "accent" },
          { text: " to send a follow-up linked to that ID." },
        ],
      },
    ],
  },

  settings: {
    title: "Settings Guide",
    subtitle: "Navigate every section of Orion Desktop on this computer.",
    actionLabel: "Got it",
    sections: [
      {
        heading: "Jump to section & search bar",
        body: [
          { text: "Use the sticky top bar to " },
          { text: "search Settings", emphasis: "accent" },
          { text: " with live highlights or open " },
          { text: "Jump to section", emphasis: "strong" },
          { text: " to leap directly to any group — including Updates & API, Performance, Playback, App Icon, Account, and Glimpse." },
        ],
      },
      {
        heading: "Updates & API / Performance",
        body: [
          { text: "Check for signed updates and version notes under " },
          { text: "Updates & API", emphasis: "strong" },
          { text: ", and pick Automatic, Efficiency, Balanced, or Quality under " },
          { text: "Performance", emphasis: "accent" },
          { text: "." },
        ],
      },
      {
        heading: "Content, Playback & System Integration",
        body: [
          { text: "Set country and age limits in " },
          { text: "Age Rating", emphasis: "strong" },
          { text: ", adjust watched thresholds and intro skip under " },
          { text: "Playback", emphasis: "strong" },
          { text: ", and tune media controls in System Integration." },
        ],
      },
      {
        heading: "Subtitles, Downloads & Notifications",
        body: [
          { text: "Customize default subtitle languages and appearance, pick your downloads folder and tools, and manage Desktop notification alerts." },
        ],
      },
      {
        heading: "Interface, Appearance & App Icon Studio",
        body: [
          { text: "Configure Home layout, start page, close behavior, and " },
          { text: "Appearance", emphasis: "strong" },
          { text: ". Under " },
          { text: "Interface → App Icon", emphasis: "accent" },
          { text: ", switch between Classic, Nebula, Minimal, Layer, Orbit, and Infinity for your window, taskbar, tray, and available shortcuts." },
        ],
      },
      {
        heading: "Music appearance",
        body: [
          { text: "Fine-tune Music Planet atmosphere, visualizer, lyrics, and artwork effects without affecting Cinema settings." },
        ],
      },
      {
        heading: "Library, Backup & Account",
        body: [
          { text: "Manage Watch History privacy, schedule local JSON backups under " },
          { text: "Backup", emphasis: "strong" },
          { text: ", and connect your " },
          { text: "Google account", emphasis: "accent" },
          { text: " to sync your Library across devices." },
        ],
      },
      {
        heading: "Glimpse",
        body: [
          { text: "Adjust " },
          { text: "Start muted", emphasis: "strong" },
          { text: ", " },
          { text: "Auto-advance", emphasis: "strong" },
          { text: ", " },
          { text: "Ambient glow", emphasis: "strong" },
          { text: ", " },
          { text: "Remember my place", emphasis: "strong" },
          { text: ", " },
          { text: "Smart recommendations", emphasis: "accent" },
          { text: ", " },
          { text: "Use my Library", emphasis: "accent" },
          { text: ", and " },
          { text: "Prioritize scenes & clips", emphasis: "accent" },
          { text: ". All Glimpse personalization stays on this computer." },
        ],
      },
      {
        heading: "Storage & Data",
        body: [
          { text: "Inspect cache and download sizes, clear temporary caches safely, or reset progress and app data with confirmation." },
        ],
      },
    ],
  },
});
