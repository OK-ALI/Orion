import { OrionGuide, type OrionGuideContent } from '../../components/guide/OrionGuide';

export const GLIMPSE_GUIDE = {
  id: 'glimpse',
  title: 'Glimpse Guide',
  actionLabel: 'Got it',
  sections: [
    { id: 'welcome', title: 'Welcome to Glimpse', body: [
      { text: 'Explore short clips', emphasis: 'strong' },
      { text: ' from movies, series and anime. Use the title details button on a clip to open its page in Orion.' },
    ] },
    { id: 'discover', title: 'Discover', body: [
      { text: 'Discover', emphasis: 'strong' },
      { text: ' loads more clips as you browse. Streaming needs a connection. If a clip fails, try the offered retry or move to another clip.' },
    ] },
    { id: 'liked', title: 'Liked', body: [
      { text: 'Liked', emphasis: 'strong' },
      { text: ' shows clips you saved on this device. A saved clip still needs a connection to stream.' },
    ] },
    { id: 'navigating', title: 'Navigating Clips', body: [
      { text: 'Swipe up or down on the reel', emphasis: 'strong' },
      { text: ' to move to the next or previous clip. You can also tap Prev or Next.' },
    ] },
    { id: 'scrolling', title: 'Scrolling & Navigation', body: [
      { text: 'Scroll the filter row sideways', emphasis: 'strong' },
      { text: ' to see more choices. Swipe on the reel itself to move between clips. When the search keyboard is open, submit or close search to dismiss it.' },
    ] },
    { id: 'manage', title: 'Like & Manage', body: [
      { text: 'Tap Like clip', emphasis: 'strong' },
      { text: ' to save the current clip. Tap Unlike clip to remove it from Liked. The same actions are available in both tabs.' },
    ] },
    { id: 'search', title: 'Search', body: [
      { text: 'Open the Glimpse magnifier', emphasis: 'strong' },
      { text: ' and enter a title. In Liked, search only checks your saved clips. Clear the search to browse without the query.' },
    ] },
    { id: 'sorting', title: 'Sorting', body: [
      { text: 'Open Sort', emphasis: 'strong' },
      { text: ' to choose an order. Discover and Liked keep separate sort choices.' },
    ] },
    { id: 'filters', title: 'Filters', body: [
      { text: 'Open Filters', emphasis: 'strong' },
      { text: ' to narrow results by type, genre, region, year or rating. Some regions offer a country or language choice. Use Clear filters to start over.' },
    ] },
    { id: 'remember', title: 'Remember My Place', body: [
      { text: 'Remember my place', emphasis: 'strong' },
      { text: ' restores your last tab and clip when you reopen Glimpse. It remembers which clip you reached, rather than a time within the clip.' },
    ] },
    { id: 'playback', title: 'Playback Controls', body: [
      { text: 'Use Mute or Unmute', emphasis: 'strong' },
      { text: ' on the clip. Start muted sets the initial audio. Auto-advance can move to the next clip on completion. A failed clip may offer Retry or Open in YouTube.' },
    ] },
    { id: 'landscape', title: 'Landscape Experience', body: [
      { text: 'Scroll the left controls panel separately', emphasis: 'strong' },
      { text: ' from the reel. Use Prev and Next beside the reel to navigate. The Settings gear opens the Glimpse section in Orion Settings.' },
    ] },
  ],
} as const satisfies OrionGuideContent;

export function GlimpseGuide() {
  return <OrionGuide content={GLIMPSE_GUIDE} headerAligned />;
}
