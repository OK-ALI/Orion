import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Modal, Platform, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Pressable } from './TouchFeedbackControls';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ORION_MOBILE_THEMES, useOrionTheme } from '../context/ThemeContext';
import { ArcticModalScrim, usesInheritedArcticModalStatusBar } from './ArcticModalStatusBar';
import { resolveMotionPolicy } from '../services/motionPolicy';
import { decorativePresentationBorder, studioReadableForeground, usesContrastSafePresentation } from '../features/appearance/appearanceStudioContrast';

export type OrionDialogActionRole = 'primary' | 'secondary' | 'cancel' | 'destructive';

export interface OrionDialogAction {
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  role?: OrionDialogActionRole;
  accessibilityLabel?: string;
  disabled?: boolean;
  onPress: () => void;
}

interface OrionDialogProps {
  visible: boolean;
  title: string;
  message?: string;
  children?: ReactNode;
  // Optional wide-layout override for multi-action collection dialogs.
  allowWideActions?: boolean;
  icon?: keyof typeof Ionicons.glyphMap;
  actions: OrionDialogAction[];
  onDismiss: () => void;
  // The caller owns another visible Arctic Modal with the shared scrim.
  underlyingArcticBackdrop?: boolean;
  // Opt-in for long, safety-critical review dialogs. Keep actions in the same scroll flow.
  accessibleReviewLayout?: boolean;
  dismissible?: boolean;
  // Collection dialogs retain the safe scroll layout and standard Orion presentation.
  themedCollectionLayout?: boolean;
  collectionPage?: string;
  pinCollectionActions?: boolean;
  hideCollectionIcon?: boolean;
}

export function OrionDialog({ visible, title, message, icon = 'alert-circle-outline', actions, onDismiss, children, allowWideActions = false, underlyingArcticBackdrop = false, accessibleReviewLayout = false, dismissible = true, themedCollectionLayout = false, collectionPage, pinCollectionActions = false, hideCollectionIcon = false }: OrionDialogProps) {
  const { theme, effectiveAppearanceThemeId, advancedAppearanceChoices, preferences, systemReducedMotion } = useOrionTheme();
  const collectionMotion = themedCollectionLayout && !resolveMotionPolicy(preferences?.reducedMotion ?? false, systemReducedMotion).reduceMotion;
  // Player descendants can carry the app's selection alongside their historical presentation tokens.
  const adaptive = usesContrastSafePresentation(theme.id, effectiveAppearanceThemeId,
    advancedAppearanceChoices?.custom.dark.rendering)
    && (theme.id === 'arctic-blue' || theme !== ORION_MOBILE_THEMES[theme.id]);
  const inheritedStatusBar = usesInheritedArcticModalStatusBar(theme.id);
  const scrim = 'rgba(0,0,0,0.62)';
  const [focusedAction, setFocusedAction] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const pinActions = themedCollectionLayout && accessibleReviewLayout && pinCollectionActions && height >= 600 && fontScale <= 1.3 && actions.length <= 2;
  const titleRef = useRef<Text>(null);
  const stacked = accessibleReviewLayout || width < 420 || (!allowWideActions && height < 520);
  const focusActions = adaptive || accessibleReviewLayout;
  const dismiss = dismissible ? onDismiss : () => {};
  const reviewText = (preferred: string) => accessibleReviewLayout ? studioReadableForeground(theme.elevated, preferred) : preferred;

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => {
      const node = titleRef.current as any;
      if (node?._nativeTag) AccessibilityInfo.setAccessibilityFocus(node._nativeTag);
    }, 160);
    return () => clearTimeout(timer);
  }, [visible]);

  const pageOpacity = useRef<Animated.Value | null>(null);
  useEffect(() => {
    if (!collectionPage || !visible || !collectionMotion) { pageOpacity.current?.setValue(1); return; }
    if (!pageOpacity.current) return;
    pageOpacity.current.setValue(0.9);
    const animation = Animated.timing(pageOpacity.current,{toValue:1,duration:160,useNativeDriver:Platform.OS!=='web'});
    animation.start(); return () => animation.stop();
  },[collectionPage,collectionMotion,visible]);
  if (collectionPage && !pageOpacity.current) pageOpacity.current=new Animated.Value(1);
  const footer = (
    <View style={[styles.actions, stacked && styles.actionsStacked, accessibleReviewLayout && styles.reviewActions,themedCollectionLayout && styles.collectionActions]}>
      {actions.map((action) => {
        const role = action.role || 'secondary';
        const key = `${role}-${action.label}`;
        const filled = !action.disabled && (role === 'primary' || role === 'destructive');
        const backgroundColor = !filled ? themedCollectionLayout && role==='cancel' ? theme.elevated : theme.surface : role === 'destructive' ? theme.danger : theme.accent;
        const preferredColor = action.disabled ? theme.textSecondary : adaptive && role === 'destructive'
          ? studioReadableForeground(backgroundColor, theme.onAccent)
          : filled ? theme.onAccent : theme.text;
        const color = accessibleReviewLayout ? studioReadableForeground(backgroundColor, preferredColor) : preferredColor;
        const focused = focusActions && !action.disabled && focusedAction === key;
        return (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityLabel={action.accessibilityLabel || action.label}
            accessibilityState={action.disabled ? { disabled: true } : undefined}
            disabled={action.disabled}
            onFocus={focusActions ? () => setFocusedAction(key) : undefined}
            onBlur={focusActions ? () => setFocusedAction(current => current === key ? null : current) : undefined}
            onPress={action.onPress}
            style={({ pressed }) => [
              styles.action,
              stacked && styles.actionStacked,
              { backgroundColor, borderColor: filled ? backgroundColor : action.disabled || pressed ? theme.border : decorativePresentationBorder(theme) },
              action.disabled && styles.disabled,
              pressed && styles.pressed,
              adaptive && pressed && styles.adaptivePressed,
              accessibleReviewLayout && styles.reviewAction,
              themedCollectionLayout && styles.collectionAction,
              themedCollectionLayout && action.disabled && { opacity: 0.55 },
              themedCollectionLayout && action.icon && { flexDirection: 'row', gap: 9 },
              themedCollectionLayout && role==='cancel' && { borderColor: theme.elevated },
              accessibleReviewLayout && pressed && !action.disabled && { borderColor: studioReadableForeground(backgroundColor, color, 3) },
              focused && { borderWidth: 2, borderColor: studioReadableForeground(backgroundColor, color, 3) },
            ]}
          >
            {themedCollectionLayout && action.icon && <Ionicons accessible={false} name={action.icon} size={19} color={filled?color:studioReadableForeground(backgroundColor,theme.accent,3)} />}
            <Text style={[styles.actionText, accessibleReviewLayout && styles.reviewActionText, { color }]}>{action.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
  return (
    <Modal visible={visible} transparent animationType={inheritedStatusBar || (accessibleReviewLayout && !collectionMotion) ? 'none' : 'fade'} statusBarTranslucent onRequestClose={dismiss}>
      <View style={[styles.overlay, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16,
        backgroundColor: inheritedStatusBar ? 'transparent' : scrim }, accessibleReviewLayout && { paddingLeft: insets.left + 12, paddingRight: insets.right + 12, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }]}>
        {inheritedStatusBar && !underlyingArcticBackdrop && <ArcticModalScrim />}
        <Pressable accessibilityLabel="Close dialog" style={StyleSheet.absoluteFill} onPress={dismiss}
          accessible={accessibleReviewLayout ? false : undefined} importantForAccessibility={accessibleReviewLayout ? "no" : undefined} disabled={!dismissible} />
        <View accessibilityViewIsModal style={[styles.dialog, { backgroundColor: theme.elevated, borderColor: decorativePresentationBorder(theme) }, accessibleReviewLayout && styles.reviewDialog, themedCollectionLayout && styles.collectionDialog]}>
          {!accessibleReviewLayout && <View style={[styles.icon, { backgroundColor: theme.accentSoft }]}>
            <Ionicons name={icon} size={24} color={theme.accent} />
          </View>}
          <ScrollView style={styles.scroll} contentContainerStyle={[styles.copy,themedCollectionLayout && styles.collectionCopy]} showsVerticalScrollIndicator={accessibleReviewLayout}>
            {collectionPage && pageOpacity.current ? <Animated.View style={{opacity:pageOpacity.current}}>
              {accessibleReviewLayout && !hideCollectionIcon && <View accessible={false} importantForAccessibility="no-hide-descendants" style={[styles.icon,{backgroundColor:theme.accentSoft}]}><Ionicons name={icon} size={24} color={studioReadableForeground(theme.elevated,theme.accent,3)}/></View>}
              <Text ref={titleRef} accessibilityRole="header" accessibilityLiveRegion="polite" style={[styles.title,{color:reviewText(theme.text)}]}>{title}</Text>
              {!!message && <Text style={[styles.message,{color:reviewText(theme.textSecondary)}]}>{message}</Text>}
              {children}{accessibleReviewLayout && !pinActions && footer}
            </Animated.View> : <>
            {accessibleReviewLayout && !hideCollectionIcon && <View accessible={false} importantForAccessibility="no-hide-descendants" style={[styles.icon, { backgroundColor: themedCollectionLayout ? theme.accentSoft : theme.surface }]}>
              <Ionicons name={icon} size={24} color={studioReadableForeground(themedCollectionLayout ? theme.elevated : theme.surface, theme.accent, 3)} />
            </View>}
            <Text ref={titleRef} accessibilityRole="header" accessibilityLiveRegion={accessibleReviewLayout ? "polite" : undefined} style={[styles.title, { color: reviewText(theme.text) }]}>{title}</Text>
            {!!message && <Text style={[styles.message, { color: reviewText(theme.textSecondary) }]}>{message}</Text>}
            {children}
            {accessibleReviewLayout && !pinActions && footer}</>}
          </ScrollView>
          {(!accessibleReviewLayout || pinActions) && footer}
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
  reviewDialog: { maxHeight: "100%", padding: 12 },
  reviewActions: { flexDirection: "column", marginTop: 16 },
  reviewAction: { minHeight: 48, paddingVertical: 10, minWidth: 0, borderWidth: 2, opacity: 1, transform: [{ scale: 1 }] },
  reviewActionText: { flexShrink: 1 },
  collectionDialog: { padding: 16 },
  collectionCopy: { paddingBottom: 8 },
  collectionActions: { marginTop: 12, gap: 6 },
  collectionAction: { minHeight: 44, paddingVertical: 7, borderWidth: 1 },
});
