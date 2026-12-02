import { OrionGuide, type OrionGuideContent } from '../../components/guide/OrionGuide';

export const LIBRARY_GUIDE = {
  id: 'library',
  title: 'Library Guide',
  actionLabel: 'Got it',
  sections: [
    {
      id: 'my-list',
      title: 'My List',
      body: [
        { text: 'Add to My List', emphasis: 'strong' },
        { text: ' from a title’s details to save it for later. Use the movie and TV & Anime filters, watched filters or Sort to find something you saved.' },
      ],
    },
    {
      id: 'continue',
      title: 'Continue Watching',
      body: [
        { text: 'Continue', emphasis: 'strong' },
        { text: ' shows titles with progress. Choose Resume to pick up where you left off. The card also offers actions to mark a title as watched or remove it from Continue.' },
      ],
    },
    {
      id: 'history',
      title: 'Watch History',
      body: [
        { text: 'History', emphasis: 'strong' },
        { text: ' shows what you watched. Remove one entry from its row, or use Clear watch history to review and confirm removing the list.' },
      ],
    },
  ],
} as const satisfies OrionGuideContent;

export function LibraryGuide() {
  return <OrionGuide content={LIBRARY_GUIDE} headerAligned />;
}
