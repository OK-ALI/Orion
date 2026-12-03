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
        { text: 'Report a Problem', emphasis: 'accent' },
        { text: ' describes something that did not work. ' },
        { text: 'Suggest a Feature', emphasis: 'accent' },
        { text: ' explains an improvement. Choose ' },
        { text: 'General Feedback', emphasis: 'accent' },
        { text: ' to share other thoughts.' },
      ],
    },
    {
      id: 'private',
      title: 'Review what you send',
      body: [
        { text: 'View included information', emphasis: 'accent' },
        { text: ' lets you review diagnostics for a Problem report when enabled. Screenshots and a reply email are optional. Orion sends the report when you choose ' },
        { text: 'Send', emphasis: 'accent' },
        { text: '.' },
      ],
    },
    {
      id: 'follow-up',
      title: 'Find a report or add context',
      body: [
        { text: 'View Feedback History', emphasis: 'accent' },
        { text: ' shows sent reports on this device. Open one to copy its Feedback ID or select ' },
        { text: 'Add more information', emphasis: 'accent' },
        { text: '. Use ' },
        { text: 'Continue draft', emphasis: 'strong' },
        { text: ' if you have an unfinished report.' },
      ],
    },
  ],
} as const satisfies OrionGuideContent;

export function FeedbackGuide() {
  return <OrionGuide content={FEEDBACK_GUIDE} headerAligned />;
}
