import { OrionGuide, type OrionGuideContent } from '../../components/guide/OrionGuide';

export const FEEDBACK_GUIDE = {
  id: 'feedback',
  title: 'Feedback Guide',
  actionLabel: 'Got it',
  sections: [
    {
      id: 'type',
      title: 'Choose the feedback type',
      body: [
        { text: 'Report a Problem', emphasis: 'strong' },
        { text: ' describes something that did not work. Suggest a Feature explains an improvement. Choose General Feedback to share other thoughts.' },
      ],
    },
    {
      id: 'private',
      title: 'Review what you send',
      body: [
        { text: 'View included information', emphasis: 'strong' },
        { text: ' lets you review diagnostics for a Problem report when enabled. Screenshots and a reply email are optional. Orion sends the report when you choose Send.' },
      ],
    },
    {
      id: 'follow-up',
      title: 'Find a report or add context',
      body: [
        { text: 'View Feedback History', emphasis: 'strong' },
        { text: ' shows sent reports on this device. Open one to copy its Feedback ID or select Add more information. Use Continue draft if you have an unfinished report.' },
      ],
    },
  ],
} as const satisfies OrionGuideContent;

export function FeedbackGuide() {
  return <OrionGuide content={FEEDBACK_GUIDE} headerAligned />;
}
