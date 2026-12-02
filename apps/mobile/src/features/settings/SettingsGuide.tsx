import { OrionGuide, type OrionGuideContent, type OrionGuideTextRun } from '../../components/guide/OrionGuide';

const plain = (text: string): OrionGuideTextRun => ({ text });
const strong = (text: string): OrionGuideTextRun => ({ text, emphasis: 'strong' });
const accent = (text: string): OrionGuideTextRun => ({ text, emphasis: 'accent' });

export const SETTINGS_GUIDE = {
  id: 'settings',
  title: 'Settings Guide',
  sections: [
    {
      id: 'navigate',
      title: 'Navigate and organize Settings',
      body: [
        plain('Use '), accent('Jump to section'), plain(' to move directly to an available Settings area. You can also scroll through the page normally.'),
        plain('\n\nTo arrange the Settings page, open '), accent('Jump to section'), plain('. Drag a section to change its order, or focus its reorder control and use the '), strong('Move up'), plain(' and '), strong('Move down'), plain(' accessibility actions on its reorder control.'),
      ],
    },
    {
      id: 'account',
      title: 'Account and Orion Cloud',
      body: [
        plain('Orion remains usable on this device with a '), strong('local profile'), plain('; signing in is optional. Choose '), accent('Continue with Google'), plain(' to connect your Google identity.'),
        plain('\n\n'), accent('Orion Cloud'), plain(' is a separate connection that uses Google Drive app-data access for supported Orion profile information. When it is connected, Account provides three separate sync areas:'),
        plain('\n• '), strong('My List'), plain(' — your saved titles.'),
        plain('\n• '), strong('Watched'), plain(' — watched movies and episodes.'),
        plain('\n• '), strong('Viewing Activity'), plain(' — viewing history and playback positions.'),
        plain('\n\nEach area has its own status, '), accent('Auto sync'), plain(' control and sync action. During first-time setup, Orion checks the device and Cloud copies and may ask you to confirm how to establish the sync.'),
        plain('\n\nIf the copies conflict or Orion cannot verify a safe choice, it asks you to review the situation or stops rather than silently choosing a copy. Disconnecting Google or Orion Cloud keeps your local Orion profile and library on this device.'),
      ],
    },
    {
      id: 'appearance',
      title: 'Appearance and themes',
      body: [
        plain('Choose the appearance that feels right for Orion. Available built-in themes include '), strong('Projector Silver'), plain(', '), strong('Arctic Blue'), plain(', '), strong('Midnight Premiere'), plain(', '), strong('AMOLED'), plain(', '), strong('Mocha'), plain(' and '), strong('Slate'), plain('. Orion also provides '), strong('Custom Light'), plain(' and '), strong('Custom Dark'), plain(' profiles.'),
        plain('\n\nWith '), accent('Follow system appearance'), plain(' enabled, Orion uses your selected Light theme when the device is in Light mode and your selected Dark theme when it is in Dark mode. Turn it off to use a fixed theme selection.'),
        plain('\n\nOpen '), accent('Appearance Studio'), plain(' to preview themes and customize your Custom palettes. You can adjust '), strong('Accent'), plain(', '), strong('Background'), plain(', '), strong('Surface'), plain(', '), strong('Text'), plain(' and '), strong('Border') , plain(' colors, including entering a HEX color. The Studio also provides palette reset options.'),
      ],
    },
    {
      id: 'performance',
      title: 'Performance',
      body: [
        plain('Choose how much browsing content Orion keeps ready. The available profiles are:'),
        plain('\n• '), accent('Automatic'), plain(' — Orion selects a stable profile for this device.'),
        plain('\n• '), accent('Efficiency'), plain(' — keeps fewer browsing cells ready to reduce memory and rendering pressure.'),
        plain('\n• '), accent('Balanced'), plain(' — Orion’s tested balance of browsing responsiveness and resource use.'),
        plain('\n• '), accent('Quality'), plain(' — keeps more browsing content ready on capable devices.'),
        plain('\n\nThese profiles adjust browsing work kept ready. They do not change catalog identity, catalog order, playback or image source.'),
      ],
    },
    {
      id: 'home',
      title: 'Home layout',
      body: [
        plain('Open '), accent('Home Layout'), plain(' to choose which Home sections appear and arrange their order. You can show or hide and reorder:'),
        plain('\n• Continue Watching'),
        plain('\n• Trending Movies'),
        plain('\n• Trending TV Shows'),
        plain('\n• New Releases'),
        plain('\n• Coming Soon'),
        plain('\n• K-Dramas Spotlight'),
        plain('\n• Top Rated Masterpieces'),
        plain('\n\nDrag a section to move it, or use its '), strong('Move up'), plain(' and '), strong('Move down'), plain(' accessibility actions. The featured banner always stays at the top of Home. Choose '), accent('Restore default layout'), plain(' to return to the original arrangement.'),
      ],
    },
    {
      id: 'accessibility',
      title: 'Accessibility and motion',
      body: [
        plain('Turn on '), accent('Reduced motion'), plain(' to reduce decorative transitions while keeping important state changes clear. Orion also considers your device’s system-level reduced-motion setting when deciding whether to use motion.'),
      ],
    },
    {
      id: 'notifications',
      title: 'Notifications',
      body: [
        plain('Turn on '), accent('Enable Orion notifications'), plain(' to request notification permission from Android. If permission is blocked, use '), accent('Open settings'), plain(' to manage it in Android settings.'),
        plain('\n\nYou can control alerts individually. Under '), strong('Entertainment'), plain(':'),
        plain('\n• New movies'), plain('\n• New series'), plain('\n• New episodes'), plain('\n• Anime releases'), plain('\n• Upcoming reminders'), plain('\n• My List releases'),
        plain('\n\nUnder '), strong('Orion'), plain(':'),
        plain('\n• Orion updates'), plain('\n• Sync alerts'), plain('\n• Back online'), plain('\n• Playback issues'), plain('\n• Downloads'),
        plain('\n\nUse '), accent('Quiet hours'), plain(' to pause alerts between the selected start and end times. Alerts muted during quiet hours will not appear later.'),
        plain('\n\nWhen notifications are enabled and Android permission is granted, use '), accent('Send alert'), plain(' to send a sample Orion notification to this device.'),
      ],
    },
    {
      id: 'updates',
      title: 'Updates',
      body: [
        plain('Choose an update channel:'),
        plain('\n• '), accent('Stable'), plain(' — recommended for everyday use.'),
        plain('\n• '), accent('Preview'), plain(' — lets you try newer Orion versions before they reach Stable.'),
        plain('\n\nThe Updates section shows your installed version, update status and last check time. Select '), accent('Check for updates'), plain(' to check the selected channel, or open '), accent('View Release Notes'), plain(' to read what changed.'),
        plain('\n\nOrion verifies an update before installation. When a verified update is ready, the '), accent('Download & install'), plain(' action appears. Android may ask you to allow Orion to install updates; if so, choose '), accent('Allow installs'), plain(' and follow the Android settings prompt. Download, verification and installation progress are shown in the Updates section.'),
      ],
    },
    {
      id: 'downloads',
      title: 'Downloads and subtitles',
      body: [
        plain('Under '), accent('Offline storage'), plain(', choose the folder where Orion Library should organize completed offline downloads. Orion needs ongoing access to the selected folder. If that access is lost, choose the folder again.'),
        plain('\n\nUnder '), accent('Preferred quality'), plain(', choose '), strong('Best available'), plain(', '), strong('1080p'), plain(', '), strong('720p'), plain(' or '), strong('480p'), plain(' as your download quality preference.'),
        plain('\n\nUnder '), accent('Subtitles'), plain(', choose '), strong('Preferred subtitles'), plain(' to automatically look for suitable English subtitles when a subtitle service is configured, or '), strong('No automatic subtitles'), plain(' to download without automatic subtitle selection.'),
        plain('\n\nYou can enter your own '), accent('SubDL'), plain(' and/or '), accent('Wyzie'), plain(' API keys and select '), accent('Save keys'), plain('. Saved keys are kept in protected device storage.'),
      ],
    },
    {
      id: 'glimpse',
      title: 'Glimpse',
      body: [
        plain('This Settings section appears only when Glimpse Preview is enabled in your build. Its options control how short clips behave:'),
        plain('\n• '), accent('Start muted'), plain(' — opens Glimpse with muted audio; you can unmute during a session.'),
        plain('\n• '), accent('Auto-advance'), plain(' — moves to the next reel when the current clip ends.'),
        plain('\n• '), accent('Ambient glow'), plain(' — lets clip colors glow around the screen edges, uses artwork when clip colors are unavailable, and is off in Efficiency mode.'),
        plain('\n• '), accent('Remember my place'), plain(' — restores your last tab and clip when you reopen Glimpse.'),
      ],
    },
  ],
  actionLabel: 'Got it',
} as const satisfies OrionGuideContent;

export function SettingsGuide() {
  return <OrionGuide content={SETTINGS_GUIDE} headerAligned />;
}
