import React, { useCallback, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, AppState, Image, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../../components/TouchFeedbackControls';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { fontSizes, radii, spacing } from '@orion/shared/tokens';
import { useOrionTheme } from '../../context/ThemeContext';
import { useResponsiveLayout } from '../../services/responsive';
import {
  decorativePresentationBorder, studioAccentForeground, studioReadableForeground,
} from '../appearance/appearanceStudioContrast';
import { APP_ICON_IDS, resolveAppIconCapability, type AppIconId } from './appIconNative';
import { AppIconSettingsSession, appIconColumnCount, canApplyAppIcon } from './appIconSettingsSession';

const ICON_NAMES: Record<AppIconId, string> = {
  classic: 'Orion Classic',
  nebula: 'Orion Nebula',
  minimal: 'Orion Minimal',
  layer: 'Orion Layer',
  orbit: 'Orion Orbit',
  infinity: 'Orion Infinity',
};

const PREVIEWS: Record<AppIconId, number> = {
  classic: require('../../../assets/app-icons/previews/orion_app_icon_classic.png'),
  nebula: require('../../../assets/app-icons/previews/orion_app_icon_nebula.png'),
  minimal: require('../../../assets/app-icons/previews/orion_app_icon_minimal.png'),
  layer: require('../../../assets/app-icons/previews/orion_app_icon_layer.png'),
  orbit: require('../../../assets/app-icons/previews/orion_app_icon_orbit.png'),
  infinity: require('../../../assets/app-icons/previews/orion_app_icon_infinity.png'),
};

export function AppIconSettingsContent() {
  const { theme } = useOrionTheme();
  const { fontScale } = useResponsiveLayout();
  const [width, setWidth] = useState(0);
  const [session] = useState(() => new AppIconSettingsSession(resolveAppIconCapability()));
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);

  useFocusEffect(useCallback(() => {
    const subscription = AppState.addEventListener('change', next => session.setForeground(next === 'active'));
    session.open(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
    return () => {
      subscription.remove();
      session.close();
    };
  }, [session]));

  const columns = appIconColumnCount(width, fontScale);
  const canApply = canApplyAppIcon(state);
  const canSelect = state.phase === 'ready' && !state.busy;
  const restricted = state.phase === 'unsupported';
  const borderColor = decorativePresentationBorder(theme);
  const selectionColor = studioAccentForeground(theme, theme.surface, 3);
  const pageText = studioReadableForeground(theme.background, theme.text);
  const pageSecondary = studioReadableForeground(theme.background, theme.textSecondary);
  const surfaceText = studioReadableForeground(theme.surface, theme.text);
  const elevatedText = studioReadableForeground(theme.elevated, theme.text);
  const accentText = studioReadableForeground(theme.accent, theme.onAccent);
  const message = state.notice ?? (
    state.phase === 'unavailable' ? 'App icon status is unavailable.'
      : state.phase === 'blocked' ? 'Icon switching is currently unavailable. Refresh the icon status to check again.'
      : null
  );

  return (
    <View style={styles.content} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
      <View style={styles.current}>
        {state.active && <Image source={PREVIEWS[state.active]} accessible={false} style={styles.activePreview} />}
        <View style={styles.currentText}>
          <Text accessibilityRole="header" style={[styles.caption, { color: pageSecondary }]}>Active icon</Text>
          <Text style={[styles.label, { color: pageText }]}>
            {state.active ? ICON_NAMES[state.active] : state.phase === 'loading' ? 'Checking app icon…' : 'Status unavailable'}
          </Text>
        </View>
      </View>
      {restricted ? (
        <Text style={[styles.caption, { color: pageSecondary }]}>
          Custom app icons are available on Android 13 and later.
        </Text>
      ) : (
        <>
          <View accessibilityRole="radiogroup" accessibilityLabel="App icon choices" style={styles.grid}>
            {APP_ICON_IDS.map(id => {
              const selected = state.pending === id;
              const active = state.active === id;
              return (
                <Pressable
                  key={id}
                  accessibilityRole="radio"
                  accessibilityLabel={active ? ICON_NAMES[id] + ', active app icon' : ICON_NAMES[id]}
                  accessibilityState={{ checked: selected, disabled: !canSelect }}
                  disabled={!canSelect}
                  onPress={() => session.select(id)}
                  style={({ pressed }) => [
                    styles.card,
                    { width: columns === 1 ? '100%' : (width - spacing[3]) / 2,
                      borderColor: selected ? selectionColor : borderColor,
                      backgroundColor: theme.surface },
                    pressed && styles.pressed,
                  ]}
                >
                  <Image source={PREVIEWS[id]} accessible={false} style={styles.preview} />
                  <Text style={[styles.label, styles.centered, { color: surfaceText }]}>{ICON_NAMES[id]}</Text>
                  <View style={styles.markers} accessible={false} importantForAccessibility="no-hide-descendants">
                    {active && <Text style={[styles.badge, { color: elevatedText, backgroundColor: theme.elevated }]}>Active</Text>}
                    {selected && <Ionicons name="checkmark-circle" size={20} color={selectionColor} />}
                  </View>
                </Pressable>
              );
            })}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !canApply, busy: state.busy }}
            accessibilityHint="Applies the selected icon to your home screen."
            disabled={!canApply}
            onPress={() => { void session.apply(); }}
            style={({ pressed }) => [
              styles.button,
              { backgroundColor: canApply ? theme.accent : theme.elevated, borderColor: canApply ? theme.accent : borderColor },
              pressed && styles.pressed,
            ]}
          >
            {state.busy && <ActivityIndicator accessible={false} size="small" color={elevatedText} />}
            <Text style={[styles.label, { color: canApply ? accentText : elevatedText }]}>Apply Icon</Text>
          </Pressable>
          {message && <Text accessibilityLiveRegion="polite" style={[styles.caption, { color: pageText }]}>{message}</Text>}
          {session.canRefresh && (state.phase === 'blocked' || state.phase === 'unavailable') && (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: state.busy }}
              disabled={state.busy}
              onPress={() => { void session.refresh(); }}
              style={({ pressed }) => [
                styles.button, { borderColor, backgroundColor: theme.surface }, pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.label, { color: surfaceText }]}>Refresh icon status</Text>
            </Pressable>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing[3] },
  current: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 48 },
  currentText: { flex: 1, gap: spacing[1] },
  caption: { fontSize: fontSizes.sm },
  label: { fontSize: fontSizes.sm, fontWeight: '600' },
  activePreview: { width: 44, height: 44, borderRadius: radii.lg },
  preview: { width: 64, height: 64, borderRadius: radii.xl },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[3] },
  card: {
    minHeight: 48, borderWidth: 2, borderRadius: radii.xl, padding: spacing[3],
    alignItems: 'center', justifyContent: 'center', gap: spacing[2],
  },
  centered: { textAlign: 'center' },
  markers: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: spacing[2], minHeight: 22 },
  badge: { fontSize: fontSizes.xs, fontWeight: '600', paddingHorizontal: spacing[2], paddingVertical: spacing[1], borderRadius: radii.lg },
  button: {
    minHeight: 48, borderWidth: 1, borderRadius: radii.xl, paddingHorizontal: spacing[4],
    paddingVertical: spacing[2], flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing[2],
  },
  pressed: { opacity: 0.85 },
});
