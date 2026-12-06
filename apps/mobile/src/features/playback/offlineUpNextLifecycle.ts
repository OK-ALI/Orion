import { AppState } from 'react-native';

export const OFFLINE_UP_NEXT_INTERRUPTED = 'Up Next was cancelled. Open the episode from Downloads to play it.';

export function watchOfflinePlaybackInterruption(onInterrupt: () => void) {
  const appState = AppState.addEventListener('change', (state) => {
    if (state !== 'active') onInterrupt();
  });
  const windowBlur = AppState.addEventListener('blur', onInterrupt);
  return () => {
    appState.remove();
    windowBlur.remove();
  };
}

interface PlayerRoute {
  key: string;
  params?: Readonly<object>;
}

interface PendingLaunch {
  token: string;
  assetId: string;
  playbackIdentity: string;
  checkDestination: () => boolean;
  release: () => void;
}

let nextToken = 0;
let nextPlaybackSession = 0;

export function createOfflinePlaybackSessionId(): string {
  return 'offline-player-' + Date.now().toString(36) + '-' + (++nextPlaybackSession).toString(36);
}
let pendingLaunch: PendingLaunch | undefined;
const ROUTE_HANDOFF_TIMEOUT_MS = 5_000;

export function prepareOfflineUpNextLaunch({
  originSessionId,
  assetId,
  playbackIdentity,
  getCurrentRoute,
  subscribeToNavigation,
}: {
  originSessionId: string;
  assetId: string;
  playbackIdentity: string;
  getCurrentRoute: () => PlayerRoute | undefined;
  subscribeToNavigation: (listener: () => void) => () => void;
}) {
  const originKey = getCurrentRoute()?.key;
  if (!originKey || AppState.currentState !== 'active') return null;
  pendingLaunch?.release();
  const token = originSessionId + '-next-' + (++nextToken).toString(36);
  const deadline = Date.now() + ROUTE_HANDOFF_TIMEOUT_MS;
  let destinationKey: string | undefined;

  const isDestination = (route: PlayerRoute | undefined) => {
    if (!route) return false;
    const params = route.params as { offlineUpNext?: unknown; offlineAssetId?: unknown } | undefined;
    return params?.offlineUpNext === token && params.offlineAssetId === assetId;
  };

  const checkDestination = () => {
    const current = getCurrentRoute();
    if (Date.now() >= deadline || AppState.currentState !== 'active' || !current || !isDestination(current)) return false;
    destinationKey ??= current.key;
    return current.key === destinationKey;
  };

  const release = () => {
    if (pendingLaunch?.token !== token) return;
    pendingLaunch = undefined;
    clearTimeout(expiry);
    stopWatchingApp();
    stopWatchingNavigation();
  };

  const stopWatchingApp = watchOfflinePlaybackInterruption(release);
  const stopWatchingNavigation = subscribeToNavigation(() => {
    if (!destinationKey && getCurrentRoute()?.key === originKey) return;
    if (!checkDestination()) release();
  });
  const expiry = setTimeout(release, ROUTE_HANDOFF_TIMEOUT_MS);
  pendingLaunch = { token, assetId, playbackIdentity, checkDestination, release };
  return { token, release };
}

export function canLaunchOfflineSuccessor(token: string, assetId: string, playbackIdentity: string): boolean {
  return pendingLaunch?.token === token && pendingLaunch.assetId === assetId
    && pendingLaunch.playbackIdentity === playbackIdentity && pendingLaunch.checkDestination();
}

export function consumeOfflineUpNextLaunch(token: string, assetId: string, playbackIdentity: string): boolean {
  if (!canLaunchOfflineSuccessor(token, assetId, playbackIdentity)) return false;
  pendingLaunch?.release();
  return true;
}

export function cancelOfflineUpNextLaunch(token: string): void {
  if (pendingLaunch?.token === token) pendingLaunch.release();
}
