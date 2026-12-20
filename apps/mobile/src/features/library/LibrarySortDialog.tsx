import { Modal, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../../components/TouchFeedbackControls';
import { Ionicons } from '@expo/vector-icons';
import { ArcticModalScrim, usesInheritedArcticModalStatusBar } from '../../components/ArcticModalStatusBar';
import { useOrionTheme } from '../../context/ThemeContext';
import { decorativePresentationBorder } from '../appearance/appearanceStudioContrast';
import { resolveMotionPolicy } from '../../services/motionPolicy';
import {
  MOBILE_LIBRARY_SORT_OPTIONS,
  type MobileLibrarySort,
} from './librarySort';

interface LibrarySortDialogProps {
  eyebrow?: string;
  visible: boolean;
  selected: MobileLibrarySort;
  onSelect: (sort: MobileLibrarySort) => void;
  onDismiss: () => void;
}

export function LibrarySortDialog({
  eyebrow = 'MY LIST',
  visible,
  selected,
  onSelect,
  onDismiss,
}: LibrarySortDialogProps) {
  const { theme, preferences, systemReducedMotion } = useOrionTheme();
  const motion = resolveMotionPolicy(preferences?.reducedMotion === true, systemReducedMotion);
  const inheritedStatusBar = usesInheritedArcticModalStatusBar(theme.id);
  return (
    <Modal
      visible={visible}
      transparent
      animationType={inheritedStatusBar ? 'none' : motion.reduceMotion ? 'fade' : 'slide'}
      onRequestClose={onDismiss}
      statusBarTranslucent
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close sort options"
        style={[styles.backdrop, { backgroundColor: inheritedStatusBar ? 'transparent' : theme.mediaScrim }]}
        onPress={onDismiss}
      >
        {inheritedStatusBar && <ArcticModalScrim />}
        <Pressable feedback="none"
          accessibilityRole="none"
          accessibilityViewIsModal
          onPress={(event) => event.stopPropagation()}
          style={[styles.sheet, { backgroundColor: theme.elevated, borderColor: decorativePresentationBorder(theme) }]}
        >
          <View style={styles.heading}>
            <View>
              <Text style={[styles.eyebrow, { color: theme.accent }]}>{eyebrow}</Text>
              <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>Sort titles</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close sort options"
              onPress={onDismiss}
              style={({ pressed }) => [
                styles.close,
                { borderColor: theme.border, backgroundColor: theme.surface },
                pressed && styles.pressed,
              ]}
            >
              <Ionicons name="close" size={22} color={theme.textSecondary} />
            </Pressable>
          </View>

          <View accessibilityRole="radiogroup" style={styles.options}>
            {MOBILE_LIBRARY_SORT_OPTIONS.map((option) => {
              const checked = option.id === selected;
              return (
                <Pressable
                  key={option.id}
                  accessibilityRole="radio"
                  accessibilityLabel={option.label}
                  accessibilityState={{ checked }}
                  onPress={() => onSelect(option.id)}
                  style={({ pressed }) => [
                    styles.option,
                    {
                      borderColor: checked ? theme.accent : pressed ? theme.border : decorativePresentationBorder(theme),
                      backgroundColor: checked ? theme.accentSoft : theme.surface,
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.optionLabel, { color: theme.text }]}>{option.label}</Text>
                  <Ionicons
                    name={checked ? 'radio-button-on' : 'radio-button-off'}
                    size={22}
                    color={checked ? theme.accent : theme.textMuted}
                  />
                </Pressable>
              );
            })}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    width: '100%',
    maxWidth: 620,
    alignSelf: 'center',
    borderWidth: 1,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: 22,
    paddingBottom: 34,
  },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16 },
  eyebrow: { fontSize: 11, fontWeight: '900', letterSpacing: 1.6, marginBottom: 5 },
  title: { fontSize: 24, lineHeight: 30, fontWeight: '900' },
  close: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  options: { gap: 10, marginTop: 20 },
  option: { minHeight: 52, borderRadius: 18, borderWidth: 1, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  optionLabel: { fontSize: 15, fontWeight: '800' },
  pressed: { opacity: 0.72 },
});