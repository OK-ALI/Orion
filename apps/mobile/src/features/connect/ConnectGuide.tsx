import { OrionGuide, type OrionGuideContent } from '../../components/guide/OrionGuide';

export const CONNECT_GUIDE = {
  id: 'connect',
  title: 'Orion Connect Guide',
  actionLabel: 'Got it',
  sections: [
    {
      id: 'prepare',
      title: 'Get your devices ready',
      body: [
        { text: 'Orion Connect', emphasis: 'strong' },
        { text: ' must be open on Orion Desktop. Connect both devices to the ' },
        { text: 'same local network', emphasis: 'accent' },
        { text: ' before pairing.' },
      ],
    },
    {
      id: 'pair',
      title: 'Pair the devices',
      body: [
        { text: 'Pair Desktop', emphasis: 'accent' },
        { text: ' opens pairing. Enter the short-lived code shown on Desktop, or choose ' },
        { text: 'Scan QR Code', emphasis: 'accent' },
        { text: ' and point the camera at the QR shown on Desktop. If the keyboard does not appear, tap ' },
        { text: 'Enter code', emphasis: 'strong' },
        { text: '.' },
      ],
    },
    {
      id: 'remote',
      title: 'Use your phone as a remote',
      body: [
        { text: 'Once connected you can use the touchpad, directional pad, playback controls or keyboard. Use the ' },
        { text: 'connection indicator', emphasis: 'accent' },
        { text: ' to disconnect when finished.' },
      ],
    },
  ],
} as const satisfies OrionGuideContent;

export function ConnectGuide() {
  return <OrionGuide content={CONNECT_GUIDE} headerAligned />;
}
