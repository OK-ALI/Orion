import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ORION_MOBILE_THEMES, useOrionTheme } from '../context/ThemeContext';
import { ArcticModalScrim, usesInheritedArcticModalStatusBar } from './ArcticModalStatusBar';
import { decorativePresentationBorder, studioReadableForeground, usesContrastSafePresentation } from '../features/appearance/appearanceStudioContrast';

export type OrionDialogActionRole = 'primary' | 'secondary' | 'cancel' | 'destructive';

export interface OrionDialogAction {
  label: string;
  role?: OrionDialogActionRole;
  accessibilityLabel?: string;
  disabled?: boolean;
  onPress: () => void;
}

interface OrionDialogProps {
  visible: boolean;
  title: string;
  message?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  actions: OrionDialogAction[];
  onDismiss: () => void;
  // The caller owns another visible Arctic Modal with the shared scrim.
  underlyingArcticBackdrop?: boolean;
}

export function OrionDialog({ visible, title, message, icon = 'alert-circle-outline', actions, onDismiss, underlyingArcticBackdrop = false }: OrionDialogProps) {
  const { theme, effectiveAppearanceThemeId, advancedAppearanceChoices } = useOrionTheme();
  // Player descendants can carry the app's selection alongside their historical presentation tokens.
  const adaptive = usesContrastSafePresentation(theme.id, effectiveAppearanceThemeId,
    advancedAppearanceChoices?.custom.dark.rendering)
    && (theme.id === 'arctic-blue' || theme !== ORION_MOBILE_THEMES[theme.id]);
  const inheritedStatusBar = usesInheritedArcticModalStatusBar(theme.id);
  const scrim = 'rgba(0,0,0,0.62)';
  const [focusedAction, setFocusedAction] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const titleRef = useRef<Text>(null);
  const stacked = width < 420 || height < 520;

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => {
      const node = titleRef.current as any;
      if (node?._nativeTag) AccessibilityInfo.setAccessibilityFocus(node._nativeTag);
    }, 160);
    return () => clearTimeout(timer);
  }, [visible]);

  return (
    <Modal visible={visible} transparent animationType={inheritedStatusBar ? 'none' : 'fade'} statusBarTranslucent onRequestClose={onDismiss}>
      <View style={[styles.overlay, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16,
        backgroundColor: inheritedStatusBar ? 'transparent' : scrim }]}>
        {inheritedStatusBar && !underlyingArcticBackdrop && <ArcticModalScrim />}
        <Pressable accessibilityLabel="Close dialog" style={StyleSheet.absoluteFill} onPress={onDismiss} />
        <View accessibilityViewIsModal style={[styles.dialog, { backgroundColor: theme.elevated, borderColor: decorativePresentationBorder(theme) }]}>
          <View style={[styles.icon, { backgroundColor: theme.accentSoft }]}>
            <Ionicons name={icon} size={24} color={theme.accent} />
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.copy} showsVerticalScrollIndicator={false}>
            <Text ref={titleRef} accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{title}</Text>
            {!!message && <Text style={[styles.message, { color: theme.textSecondary }]}>{message}</Text>}
          </ScrollView>
          <View style={[styles.actions, stacked && styles.actionsStacked]}>
            {actions.map((action) => {
              const role = action.role || 'secondary';
              const key = `${role}-${action.label}`;
              const filled = !action.disabled && (role === 'primary' || role === 'destructive');
              const backgroundColor = !filled ? theme.surface : role === 'destructive' ? theme.danger : theme.accent;
              const color = action.disabled ? theme.textSecondary : adaptive && role === 'destructive'
                ? studioReadableForeground(backgroundColor, theme.onAccent)
                : filled ? theme.onAccent : theme.text;
              const focused = adaptive && !action.disabled && focusedAction === key;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  accessibilityLabel={action.accessibilityLabel || action.label}
                  accessibilityState={action.disabled ? { disabled: true } : undefined}
                  disabled={action.disabled}
                  onFocus={adaptive ? () => setFocusedAction(key) : undefined}
                  onBlur={adaptive ? () => setFocusedAction(current => current === key ? null : current) : undefined}
                  onPress={action.onPress}
                  style={({ pressed }) => [
                    styles.action,
                    stacked && styles.actionStacked,
                    { backgroundColor, borderColor: filled ? backgroundColor : action.disabled || pressed ? theme.border : decorativePresentationBorder(theme) },
                    action.disabled && styles.disabled,
                    pressed && styles.pressed,
                    adaptive && pressed && styles.adaptivePressed,
                    focused && { borderWidth: 2, borderColor: studioReadableForeground(backgroundColor, color, 3) },
                  ]}
                >
                  <Text style={[styles.actionText, { color }]}>{action.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'center', paddingHorizontal: 18 },
  dialog: { width: '100%', maxWidth: 520, maxHeight: '86%', alignSelf: 'center', borderWidth: 1, borderRadius: 24, padding: 20, shadowColor: '#000', shadowOffset: { width: 0, height: 16 }, shadowOpacity: 0.38, shadowRadius: 28, elevation: 18 },
  icon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', marginBottom: 15 },
  scroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  copy: { paddingBottom: 20 },
  title: { fontSize: 24, lineHeight: 31, fontWeight: '900', letterSpacing: -0.5 },
  message: { marginTop: 9, fontSize: 15, lineHeight: 23 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 9, flexWrap: 'wrap' },
  actionsStacked: { flexDirection: 'column-reverse', alignItems: 'stretch' },
  action: { minWidth: 112, minHeight: 48, borderRadius: 24, borderWidth: 1, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center' },
  actionStacked: { width: '100%' },
  actionText: { fontSize: 14, fontWeight: '800', textAlign: 'center' },
  disabled: { borderStyle: 'dashed' },
  pressed: { opacity: 0.74, transform: [{ scale: 0.985 }] },
  adaptivePressed: { opacity: 1 },
});
