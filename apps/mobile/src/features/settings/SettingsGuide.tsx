import { OrionGuide, type OrionGuideContent, type OrionGuideTextRun } from '../../components/guide/OrionGuide';
import { isGlimpsePreviewEnabled } from '../glimpse/glimpsePreview';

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
        plain('Close this Guide and open '), accent('Jump to section'), plain(' to go directly to a Settings area. You can also scroll through Settings.'),
        plain('\n\nDrag a reorder handle to move its section, or focus the handle and use '), strong('Move up'), plain(' or '), strong('Move down'), plain('.'),
      ],
    },
    {
      id: 'account',
      title: 'Local Profile, Google and Orion Cloud',
      body: [
        plain('While signed out, Orion uses your independent '), strong('Local Profile'), plain('. In Settings → Account, choose '), accent('Continue with Google'), plain(' to use your Google account’s Library on this device.'),
        plain('\n\nIf you’re asked about your Local Library, check which Google account you chose. '), accent('Keep Libraries Separate'), plain(' leaves your local stories in Local Profile. '), accent('Copy Device Library'), plain(' also puts a copy in that account’s Library on this device. Switching back to an existing account opens its own Library.'),
        plain('\n\n'), accent('Connect Orion Cloud'), plain(' is a separate step that gives Orion access to its app data in Google Drive. Set up sync separately for '),
        strong('My List'), plain(' (saved titles), '), strong('Watched'), plain(' (completed movies and episodes), and '), strong('Viewing Activity'), plain(' (watch history and playback positions). Orion may ask you to review the copies during setup.'),
      ],
    },
    {
      id: 'sync-status',
      title: 'Read sync status',
      body: [
        plain('Connected means your account is available. Check each collection in Account separately, including after reconnecting.\n\n'),
        strong('Set up'), plain(' means the collection still needs Cloud sync setup. '),
        strong('Checking'), plain(' and '), strong('Syncing'), plain(' mean Orion is checking or updating the copies. '),
        strong('Synced'), plain(' confirms the result for that collection.'),
        plain('\n\n'), strong('Paused'), plain(' keeps changes on this device until you re-enable '), accent('Auto sync'), plain(' or use '), accent('Sync now'), plain(' when available. '),
        strong('Offline'), plain(' means Orion needs a connection to check or sync. For '), strong('Needs review'), plain(', follow the action on that collection.'),
        plain('\n\nLocal Profile shows '), strong('Saved on this device'), plain(' for My List and Watched, and '), strong('Available offline'), plain(' for Viewing Activity. These labels describe what you can access on this device.'),
      ],
    },
    {
      id: 'compare',
      title: 'Compare your Library copies',
      body: [
        plain('In Account, open '), accent('Compare Libraries'), plain(' when available. '),
        strong('Device only'), plain(' is your independent Local Profile. '), strong('Account'), plain(' is the signed-in account’s Library on this device. '),
        strong('Cloud'), plain(' is the Orion Cloud copy. A dash means Orion found no Library for that copy.'),
        plain('\n\nLocal Profile counts stored entries. Comparison counts comparable movies and exact episodes, plus active resume positions. Whole-series Watched summaries stay on this device. A stored position can be left out when the movie or episode is already marked watched.'),
        plain('\n\nUse '), accent('View comparison details'), plain(' to check exclusions and conflicts. Previously removed means a copy records a deletion. If another copy still has the title, review the difference before choosing. If the comparison expires, you can still read it. Before making changes, choose '), accent('Compare again'), plain('. If Orion offers '), accent('Finish previous library update'), plain(', follow that step before starting another change.'),
      ],
    },
    {
      id: 'library-choices',
      title: 'Review a merge or replacement',
      body: [
        accent('Merge Libraries'), plain(' combines eligible records into Account and Cloud. Conflicts can require separate review. If Orion offers '), accent('Merge and apply device removals'), plain(', review the verified removals before confirming. Those titles will also be removed from Account and Cloud.'),
        plain('\n\n'), accent('Use Cloud Library'), plain(' replaces the Account Library on this device with the Cloud copy. '),
        accent('Use Device Library'), plain(' replaces Account and Cloud with the independent Device Library.'),
        plain('\n\nSave a private backup of the Library you want to keep. Use '), accent('Review choice'), plain(' to check the destination and result before confirming. For backup and import guidance, open '), accent('Library → ?'), plain('.'),
        plain('\n\nKeep Orion open during an update. If it’s checking an earlier change, wait before trying again. If you see '), accent('Review playback marker'), plain(', read the warning before continuing. Archiving the marker lets Orion check your Library again. It can’t restore the interrupted playback details. Don’t clear app data.'),
      ],
    },
    {
      id: 'disconnect',
      title: 'Disconnect and keep selected collections',
      body: [
        accent('Disconnect Google'), plain(' stops Cloud sync on this device and switches to your independent Local Profile. Select the collections to keep there and choose '), accent('Save & Sign Out'), plain(' when offered. The button may name one collection or say Sign Out if all three are already saved. Your Account and Cloud copies stay with your account.'),
        plain('\n\n'), accent('Disconnect Orion Cloud'), plain(' stops Cloud sync and keeps Google and the Account Library active on this device. Choose '), accent('Save & Disconnect'), plain(' to copy selected collections to Local Profile. The Cloud copy stays with your account.'),
        plain('\n\nIf a local copy differs, compare the counts. '), strong('Replace & Sign Out'), plain(' and '), strong('Replace & Disconnect'), plain(' overwrite the selected local collections. Cancel to back up first. Continuing without saving leaves the account changes out of Local Profile.'),
        plain('\n\nIf Orion is waiting for an account check during sign-out, let it finish. Follow the retry message if the check fails or takes too long. If Orion reports that the account or Library changed, review the current selections before confirming again.'),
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
      id: 'app-icon',
      title: 'App Icon',
      body: [
        plain('In Settings → '), accent('App Icon'), plain(', choose from six identities: '),
        strong('Classic'), plain(', '), strong('Nebula'), plain(', '), strong('Minimal'), plain(', '),
        strong('Layer'), plain(', '), strong('Orbit'), plain(' and '), strong('Infinity'),
        plain('. Your selection updates the launcher icon, in-app startup branding and the status-bar notification icon mask.'),
        plain('\n\nAndroid fixes the app’s base icon for OS-owned surfaces such as Settings → Apps and Samsung One UI’s left notification-panel badge, so those surfaces display '),
        strong('Orion Classic'), plain('.'),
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
        plain('\n\nTurn on '), accent('Touch feedback'), plain(' for subtle Android tap, switch and section-crossing feedback. Startup and video players stay silent.'),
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
        plain('\n\nWhen an eligible update is available, choose '), accent('Download & install'), plain('. Orion verifies the downloaded package before installation. If Android asks for permission, choose '), accent('Allow installs'), plain(' and follow the prompt. Follow progress in Updates and use '), accent('Retry update'), plain(' if it appears.'),
      ],
    },
    {
      id: 'downloads',
      title: 'Downloads and subtitles',
      body: [
        plain('Under Downloads → '), accent('Offline storage'), plain(', choose where completed downloads are kept. If Android removes access to the folder, choose the folder again.'),
        plain('\n\nUnder '), accent('Preferred quality'), plain(', choose '), strong('Best available'), plain(', '), strong('1080p'), plain(', '), strong('720p'), plain(' or '), strong('480p'), plain(' as your download quality preference.'),
        plain('\n\nUnder '), accent('Subtitles'), plain(', '), strong('Preferred subtitles'), plain(' looks for English subtitles when a subtitle service is set up. '), strong('No automatic subtitles'), plain(' leaves selection to you when your maximum allows it.'),
        plain('\n\n'), accent('Maximum subtitles per download'), plain(' controls initial selection. Choose '), strong('None'), plain(' to skip subtitle selection, or set a limit of '), strong('1'), plain(' or '), strong('2'), plain('. The default is 2. To add a subtitle to a completed download, use its subtitle manager in Downloads. If two are already attached, remove one before adding another.'),
        plain('\n\nYou can enter your own '), accent('SubDL'), plain(' and/or '), accent('Wyzie'), plain(' API keys and select '), accent('Save keys'), plain('. Saved keys are kept in protected device storage.'),
      ],
    },
    ...(isGlimpsePreviewEnabled() ? [{
      id: 'glimpse',
      title: 'Glimpse',
      body: [
        plain('These options control how short clips behave in Glimpse:'),
        plain('\n• '), accent('Start muted'), plain(' — opens Glimpse with muted audio; you can unmute during a session.'),
        plain('\n• '), accent('Auto-advance'), plain(' — moves to the next reel when the current clip ends.'),
        plain('\n• '), accent('Ambient glow'), plain(' — lets clip colors glow around the screen edges, uses artwork when clip colors are unavailable, and is off in Efficiency mode.'),
        plain('\n• '), accent('Remember my place'), plain(' — restores your last tab and clip when you reopen Glimpse.'),
        plain('\n• '), accent('Smart recommendations'), plain(' — ranks upcoming Discover clips from your Likes and session pacing on this device. Active when Discover sort is set to '), strong('Manual'), plain('.'),
        plain('\n• '), accent('Use my Library'), plain(' — optionally boosts titles in My List and shows fewer whole titles already marked watched (requires Smart recommendations).'),
        plain('\n• '), accent('Prioritize scenes & clips'), plain(' — places authentic movie scenes and clips ahead of official trailers; turn it off for a balanced mix.'),
      ],
    }] : []),
  ],
  actionLabel: 'Got it',
} as const satisfies OrionGuideContent;

export function SettingsGuide() {
  return <OrionGuide content={SETTINGS_GUIDE} headerAligned />;
}
