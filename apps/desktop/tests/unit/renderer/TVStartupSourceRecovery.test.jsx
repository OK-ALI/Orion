import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTVWebview } from '../../../src/renderer/features/tv/hooks/useTVWebview';
import { getNextHealthyNonAsyncSource } from '../../../src/renderer/services/tmdb';

vi.mock('../../../src/renderer/services/tmdb', async importOriginal => ({
  ...await importOriginal(), getNextHealthyNonAsyncSource: vi.fn(() => 'vixsrc'),
}));

const ref = current => ({ current });
function context() {
  const webview = document.createElement('webview');
  webview.getWebContentsId = () => 42;
  webview.executeJavaScript = vi.fn(async () => null);
  webview.insertCSS = vi.fn(async () => undefined);
  const value = {
    playing: true, playerSource: 'vixsrc', selectedSeason: 1,
    selectedEp: { id: 62085, episode_number: 1, name: 'Pilot' },
    item: { id: 1396 }, d: { id: 1396, name: 'Breaking Bad' }, downloadsByEpisodeKey: new Map(),
    isAnime: false, isAsync: false, downloadResolutionActive: false, introSkipMode: 'off',
    progressViaFrames: true, watchedThreshold: 90, dubMode: false,
    webviewLoading: true, voiceBoost: false, skipPrompt: null, skipTimings: null,
    webviewRef: ref(webview), playerWrapRef: ref(null),
    lastKnownTimeRef: ref(0), durationRef: ref(0), failoverTimeoutRef: ref(null),
    playbackIntentRef: ref(null), initialSeekDoneRef: ref(true), autoMarkedRef: ref(false),
    localCountdownStartedRef: ref(false), pipWebContentsIdRef: ref(null), seekBackCooldownRef: ref(0),
    resolvedPlayerUrlRef: ref(null), resolvingUrlRef: ref(false),
    switchingToMiniPlayerRef: ref(false), saveProgressRef: ref(vi.fn()),
    onMarkWatchedRef: ref(vi.fn()), resetAutoplayRef: ref(vi.fn()),
    setCountdownStartedRef: ref(vi.fn()), triggerAutoplayRef: ref(vi.fn()), onHistory: vi.fn(),
  };
  for (const name of ['setWebviewLoading','setShowFailoverPrompt','setPlayerSource','setPlaying',
    'setResolveError','setResolvedPlayerUrl','setResolvingUrl','setSelectedEp','setShowResumePrompt',
    'setSkipPrompt','setSkipTimings','setInterceptedSubs','setM3u8Url']) value[name] = vi.fn();
  return value;
}
const advance = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
function progress(webview, time) {
  const event = new Event('ipc-message');
  Object.assign(event, { channel: 'orion-player-event', args: [{
    event: 'timeupdate', currentTime: time, duration: 3500, paused: false, capturedAt: Date.now(),
  }] });
  act(() => webview.dispatchEvent(event));
}

beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks();
  window.electron = {
    recordCinemaSourceHealth: vi.fn(async () => ({})),
    listCinemaSourceHealth: vi.fn(async () => []), queryVideoProgress: vi.fn(async () => null),
  };
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('TV source startup recovery uses the current attempt', () => {
  it('recovers a silent manual switch without erasing the previous verified position', async () => {
    const value = context();
    const hook = renderHook(props => useTVWebview(props), { initialProps: value });
    value.lastKnownTimeRef.current = 362;
    hook.rerender({ ...value, playerSource: 'vidlink' });
    await advance(14999);
    expect(value.setPlayerSource).not.toHaveBeenCalled();
    expect(value.lastKnownTimeRef.current).toBe(362);
    await advance(1);
    expect(getNextHealthyNonAsyncSource).toHaveBeenCalledWith('vidlink', expect.objectContaining({ mediaType: 'tv' }));
    expect(value.setPlayerSource).toHaveBeenCalledExactlyOnceWith('vixsrc');
    expect(value.playbackIntentRef.current.position).toBe(362);
    expect(value.lastKnownTimeRef.current).toBe(362);
    expect(window.electron.recordCinemaSourceHealth).toHaveBeenCalledWith(expect.objectContaining({ sourceId: 'vidlink', state: 'slow', reasonCode: 'startup-timeout' }));
  });
  it('also recovers a failed Resume opening whose requested time is already seeded', async () => {
    const value = { ...context(), playerSource: 'vidlink' };
    const hook = renderHook(() => useTVWebview(value));
    act(() => hook.result.current.startPlayingEp(value.selectedEp, 362));
    expect(value.lastKnownTimeRef.current).toBe(362);
    await advance(15000);
    expect(value.setPlayerSource).toHaveBeenCalledExactlyOnceWith('vixsrc');
    expect(value.playbackIntentRef.current.position).toBe(362);
  });
  it('keeps naturally advancing current-source playback and the existing two-advance health gate', async () => {
    const value = context();
    const hook = renderHook(props => useTVWebview(props), { initialProps: value });
    value.lastKnownTimeRef.current = 362;
    hook.rerender({ ...value, playerSource: 'vidlink' });
    await advance(5000); progress(value.webviewRef.current, 363);
    expect(window.electron.recordCinemaSourceHealth.mock.calls.some(([record]) => record.state === 'ready')).toBe(false);
    await advance(1000); progress(value.webviewRef.current, 364);
    await advance(1000); progress(value.webviewRef.current, 365);
    expect(window.electron.recordCinemaSourceHealth).toHaveBeenCalledWith(expect.objectContaining({ sourceId: 'vidlink', state: 'ready' }));
    await advance(8000);
    expect(value.setPlayerSource).not.toHaveBeenCalled();
    expect(getNextHealthyNonAsyncSource).not.toHaveBeenCalled();
    expect(value.lastKnownTimeRef.current).toBe(365);
  });
  it.each([{ playing: false }, { downloadResolutionActive: true }])('keeps startup recovery inactive outside live playback: %j', async flags => {
    const value = { ...context(), ...flags };
    renderHook(() => useTVWebview(value));
    await advance(20000);
    expect(getNextHealthyNonAsyncSource).not.toHaveBeenCalled();
    expect(value.setPlayerSource).not.toHaveBeenCalled();
  });
});
