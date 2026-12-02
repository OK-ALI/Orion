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
        { text: ' must be open on Orion Desktop. Connect both devices to the same local network before pairing.' },
      ],
    },
    {
      id: 'pair',
      title: 'Pair the devices',
      body: [
        { text: 'Pair Desktop', emphasis: 'strong' },
        { text: ' opens pairing. Enter the short-lived code shown on Desktop, or choose Scan QR Code and point the camera at the QR shown on Desktop. If the keyboard does not appear, tap Enter code.' },
      ],
    },
    {
      id: 'remote',
      title: 'Use your phone as a remote',
      body: [
        { text: 'Once connected', emphasis: 'strong' },
        { text: ' you can use the touchpad, directional pad, playback controls or keyboard. Use the connection indicator to disconnect when finished.' },
      ],
    },
  ],
} as const satisfies OrionGuideContent;

export function ConnectGuide() {
  return <OrionGuide content={CONNECT_GUIDE} headerAligned />;
}
