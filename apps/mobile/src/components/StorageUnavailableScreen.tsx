import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Pressable } from './TouchFeedbackControls';
import { reloadAppAsync } from 'expo';
import { useOrionTheme } from '../context/ThemeContext';

interface StorageUnavailableScreenProps {
  errorCode: string;
  onAcknowledgeHistoricalMarker?: (() => void) | null;
}

export function StorageUnavailableScreen({ errorCode, onAcknowledgeHistoricalMarker }: StorageUnavailableScreenProps) {
  const { theme } = useOrionTheme();
  const [confirming, setConfirming] = useState(false);
  const [restarting,setRestarting]=useState(false);
  const [restartFailed,setRestartFailed]=useState(false);
  const historical = errorCode === 'LIBRARY_STARTUP_HISTORICAL_PLAYBACK';
  const libraryRecovery = errorCode.startsWith('LIBRARY_STARTUP_') || errorCode.startsWith('LIBRARY_TRANSFER_');

  const restartTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (restartTimer.current !== null) clearTimeout(restartTimer.current);
    restartTimer.current = null;
  }, []);

  const reload = async () => {
    if (restartTimer.current !== null) return;
    const showRestartFailure = () => {
      if (restartTimer.current !== timer) return;
      clearTimeout(timer);
      restartTimer.current = null;
      setRestartFailed(true);
      setRestarting(false);
    };
    setRestarting(true);
    setRestartFailed(false);
    // The native call requests a reload. If this screen is still mounted,
    // let the user retry or close and reopen the app.
    const timer = setTimeout(showRestartFailure, 5_000);
    restartTimer.current = timer;
    try {
      await reloadAppAsync('Orion recovery retry');
    } catch {
      showRestartFailure();
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={styles.screen}>
      <View
        accessibilityRole="alert"
        style={[
          styles.panel,
          {
            backgroundColor: theme.surface,
            borderColor: theme.border,
          },
        ]}
      >
        <Text style={[styles.eyebrow, { color: theme.accent }]}>{libraryRecovery ? 'LIBRARY NEEDS ATTENTION' : 'STORAGE NEEDS ATTENTION'}</Text>
        <Text style={[styles.title, { color: theme.text }]}>{libraryRecovery ? 'Library recovery required' : 'Orion could not open local storage'}</Text>
        <Text style={[styles.body, { color: theme.textSecondary }]}>
          {historical
            ? 'An earlier playback update was interrupted. Its playback details can’t be recovered. Review the update before continuing. Your saved collections won’t be reset.'
            : errorCode === 'LIBRARY_STARTUP_HISTORICAL_ARCHIVE_UNVERIFIED'
            ? 'Your previous update couldn’t be verified. Restart Orion to check your library. Don’t clear app data or replace your library.'
            : errorCode === 'LIBRARY_STARTUP_CLOUD_UNCONFIRMED'
            ? 'Orion couldn’t check your Cloud library. Connect to the internet and restart. Don’t clear app data or replace your library.'
            : errorCode === 'LIBRARY_STARTUP_RECONCILIATION_UNRESOLVED'
            ? 'Your library update couldn’t be verified. Connect to the internet and restart Orion. Don’t uninstall Orion, clear app data or replace your library.'
            : errorCode.startsWith('LIBRARY_STARTUP_')
            ? 'Orion couldn’t safely open your library. Connect to the internet and restart. Don’t uninstall Orion or clear app data.'
            : errorCode.startsWith('LIBRARY_TRANSFER_')
            ? 'An earlier library update needs attention. Restart Orion; do not uninstall Orion or clear its app data.'
            : <>Your existing profile has not been changed. Orion&apos;s private app storage could not
              initialize. This does not normally require Android file permission. Close and reopen Orion. Do not uninstall Orion or clear app data. Orion will not use temporary memory because saved data
              could otherwise appear to succeed and then disappear.</>}
        </Text>
        {historical && onAcknowledgeHistoricalMarker && (
          confirming ? <>
            <Text style={[styles.body, { color: theme.text }]}>The interrupted playback updates can’t be recovered. Continue checking your library? If the check fails, Orion stays paused. Don’t clear app data.</Text>
            <Pressable accessibilityRole="button" onPress={() => { setConfirming(false); onAcknowledgeHistoricalMarker(); }} style={[styles.button, { backgroundColor: theme.accent }]}>
              <Text style={[styles.buttonText, { color: theme.onAccent }]}>Acknowledge and archive marker</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => setConfirming(false)} style={styles.button}>
              <Text style={[styles.buttonText, { color: theme.text }]}>Cancel</Text>
            </Pressable>
          </> : <Pressable accessibilityRole="button" onPress={() => setConfirming(true)} style={[styles.button, { backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }]}>
            <Text style={[styles.buttonText, { color: theme.text }]}>Review playback marker</Text>
          </Pressable>
        )}
        {libraryRecovery && <Text style={[styles.body, { color: theme.textSecondary }]}>Still having trouble? Contact support with the reference below. Keep Orion installed and don’t clear its data.</Text>}
        <Text style={[styles.code, { color: theme.textSecondary }]}>Reference: {errorCode}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Retry storage initialization"
          disabled={restarting}
          accessibilityState={{disabled:restarting,busy:restarting}}
          onPress={()=>void reload()}
          style={({ pressed }) => [
            styles.button,
            { backgroundColor: theme.accent, opacity: pressed ? 0.8 : 1 },
          ]}
        >
          <Text style={[styles.buttonText, { color: theme.onAccent }]}>{restarting?'Restarting…':'Restart and retry'}</Text>
        </Pressable>
        <Text accessibilityLiveRegion="polite" style={[styles.code, { color: theme.textSecondary }]}>{restartFailed?"Orion couldn’t restart automatically. Close the app fully and reopen it. Don’t clear app data.":"If Orion does not restart, close the app fully and reopen it."}</Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  panel: {
    width: '100%',
    maxWidth: 520,
    borderWidth: 1,
    borderRadius: 28,
    padding: 28,
    gap: 14,
  },
  eyebrow: {
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
    letterSpacing: 1.8,
  },
  title: {
    fontFamily: 'SpaceGrotesk_700Bold',
    fontSize: 28,
    lineHeight: 34,
  },
  body: {
    fontFamily: 'Inter_400Regular',
    fontSize: 16,
    lineHeight: 24,
  },
  code: {
    fontFamily: 'Inter_500Medium',
    fontSize: 12,
  },
  button: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    marginTop: 6,
  },
  buttonText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 15,
  },
});
