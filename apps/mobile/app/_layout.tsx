import { Stack, usePathname } from 'expo-router';
import { ReleaseWelcomeBoundary } from '../src/features/releaseWelcome/ReleaseWelcomeBoundary';
import { FeedbackDiagnosticsBridge } from '../src/features/feedback/FeedbackDiagnosticsBridge';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { View, StyleSheet, Platform } from 'react-native';
import { initTmdbClient, initAnilistClient } from '@orion/shared/api';
import { getMobileStorageHealth, mmkvStorageAdapter } from '../src/services/storageAdapter';
import { useFonts } from 'expo-font';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from '@expo-google-fonts/inter';
import { SpaceGrotesk_400Regular, SpaceGrotesk_600SemiBold, SpaceGrotesk_700Bold } from '@expo-google-fonts/space-grotesk';
import { Outfit_400Regular, Outfit_600SemiBold, Outfit_700Bold, Outfit_900Black } from '@expo-google-fonts/outfit';
import * as SplashScreen from 'expo-splash-screen';
import { useCallback, useRef, useState } from 'react';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { LibraryExchangeDialog } from '../src/features/library/LibraryExchangeDialog';
import { LibraryProvider } from '../src/context/LibraryContext';
import { OrionDialog } from '../src/components/OrionDialog';
import { ThemeProvider, useOrionTheme } from '../src/context/ThemeContext';
import { resolveMotionPolicy } from '../src/services/motionPolicy';
import { PerformanceProvider } from '../src/context/PerformanceContext';
import { NetworkProvider } from '../src/context/NetworkContext';
import { AccountProvider } from '../src/context/AccountContext';
import { MyListSteadyStateSyncProvider } from '../src/features/account/MyListSteadyStateSync';
import { WatchedSteadyStateSyncProvider } from '../src/features/account/WatchedSteadyStateSync';
import { ViewingActivitySteadyStateSyncProvider } from '../src/features/account/ViewingActivitySteadyStateSync';
import { OrionSyncPolicyProvider } from '../src/features/account/SyncPolicyContext';
import { LibraryProfileProvider, useOrionLibraryProfile } from '../src/features/account/LibraryProfileContext';
import { LibraryRuntimeTransitionOverlay } from '../src/features/library/libraryRuntimeTransitionOverlay';
import { OfflineBanner } from '../src/components/OfflineBanner';
import { StorageUnavailableScreen } from '../src/components/StorageUnavailableScreen';
import { MobileDiagnosticsBridge } from '../src/components/MobileDiagnosticsBridge';
import { StartupIntro } from '../src/components/StartupIntro';
import { useStartupBranding } from '../src/features/appIcon/startupBranding';
import type { AppIconId } from '../src/features/settings/appIconNative';
import { GlobalSearchShortcut } from '../src/components/GlobalSearchShortcut';
import { MobileDownloadEngineCoordinator } from '../src/features/downloads/MobileDownloadEngineCoordinator';
import { MobileDownloadAvailabilityProvider } from '../src/features/downloads/MobileDownloadAvailabilityContext';
import { MobileNotificationCoordinator } from '../src/features/notifications/MobileNotificationCoordinator';
import { MobileNotificationResponseRouter } from '../src/features/notifications/MobileNotificationResponseRouter';
import { MobileUpdateAnnouncementBanner } from '../src/features/updates/MobileUpdateAnnouncementBanner';
import { MobileWatchedSummaryCoordinator } from '../src/features/library/MobileWatchedSummaryCoordinator';
import { MobileArtworkCacheCoordinator } from '../src/features/library/MobileArtworkCacheCoordinator';


// Keep the splash screen visible while we fetch resources
void SplashScreen.preventAutoHideAsync().catch(() => {});

// Initialize shared API clients with React Native MMKV for persistence
initAnilistClient(mmkvStorageAdapter);
initTmdbClient({ 
  apiToken: (process.env.EXPO_PUBLIC_TMDB_READ_TOKEN || '').trim(),
  storage: mmkvStorageAdapter 
});

import { GestureHandlerRootView } from 'react-native-gesture-handler';

export default function RootLayout() {
  const startupBranding = useStartupBranding();
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    SpaceGrotesk_400Regular,
    SpaceGrotesk_600SemiBold,
    SpaceGrotesk_700Bold,
    Outfit_400Regular,
    Outfit_600SemiBold,
    Outfit_700Bold,
    Outfit_900Black,
    // Alias to match our design system names exactly for React Native StyleSheet
    'Inter': Inter_400Regular,
    'Space Grotesk': SpaceGrotesk_700Bold, // Heading defaults to bold
    'Outfit': Outfit_700Bold, // Display defaults to bold
  });

  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <PerformanceProvider>
          <NetworkProvider>
            <AccountProvider>
              <LibraryProfileProvider>
                <OrionSyncPolicyProvider>
                  <ThemedApplication startupBranding={startupBranding} />
                </OrionSyncPolicyProvider>
              </LibraryProfileProvider>
            </AccountProvider>
          </NetworkProvider>
        </PerformanceProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const ARTWORK_STATUS_INSET_STOP = 0.62;

function ThemedApplication({ startupBranding }: { startupBranding: ReturnType<typeof useStartupBranding> }) {
  const { theme, preferences, systemReducedMotion, effectiveAppearanceThemeId } = useOrionTheme();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const artworkRoute = pathname === '/' || pathname === '/index' || /^\/(media|person)\//.test(pathname);
  const arcticArtworkStatusBar = Platform.OS === 'android' && effectiveAppearanceThemeId === 'arctic-blue'
    && insets.top > 0 && artworkRoute;
  const motion = resolveMotionPolicy(preferences.reducedMotion, systemReducedMotion);
  const storageHealth = getMobileStorageHealth();
  const libraryProfile = useOrionLibraryProfile();
  const [startup, setStartup] = useState<{ markId: AppIconId } | null>(null);
  const { freeze, waitForIdentity } = startupBranding;
  const [showStartup, setShowStartup] = useState(true);
  const didRevealRef = useRef(false);

  const revealApplication = useCallback(() => {
    if (didRevealRef.current) return;
    didRevealRef.current = true;
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.body.style.backgroundColor = theme.background;
    }
    void waitForIdentity().then(current => {
      if (!current) return;
      if (Platform.OS === 'android') {
        try {
          SplashScreen.setOptions?.({ duration: 0, fade: false });
        } catch {
          // Continue with the platform's default handoff if it rejects custom options.
        }
      }
      void SplashScreen.hideAsync()
        .catch(() => {})
        .finally(() => requestAnimationFrame(() => {
          const markId = freeze();
          if (markId !== undefined) setStartup({ markId });
        }));
    });
  }, [theme.background, freeze, waitForIdentity]);

  const application = storageHealth.state === 'unavailable'
    ? <StorageUnavailableScreen errorCode={storageHealth.errorCode} />
    : libraryProfile.phase === 'error'
      ? <StorageUnavailableScreen key={libraryProfile.errorCode || 'LIBRARY_PROFILE_INIT_FAILED'} errorCode={libraryProfile.errorCode || 'LIBRARY_PROFILE_INIT_FAILED'} onAcknowledgeHistoricalMarker={libraryProfile.acknowledgeHistoricalMarker} />
      : !libraryProfile.presentationReady || !libraryProfile.storage || !libraryProfile.scopeId || libraryProfile.recoveryStage === 'complete'
        ? null
        : (
      <LibraryProvider key={libraryProfile.scopeId} profileId={libraryProfile.profileId} storage={libraryProfile.storage} isAdmissionOpen={libraryProfile.isAdmissionOpen} canPersistRetiringPlayback={libraryProfile.canPersistRetiringPlayback}>
        <MobileDownloadAvailabilityProvider>
          <MyListSteadyStateSyncProvider>
            <WatchedSteadyStateSyncProvider>
              <ViewingActivitySteadyStateSyncProvider>
              <GestureHandlerRootView style={{ flex: 1 }}>
              <View style={[styles.container, { backgroundColor: theme.background }]}>
                <MobileDownloadEngineCoordinator />
                <MobileWatchedSummaryCoordinator />
                <MobileArtworkCacheCoordinator />
                <MobileNotificationCoordinator />
                <MobileDiagnosticsBridge />
                <FeedbackDiagnosticsBridge />
                <StatusBar style={theme.dark ? 'light' : 'dark'} />
                <ReleaseWelcomeBoundary active={!showStartup}>
                  <MobileNotificationResponseRouter />
                <LibraryExchangeDialog />
                <Stack
                  screenOptions={{
                    headerShown: false,
                    animation: motion.screenAnimation,
                    contentStyle: { backgroundColor: 'transparent' },
                  }}
                >
                  <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                  <Stack.Screen name="player/[id]" options={{ animation: 'none', contentStyle: { backgroundColor: '#000' } }} />
                </Stack>
                <GlobalSearchShortcut />
                <MobileUpdateAnnouncementBanner />
                <OfflineBanner />
                {!showStartup && arcticArtworkStatusBar && (
                  <>
                    <StatusBar style="light" />
                    <LinearGradient
                      pointerEvents="none"
                      accessible={false}
                      colors={['rgba(0,0,0,0.66)', 'rgba(0,0,0,0.60)', 'rgba(0,0,0,0)']}
                      locations={[0, ARTWORK_STATUS_INSET_STOP, 1]}
                      style={[styles.artworkStatusEdge, { height: insets.top / ARTWORK_STATUS_INSET_STOP }]}
                    />
                  </>
                )}
                </ReleaseWelcomeBoundary>
              </View>
              </GestureHandlerRootView>
              </ViewingActivitySteadyStateSyncProvider>
            </WatchedSteadyStateSyncProvider>
          </MyListSteadyStateSyncProvider>
        </MobileDownloadAvailabilityProvider>
      </LibraryProvider>
    );

  return (
    <View
      onLayout={revealApplication}
      style={[styles.application, { backgroundColor: theme.background }]}
    >
      {application}
      <LibraryRuntimeTransitionOverlay recoveryStage={libraryProfile.recoveryStage}
        checking={storageHealth.state !== 'unavailable' && libraryProfile.phase === 'preparing' && !libraryProfile.presentationReady}
        onContinue={libraryProfile.acknowledgeRecoveryComplete} />
      {libraryProfile.chooseDeviceLibrary && <OrionDialog
        visible title="Your Local Library is available" icon="book-outline" dismissible={false} onDismiss={() => {}}
        accessibleReviewLayout themedCollectionLayout
        message="You already have a Library saved on this device. Keep it separate, or copy it to this Google account’s Library on this device. Orion Cloud setup is a separate step."
        actions={[
          { label: 'Keep Libraries Separate', role: 'primary', onPress: () => libraryProfile.chooseDeviceLibrary?.('separate') },
          { label: 'Copy Device Library', role: 'secondary', onPress: () => libraryProfile.chooseDeviceLibrary?.('copy') },
        ]} />}
      {showStartup && (
        <StartupIntro
          active={startup !== null}
          markId={startup ? startup.markId : startupBranding.candidate}
          onMarkReadiness={startupBranding.reportImageReadiness}
          onComplete={() => setShowStartup(false)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  artworkStatusEdge: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1100 },
  application: {
    flex: 1,
  },
  container: {
    flex: 1,
    maxWidth: Platform.OS === 'web' ? 480 : '100%',
    width: '100%',
    alignSelf: 'center',
    ...(Platform.OS === 'web' ? {
      boxShadow: '0 0 30px rgba(0,0,0,0.8)',
      overflow: 'hidden',
    } : {}),
  },
});
