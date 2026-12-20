import React, { useEffect, useSyncExternalStore } from 'react';
import { ActivityIndicator, BackHandler, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../../components/TouchFeedbackControls';
import { useOrionTheme } from '../../context/ThemeContext';
import {
  getLibraryRuntimeTransitionSnapshotV1,
  isLibraryRuntimeTransitionActiveV1,
  subscribeLibraryRuntimeTransitionsV1,
} from './libraryRuntimeTransitionCoordinator';

import type { LibraryRecoveryStage } from '../account/accountRetirementDiagnostics';

const recoveryCopy: Record<LibraryRecoveryStage, string> = {
  checking: 'Checking your saved information…',
  preparing: 'Preparing your local Library…',
  securing: 'Securing your saved items…',
  verifying: 'Verifying your Library…',
  finishing: 'Finishing recovery…',
  complete: 'Your Library is ready.',
};

/** Non-dismissible, theme-aware interaction shield while a library transition
 * owns one or more library write fences. */
export function LibraryRuntimeTransitionOverlay({ recoveryStage, checking, onContinue }: {
  recoveryStage?: LibraryRecoveryStage | null;
  checking?: boolean;
  onContinue?: () => void;
} = {}) {
  const snapshot = useSyncExternalStore(
    subscribeLibraryRuntimeTransitionsV1,
    getLibraryRuntimeTransitionSnapshotV1,
    getLibraryRuntimeTransitionSnapshotV1,
  );
  const { theme } = useOrionTheme();
  const isTransitioning = snapshot.transitions.length > 0;
  const stage = recoveryStage ?? (checking || isTransitioning ? 'checking' : null);
  const complete = stage === 'complete';
  const visible = stage !== null;
  useEffect(() => {
    if (!visible) return;
    const back = BackHandler.addEventListener('hardwareBackPress',
      () => checking === true || !!recoveryStage || isLibraryRuntimeTransitionActiveV1());
    return () => back.remove();
  }, [visible, checking, recoveryStage]);
  if (!visible) return null;

  return (
    <View
      pointerEvents="auto"
      accessibilityViewIsModal
      accessibilityLiveRegion="polite"
      style={[StyleSheet.absoluteFill, styles.root, checking && !recoveryStage && !isTransitioning && styles.underIntro, { backgroundColor: theme.background }]}
    >
      <View style={[styles.card, { borderColor: theme.border }]}>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>Securing your Library</Text>
        <Text style={[styles.message, { color: theme.textSecondary }]}>Checking and protecting your saved information.</Text>
        {complete ? <>
          <Text style={[styles.stage, { color: theme.text }]}>{recoveryCopy.complete}</Text>
          <Pressable accessibilityRole="button" onPress={onContinue}
            style={({ pressed }) => [styles.continue, { backgroundColor: theme.accent, opacity: pressed ? 0.8 : 1 }]}>
            <Text style={[styles.stage, { color: theme.onAccent }]}>Continue to Orion</Text>
          </Pressable>
        </> : <View style={styles.progress}>
          <ActivityIndicator size="small" color={theme.accent} />
          <Text accessibilityLiveRegion="polite" style={[styles.stage, { color: theme.text }]}>{recoveryCopy[stage]}</Text>
        </View>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    zIndex: 20000,
    elevation: 20000,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  underIntro: { zIndex: 9000, elevation: 0 },
  card: {
    width: '100%',
    maxWidth: 420,
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 24,
    paddingVertical: 28,
    gap: 14,
  },
  title: {
    fontSize: 21,
    fontWeight: '700',
    textAlign: 'center',
  },
  progress: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center', gap: 10 },
  stage: { fontWeight: '700', textAlign: 'center' },
  continue: { minHeight: 48, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 9, borderRadius: 10 },
  message: {
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
  },
});
