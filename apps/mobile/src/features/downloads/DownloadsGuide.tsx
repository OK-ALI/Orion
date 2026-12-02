import { OrionGuide, type OrionGuideContent } from '../../components/guide/OrionGuide';

export const DOWNLOADS_GUIDE = {
  id: 'downloads',
  title: 'Downloads Guide',
  actionLabel: 'Got it',
  sections: [
    {
      id: 'status',
      title: 'Find a download',
      body: [
        { text: 'Active', emphasis: 'strong' },
        { text: ' shows work in progress. Completed shows titles ready for offline viewing. Needs attention helps you find files Orion cannot currently access.' },
      ],
    },
    {
      id: 'offline',
      title: 'Watch offline',
      body: [
        { text: 'Play in Orion', emphasis: 'strong' },
        { text: ' plays a completed download in Orion. When available, use Play Locally if you want to open the file with another compatible player.' },
      ],
    },
    {
      id: 'manage',
      title: 'Manage downloads',
      body: [
        { text: 'Manage', emphasis: 'strong' },
        { text: ' lets you select completed downloads for management. Use the Downloads settings gear to review the storage location, default quality and subtitle preferences.' },
      ],
    },
  ],
} as const satisfies OrionGuideContent;

export function DownloadsGuide() {
  return <OrionGuide content={DOWNLOADS_GUIDE} headerAligned />;
}
