import { OrionGuide, type OrionGuideContent } from '../../components/guide/OrionGuide';

export const DISCOVER_GUIDE = {
  id: 'discover',
  title: 'Discover Guide',
  sections: [
    {
      id: 'find',
      title: 'Find something to watch',
      body: [
        { text: 'Search for movies, TV shows, or people using the ' },
        { text: 'search bar', emphasis: 'accent' },
        { text: '.' },
      ],
    },
    {
      id: 'refine',
      title: 'Refine your search',
      body: [
        { text: 'Use the available ' },
        { text: 'filters', emphasis: 'accent' },
        { text: ' to narrow your results and find relevant titles.' },
      ],
    },
    {
      id: 'details',
      title: 'Explore the details',
      body: [
        { text: 'Select a title', emphasis: 'accent' },
        { text: ' to view its information and available viewing options.' },
      ],
    },
  ],
  actionLabel: 'Got it',
} as const satisfies OrionGuideContent;

export function DiscoverGuide() {
  return <OrionGuide content={DISCOVER_GUIDE} />;
}
