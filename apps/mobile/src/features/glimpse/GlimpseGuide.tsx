import { OrionGuide, type OrionGuideContent } from '../../components/guide/OrionGuide';

export const GLIMPSE_GUIDE = {
  id: 'glimpse',
  title: 'Glimpse Guide',
  actionLabel: 'Got it',
  sections: [
    { id: 'welcome', title: 'Welcome to Glimpse', body: [
      { text: 'Explore short clips from movies, series and anime. Use the title ' },
      { text: 'details', emphasis: 'accent' },
      { text: ' button on a clip to open its page in Orion.' },
    ] },
    { id: 'discover', title: 'Discover', body: [
      { text: 'Discover', emphasis: 'strong' },
      { text: ' loads more clips as you browse. Streaming needs a connection. If a clip fails, try the offered ' },
      { text: 'retry', emphasis: 'accent' },
      { text: ' or move to another clip.' },
    ] },
    { id: 'liked', title: 'Liked', body: [
      { text: 'Liked', emphasis: 'strong' },
      { text: ' shows clips you saved on this device. A saved clip ' },
      { text: 'still needs a connection', emphasis: 'strong' },
      { text: ' to stream.' },
    ] },
    { id: 'navigating', title: 'Navigating Clips', body: [
      { text: 'Swipe up or down on the reel', emphasis: 'strong' },
      { text: ' to move to the next or previous clip. You can also tap ' },
      { text: 'Prev', emphasis: 'accent' },
      { text: ' or ' },
      { text: 'Next', emphasis: 'accent' },
      { text: '.' },
    ] },
    { id: 'scrolling', title: 'Scrolling & Navigation', body: [
      { text: 'Scroll the ' },
      { text: 'filter row', emphasis: 'accent' },
      { text: ' sideways to see more choices. Swipe on the reel itself to move between clips. When the search keyboard is open, ' },
      { text: 'submit or close search', emphasis: 'strong' },
      { text: ' to dismiss it.' },
    ] },
    { id: 'manage', title: 'Like & Manage', body: [
      { text: 'Tap ' },
      { text: 'Like clip', emphasis: 'accent' },
      { text: ' to save the current clip. Tap ' },
      { text: 'Unlike clip', emphasis: 'accent' },
      { text: ' to remove it from Liked. The same actions are available in both tabs.' },
    ] },
    { id: 'search', title: 'Search', body: [
      { text: 'Open the Glimpse ' },
      { text: 'magnifier', emphasis: 'accent' },
      { text: ' and enter a title. In Liked, search only checks your saved clips. Clear the search to browse without the query.' },
    ] },
    { id: 'sorting', title: 'Sorting', body: [
      { text: 'Open ' },
      { text: 'Sort', emphasis: 'accent' },
      { text: ' to choose an order. Discover and Liked keep separate sort choices. Smart picks run when Discover sort is set to ' },
      { text: 'Manual', emphasis: 'strong' },
      { text: '; choices like A–Z or Newest keep your exact order instead.' },
    ] },
    { id: 'filters', title: 'Filters', body: [
      { text: 'Open ' },
      { text: 'Filters', emphasis: 'accent' },
      { text: ' to narrow results by type, genre, region, year or rating. Some regions offer a country or language choice. Use ' },
      { text: 'Clear filters', emphasis: 'accent' },
      { text: ' to start over.' },
    ] },
    { id: 'scene-hubs', title: 'Scene Hubs', body: [
      { text: 'Open ' },
      { text: 'Scene Hubs', emphasis: 'accent' },
      { text: ' to focus on recent clips from a featured YouTube movie or anime source, such as Movieclips, Shemaroo Comedy, YRF, GKIDS or Crunchyroll. Pick ' },
      { text: 'All hubs', emphasis: 'strong' },
      { text: ' to return to the full mixed feed.' },
    ] },
    { id: 'smart-picks', title: 'Smart Recommendations', body: [
      { text: 'Keep ' },
      { text: 'Smart recommendations', emphasis: 'accent' },
      { text: ' on in Glimpse Settings to rank upcoming Discover clips using your Likes and session pacing, all on this device. Optionally turn on ' },
      { text: 'Use my Library', emphasis: 'strong' },
      { text: ' to boost My List titles and show fewer watched titles, or adjust ' },
      { text: 'Prioritize scenes & clips', emphasis: 'strong' },
      { text: ' to balance scenes against trailers.' },
    ] },
    { id: 'remember', title: 'Remember My Place', body: [
      { text: 'Remember my place', emphasis: 'accent' },
      { text: ' restores your last tab and clip when you reopen Glimpse. It remembers which clip you reached, ' },
      { text: 'rather than a time within the clip', emphasis: 'strong' },
      { text: '.' },
    ] },
    { id: 'playback', title: 'Playback Controls', body: [
      { text: 'Use ' },
      { text: 'Mute', emphasis: 'accent' },
      { text: ' or ' },
      { text: 'Unmute', emphasis: 'accent' },
      { text: ' on the clip. ' },
      { text: 'Start muted', emphasis: 'strong' },
      { text: ' sets the initial audio. ' },
      { text: 'Auto-advance', emphasis: 'strong' },
      { text: ' can move to the next clip on completion. A failed clip may offer Retry or Open in YouTube.' },
    ] },
    { id: 'landscape', title: 'Landscape Experience', body: [
      { text: 'Scroll the ' },
      { text: 'left controls panel separately', emphasis: 'strong' },
      { text: ' from the reel. Use Prev and Next beside the reel to navigate. The ' },
      { text: 'Settings gear', emphasis: 'accent' },
      { text: ' opens the Glimpse section in Orion Settings.' },
    ] },
  ],
} as const satisfies OrionGuideContent;

export function GlimpseGuide() {
  return <OrionGuide content={GLIMPSE_GUIDE} headerAligned />;
}
