import React from "react";
import { resolveMotionPolicy } from "../../src/services/motionPolicy";
import { useLocalSearchParams, useNavigation } from "expo-router";
import { AccessibilityInfo, AppState, findNodeHandle, Platform, ScrollView, View, Text, StyleSheet, TextInput, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { Pressable, Switch } from '../../src/components/TouchFeedbackControls';
import { Ionicons } from "@expo/vector-icons";
import { fontSizes, radii, spacing } from "@orion/shared/tokens";
import { resolveAppliedAppearancePalette, useOrionTheme } from "../../src/context/ThemeContext";
import { decorativePresentationBorder } from '../../src/features/appearance/appearanceStudioContrast';
import { STUDIO_THEME_CHOICES, THEME_DETAILS, THEME_NAMES } from "../../src/features/appearance/appearanceStudioDraft";
import { usePerformanceProfile } from "../../src/context/PerformanceContext";
import { MobilePageHeader } from "../../src/components/MobilePageHeader";
import { SettingsGuide } from "../../src/features/settings/SettingsGuide";
import { useResponsiveLayout } from "../../src/services/responsive";
import { playTouchFeedback, setTouchFeedbackEnabled, touchFeedbackAvailable, useTouchFeedback } from "../../src/services/touchFeedback";
import {
  MOBILE_SETTINGS_SECTION_BY_ID,
  type MobileSettingsSectionId,
} from "../../src/features/settings/settingsArchitecture";
import { SettingsSectionNavigator } from "../../src/features/settings/SettingsSectionNavigator";
import { useSettingsSectionOrderPreferences } from "../../src/features/settings/settingsSectionOrderPreferences";
import { requestLibraryExchange } from "../../src/features/library/libraryExchangeRequest";
import { AccountSettingsContent } from "../../src/features/settings/AccountSettingsContent";
import { UpdatesSettingsContent } from "../../src/features/settings/UpdatesSettingsContent";
import { NotificationSettingsContent } from "../../src/features/settings/NotificationSettingsContent";
import { HomeLayoutSettingsContent } from "../../src/features/settings/HomeLayoutSettingsContent";
import { DownloadSettingsContent } from "../../src/features/downloads/DownloadSettingsContent";
import { isGlimpsePreviewEnabled } from "../../src/features/glimpse/glimpsePreview";
import {
  PERFORMANCE_PROFILE_LABELS,
  PERFORMANCE_PROFILE_OPTIONS,
  type PerformanceProfileSelection,
} from "../../src/services/performanceProfiles";

interface SettingsSectionProps {
  sectionId: MobileSettingsSectionId;
  title: string;
  description: string;
  children: React.ReactNode;
  theme: ReturnType<typeof useOrionTheme>["theme"];
  onLayout: (event: LayoutChangeEvent) => void;
}

function SettingsSection({ sectionId, title, description, children, theme, onLayout }: SettingsSectionProps) {
  return (
    <View
      nativeID={`settings-section-${sectionId}`}
      onLayout={onLayout}
      style={[styles.section, { borderBottomColor: theme.border }]}
    >
      <View style={styles.sectionHeader}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.accent }]}>{title}</Text>
        <Text style={[styles.sectionDescription, { color: theme.textSecondary }]}>{description}</Text>
      </View>
      {children}
    </View>
  );
}

type StudioFocusRequest = { settingsExposed: boolean; windowFocused: boolean };

function RestoreStudioEntryFocus({ entry, pending, studioOpen }: {
  entry: React.RefObject<View | null>;
  pending: React.RefObject<StudioFocusRequest | null>;
  studioOpen: boolean;
}) {
  const navigation = useNavigation();
  const restore = React.useCallback(() => {
    const request = pending.current;
    if (!request) return;
    const android = Platform.OS === "android";
    if (!navigation.isFocused() || (android && AppState.currentState !== "active")) {
      pending.current = null;
      return;
    }
    if (!request.settingsExposed || (android && !request.windowFocused)) return;

    const node = entry.current;
    if (!node) return;
    if (Platform.OS === "web") {
      pending.current = null;
      (node as unknown as { focus?: () => void }).focus?.();
      return;
    }
    const handle = findNodeHandle(node);
    if (handle === null) return;
    pending.current = null;
    AccessibilityInfo.setAccessibilityFocus(handle);
  }, [entry, navigation, pending]);

  React.useLayoutEffect(() => {
    const cancel = () => { pending.current = null; };
    const removeNavigationBlur = navigation.addListener("blur", cancel);
    const subscriptions = Platform.OS === "android" ? [
      AppState.addEventListener("focus", () => {
        if (!pending.current) return;
        pending.current.windowFocused = true;
        restore();
      }),
      AppState.addEventListener("blur", () => {
        // A blur can arrive from opening Studio. Invalidate a regained window if it loses focus again.
        if (pending.current?.windowFocused) cancel();
      }),
      AppState.addEventListener("change", state => {
        if (state !== "active") cancel();
      }),
    ] : [];
    return () => {
      removeNavigationBlur();
      subscriptions.forEach(subscription => subscription.remove());
      cancel();
    };
  }, [navigation, pending, restore]);

  React.useLayoutEffect(() => {
    if (studioOpen || !pending.current) return;
    pending.current.settingsExposed = true;
    if (Platform.OS === "android") {
      restore();
      return;
    }
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [pending, restore, studioOpen]);

  return null;
}

export default function MobileSettingsScreen() {
  const {
    theme, preferences, systemReducedMotion, setTheme, setReducedMotion, setFollowSystem, setCustomAccent,
    preferenceSaveError, dismissPreferenceSaveError, appearanceChoices, advancedAppearanceChoices, effectiveAppearanceThemeId,
  } = useOrionTheme();
  const feedback = useTouchFeedback();
  const navigation = useNavigation();
  const lightTheme = advancedAppearanceChoices?.lightTheme ?? appearanceChoices?.lightTheme ?? "projector-silver";
  const darkTheme = advancedAppearanceChoices?.darkTheme ?? appearanceChoices?.darkTheme ?? "midnight-premiere";
  const activeTheme = effectiveAppearanceThemeId ?? preferences.theme;
  const renderQuickTheme = (id: (typeof STUDIO_THEME_CHOICES.fixed)[number]) => {
    const preview = resolveAppliedAppearancePalette(id, advancedAppearanceChoices);
    const selected = activeTheme === id;
    return (
      <Pressable
        accessibilityRole="radio"
        accessibilityLabel={`${THEME_NAMES[id]} theme`}
        accessibilityHint={THEME_DETAILS[id]}
        accessibilityState={{ checked: selected }}
        key={id}
        onPress={() => setTheme(id)}
        style={[styles.themeButton, { backgroundColor: preview.background, borderColor: selected ? theme.accent : decorativePresentationBorder(preview) }]}
      >
        <View style={[styles.themeSwatch, { backgroundColor: preview.accent }]} />
        <View style={styles.themeCopy}>
          <Text style={[styles.themeLabel, { color: preview.text }]}>{THEME_NAMES[id]}</Text>
          <Text numberOfLines={2} style={[styles.themeDescription, { color: preview.textSecondary }]}>
            {THEME_DETAILS[id]}
          </Text>
        </View>
        {selected && <Ionicons name="checkmark-circle" size={18} color={theme.accent} />}
      </Pressable>
    );
  };
  const motion = resolveMotionPolicy(preferences.reducedMotion, systemReducedMotion);
  const { selection, resolvedProfile, setSelection } = usePerformanceProfile();
  const { isTablet } = useResponsiveLayout();
  const { section: requestedSectionParam, glimpseEntry: glimpseEntryParam } = useLocalSearchParams<{ section?: string | string[]; glimpseEntry?: string }>();
  const account = MOBILE_SETTINGS_SECTION_BY_ID.account;
  const appearance = MOBILE_SETTINGS_SECTION_BY_ID.appearance;
  const performance = MOBILE_SETTINGS_SECTION_BY_ID.performance;
  const home = MOBILE_SETTINGS_SECTION_BY_ID.home;
  const accessibility = MOBILE_SETTINGS_SECTION_BY_ID.accessibility;
  const notifications = MOBILE_SETTINGS_SECTION_BY_ID.notifications;
  const updates = MOBILE_SETTINGS_SECTION_BY_ID.updates;
  const downloads = MOBILE_SETTINGS_SECTION_BY_ID.downloads;
  const settingsSectionOrder = useSettingsSectionOrderPreferences();
  const orderedSections = React.useMemo(
    () => settingsSectionOrder.order
      .map((id) => MOBILE_SETTINGS_SECTION_BY_ID[id])
      .filter((section) => section.status === 'active'),
    [settingsSectionOrder.order],
  );
  const scrollRef = React.useRef<ScrollView>(null);
  const sectionOffsets = React.useRef<Partial<Record<MobileSettingsSectionId, number>>>({});
  const scrollFeedback = React.useRef({
    dragging: false, momentum: false, releasedAt: 0, lastTick: 0, y: 0,
    section: null as MobileSettingsSectionId | null,
  });
  const pendingDeepLinkSectionRef = React.useRef<MobileSettingsSectionId | null>(null);
  const glimpseContentJumpPendingRef = React.useRef(false);
  const [currentSectionId, setCurrentSectionId] = React.useState<MobileSettingsSectionId>('account');
  const [studioOpen, setStudioOpen] = React.useState(false);
  const studioEntry = React.useRef<View>(null);
  const returnStudioFocus = React.useRef<StudioFocusRequest | null>(null);
  const StudioDialog = studioOpen
    ? (require("../../src/features/appearance/AppearanceStudioDialog") as typeof import("../../src/features/appearance/AppearanceStudioDialog")).default
    : null;

  const jumpToSection = React.useCallback((sectionId: MobileSettingsSectionId) => {
    const y = sectionOffsets.current[sectionId];
    if (typeof y !== 'number') return;
    Object.assign(scrollFeedback.current, { dragging: false, momentum: false, releasedAt: 0 });
    setCurrentSectionId(sectionId);
    if (sectionId === 'glimpse') {
      scrollRef.current?.scrollTo({ y: Math.max(0, y - spacing[2]), animated: false });
      return;
    }
    scrollRef.current?.scrollTo({ y: Math.max(0, y - spacing[2]), animated: !motion.reduceMotion });
  }, [motion.reduceMotion]);

  const recordSectionLayout = React.useCallback((sectionId: MobileSettingsSectionId) => (event: LayoutChangeEvent) => {
    sectionOffsets.current[sectionId] = event.nativeEvent.layout.y;
    if (pendingDeepLinkSectionRef.current !== sectionId) return;
    pendingDeepLinkSectionRef.current = null;
    requestAnimationFrame(() => jumpToSection(sectionId));
  }, [jumpToSection]);

  React.useEffect(() => {
    const requested = Array.isArray(requestedSectionParam) ? requestedSectionParam[0] : requestedSectionParam;
    const section = orderedSections.find((candidate) => candidate.id === requested);
    if (!section) return;
    const y = sectionOffsets.current[section.id];
    glimpseContentJumpPendingRef.current = section.id === 'glimpse' && typeof y !== 'number';
    if (typeof y === 'number') {
      requestAnimationFrame(() => jumpToSection(section.id));
    } else {
      pendingDeepLinkSectionRef.current = section.id;
    }
  }, [jumpToSection, orderedSections, requestedSectionParam, glimpseEntryParam]);

  const handleScroll = React.useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offsetY = event.nativeEvent.contentOffset.y;
    const y = offsetY + 28;
    let nextId = orderedSections[0]?.id || 'appearance';
    for (const section of orderedSections) {
      const offset = sectionOffsets.current[section.id];
      if (typeof offset === 'number' && offset <= y) nextId = section.id;
    }
    const touch = scrollFeedback.current;
    const now = Date.now();
    if (touch.section !== null && touch.section !== nextId && touch.y !== offsetY &&
        (touch.dragging || touch.momentum) && !studioOpen && navigation.isFocused() &&
        now - touch.lastTick >= 110) {
      touch.lastTick = now;
      playTouchFeedback('section');
    }
    touch.section = nextId;
    touch.y = offsetY;
    setCurrentSectionId((current) => current === nextId ? current : nextId);
  }, [navigation, orderedSections, studioOpen]);

  const renderSettingsSection = (sectionId: MobileSettingsSectionId) => {
    switch (sectionId) {
      case 'account':
        return (
          <SettingsSection
                    sectionId="account"
                    title={account.label}
                    description="Your Orion profile and sign-in."
                    theme={theme}
                    onLayout={recordSectionLayout('account')}
                  >
                    <AccountSettingsContent />
                    <Pressable accessibilityRole="button" accessibilityLabel="Library management" onPress={() => requestLibraryExchange({kind:'menu'})} style={{minHeight:48,flexDirection:'row',alignItems:'center',gap:12,padding:12,borderWidth:1,borderColor:theme.border,borderRadius:12,marginTop:12}}><Ionicons name="folder-open-outline" size={22} color={theme.text}/><Text style={{color:theme.text,fontWeight:'700',flex:1}}>Library management</Text><Ionicons name="chevron-forward" size={18} color={theme.textSecondary}/></Pressable>
                  </SettingsSection>
        );
      case 'appearance':
        return (
          <SettingsSection
                    sectionId="appearance"
                    title={appearance.label}
                    description="Themes and system appearance."
                    theme={theme}
                    onLayout={recordSectionLayout('appearance')}
                  >
                    <Pressable
                      ref={studioEntry}
                      accessibilityRole="button"
                      accessibilityLabel="Appearance Studio"
                      accessibilityHint="Preview and customize Orion’s appearance."
                      onPress={() => {
                        returnStudioFocus.current = null;
                        setStudioOpen(true);
                      }}
                      style={[styles.studioEntry, { backgroundColor: theme.elevated, borderColor: decorativePresentationBorder(theme) }]}
                    >
                      <View style={[styles.settingCopy, styles.studioEntryCopy]}>
                        <Text style={[styles.settingTitle, { color: theme.text }]}>Appearance Studio</Text>
                        <Text style={[styles.settingDescription, { color: theme.textSecondary }]}>Preview and customize Orion’s appearance.</Text>
                      </View>
                      <Ionicons accessible={false} name="chevron-forward" size={20} color={theme.textSecondary} />
                    </Pressable>
                    <Text accessibilityRole="header" style={[styles.groupTitle, { color: theme.text }]}>Theme</Text>
                    {activeTheme === "custom-light" &&
                      <Text style={[styles.settingDescription, { color: theme.textSecondary }]}>Using Custom Light</Text>}
                    <Text accessibilityRole="header" style={[styles.subgroupTitle, { color: theme.text }]}>Light themes</Text>
                    <View style={styles.themeGrid}>{STUDIO_THEME_CHOICES.light.map(renderQuickTheme)}</View>
                    <Text accessibilityRole="header" style={[styles.subgroupTitle, { color: theme.text }]}>Dark themes</Text>
                    <View style={styles.themeGrid}>{STUDIO_THEME_CHOICES.dark.map(renderQuickTheme)}</View>

                    {preferences.theme === "custom" && (
                      <View style={[styles.customAccentRow, { borderTopColor: decorativePresentationBorder(theme) }]}>
                        <View style={styles.settingCopy}>
                          <Text style={[styles.settingTitle, { color: theme.text }]}>Custom accent</Text>
                          <Text style={[styles.settingDescription, { color: theme.textSecondary }]}>Enter the color code you want Orion to use.</Text>
                        </View>
                        <TextInput
                          key={preferences.customAccent ?? "default-custom-accent"}
                          accessibilityLabel="Custom accent hexadecimal color"
                          accessibilityHint="Enter a six-digit hexadecimal color such as number sign E50914"
                          autoCapitalize="characters"
                          maxLength={7}
                          defaultValue={preferences.customAccent || "#E50914"}
                          placeholder="#E50914"
                          placeholderTextColor={theme.textMuted}
                          onEndEditing={(event) => setCustomAccent(event.nativeEvent.text.trim())}
                          style={[styles.colorInput, { color: theme.text, backgroundColor: theme.input, borderColor: theme.border }]}
                        />
                      </View>
                    )}

                    <Text accessibilityRole="header" style={[styles.subgroupTitle, { color: theme.text }]}>System appearance</Text>
                    <View style={styles.settingRow}>
                      <View style={styles.settingCopy}>
                        <Text style={[styles.settingTitle, { color: theme.text }]}>Follow system appearance</Text>
                        <Text style={[styles.settingDescription, { color: theme.textSecondary }]}>
                          Use {THEME_NAMES[lightTheme]} in light mode
                          and {THEME_NAMES[darkTheme]} in dark mode.
                        </Text>
                      </View>
                      <Switch
                        accessibilityRole="switch"
                        accessibilityLabel="Follow system appearance"
                        accessibilityHint="Uses Orion's light or dark theme to match the device appearance"
                        accessibilityState={{ checked: preferences.followSystem }}
                        value={preferences.followSystem}
                        onValueChange={setFollowSystem}
                        trackColor={{ false: theme.border, true: theme.accentSoft }}
                        thumbColor={preferences.followSystem ? theme.accent : theme.textMuted}
                      />
                    </View>
                  </SettingsSection>
        );
      case 'app-icon': {
        const { AppIconSettingsContent } = require("../../src/features/settings/AppIconSettingsContent") as typeof import("../../src/features/settings/AppIconSettingsContent");
        return (
          <SettingsSection
            sectionId="app-icon"
            title={MOBILE_SETTINGS_SECTION_BY_ID['app-icon'].label}
            description="Choose how Orion appears on your home screen."
            theme={theme}
            onLayout={recordSectionLayout('app-icon')}
          >
            <AppIconSettingsContent />
          </SettingsSection>
        );
      }
      case 'performance':
        return (
          <SettingsSection
                    sectionId="performance"
                    title={performance.label}
                    description="Choose how Orion balances browsing speed and device resources."
                    theme={theme}
                    onLayout={recordSectionLayout('performance')}
                  >
                    <Text accessibilityRole="header" style={[styles.groupTitle, { color: theme.text }]}>Profiles</Text>
                    <View style={styles.profileGrid}>
                      {PERFORMANCE_PROFILE_OPTIONS.map((option) => {
                        const selected = selection === option.id;
                        const optionLabel = option.id === 'automatic' ? 'Automatic (Recommended)' : option.label;
                        return (
                          <Pressable
                            key={option.id}
                            accessibilityRole="radio"
                            accessibilityLabel={`${optionLabel} performance profile`}
                            accessibilityHint={option.description}
                            accessibilityState={{ checked: selected }}
                            onPress={() => setSelection(option.id as PerformanceProfileSelection)}
                            style={({ pressed }) => [
                              styles.profileOption,
                              {
                                backgroundColor: selected ? theme.accentSoft : theme.elevated,
                                borderColor: selected ? theme.accent : pressed ? theme.border : decorativePresentationBorder(theme),
                              },
                              pressed && { backgroundColor: theme.surfaceHover },
                            ]}
                          >
                            <View style={styles.profileOptionHeading}>
                              <Text style={[styles.profileOptionTitle, { color: theme.text }]}>{optionLabel}</Text>
                              {selected && <Ionicons name="checkmark-circle" size={20} color={theme.accent} />}
                            </View>
                            <Text style={[styles.profileOptionDescription, { color: theme.textSecondary }]}>{option.description}</Text>
                            {option.id === 'automatic' && (
                              <Text style={[styles.profileResolvedText, { color: theme.accent }]}>Currently: {PERFORMANCE_PROFILE_LABELS[resolvedProfile]}</Text>
                            )}
                          </Pressable>
                        );
                      })}
                    </View>

                    <Text style={[styles.performanceNote, { color: theme.textMuted }]}>
                      Profiles adjust how much browsing work Orion keeps ready. Your catalog, artwork and playback stay the same.
                    </Text>
                  </SettingsSection>
        );
      case 'home':
        return (
          <SettingsSection
                    sectionId="home"
                    title={home.label}
                    description="Choose what appears on Home and arrange your sections."
                    theme={theme}
                    onLayout={recordSectionLayout('home')}
                  >
                    <HomeLayoutSettingsContent />
                  </SettingsSection>
        );
      case 'accessibility':
        return (
          <SettingsSection
                    sectionId="accessibility"
                    title={accessibility.label}
                    description="Motion and interaction comfort."
                    theme={theme}
                    onLayout={recordSectionLayout('accessibility')}
                  >
                    <View style={styles.settingRow}>
                      <View style={styles.settingCopy}>
                        <Text style={[styles.settingTitle, { color: theme.text }]}>Reduced motion</Text>
                        <Text style={[styles.settingDescription, { color: theme.textSecondary }]}>Reduce decorative transitions while retaining clear state changes.</Text>
                      </View>
                      <Switch
                        accessibilityRole="switch"
                        accessibilityLabel="Reduced motion"
                        accessibilityHint="Reduces decorative transitions while preserving state changes"
                        accessibilityState={{ checked: preferences.reducedMotion }}
                        value={preferences.reducedMotion}
                        onValueChange={setReducedMotion}
                        trackColor={{ false: theme.border, true: theme.accentSoft }}
                        thumbColor={preferences.reducedMotion ? theme.accent : theme.textMuted}
                      />
                    </View>
                    {touchFeedbackAvailable && (
                      <>
                        <View style={styles.settingRow}>
                          <View style={styles.settingCopy}>
                            <Text style={[styles.settingTitle, { color: theme.text }]}>Touch feedback</Text>
                            <Text style={[styles.settingDescription, { color: theme.textSecondary }]}>
                              Feel gentle taps at Settings section changes and on selected controls.
                            </Text>
                          </View>
                          <Switch
                            feedback="none"
                            accessibilityLabel="Touch feedback"
                            accessibilityHint="Also respects Android’s touch feedback setting"
                            value={feedback.enabled}
                            disabled={feedback.saving}
                            onValueChange={setTouchFeedbackEnabled}
                            trackColor={{ false: theme.border, true: theme.accentSoft }}
                            thumbColor={feedback.enabled ? theme.accent : theme.textMuted}
                          />
                        </View>
                        {feedback.failed && (
                          <Text accessibilityLiveRegion="polite" style={[styles.settingDescription, { color: theme.textSecondary }]}>
                            Orion could not save Touch feedback. Please try again.
                          </Text>
                        )}
                      </>
                    )}
                  </SettingsSection>
        );
      case 'notifications':
        return (
          <SettingsSection
                    sectionId="notifications"
                    title={notifications.label}
                    description="Choose your alerts and quiet hours."
                    theme={theme}
                    onLayout={recordSectionLayout('notifications')}
                  >
                    <NotificationSettingsContent />
                  </SettingsSection>
        );
      case 'updates':
        return (
          <SettingsSection
                    sectionId="updates"
                    title={updates.label}
                    description="Choose when you receive updates and see what is available."
                    theme={theme}
                    onLayout={recordSectionLayout('updates')}
                  >
                    <UpdatesSettingsContent />
                  </SettingsSection>
        );
      case 'downloads':
        return (
          <SettingsSection
                    sectionId="downloads"
                    title={downloads.label}
                    description="Offline location, quality and subtitle defaults."
                    theme={theme}
                    onLayout={recordSectionLayout('downloads')}
                  >
                    <DownloadSettingsContent />
                  </SettingsSection>
        );
      case 'glimpse': {
        if (!isGlimpsePreviewEnabled()) return null;
        const { GlimpseSettingsContent } = require('../../src/features/glimpse/GlimpseSettingsContent') as typeof import('../../src/features/glimpse/GlimpseSettingsContent');
        return (
          <SettingsSection sectionId="glimpse" title="Glimpse" description="Choose how you explore clips."
            theme={theme} onLayout={recordSectionLayout('glimpse')}>
            <GlimpseSettingsContent />
          </SettingsSection>
        );
      }
      default:
        return null;
    }
  };

  return (
    <>
    <View style={{ flex: 1, backgroundColor: theme.background }}
      importantForAccessibility={studioOpen ? "no-hide-descendants" : "auto"}
      accessibilityElementsHidden={studioOpen}>
      <MobilePageHeader
        reserveFloatingTriggerInLandscape
        eyebrow="ORION MOBILE"
        title="Settings"
        subtitle="Customize Orion Mobile on this device."
        trailing={<SettingsGuide />}
      />

      <SettingsSectionNavigator
        sections={orderedSections}
        currentSectionId={currentSectionId}
        onSelect={jumpToSection}
      />

      {preferenceSaveError && (
        <View style={[styles.saveNotice, { backgroundColor: theme.elevated, borderColor: decorativePresentationBorder(theme) }]}>
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.noticeText, { color: theme.text }]}>
            Changes weren’t saved. {preferenceSaveError}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Dismiss save message"
            onPress={dismissPreferenceSaveError} style={styles.dismissSaveNotice}>
            <Ionicons name="close" size={18} color={theme.textSecondary} />
          </Pressable>
        </View>
      )}

      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={[styles.content, isTablet && styles.contentTablet]}
        onContentSizeChange={() => {
          if (!glimpseContentJumpPendingRef.current || typeof sectionOffsets.current.glimpse !== 'number') return;
          glimpseContentJumpPendingRef.current = false;
          requestAnimationFrame(() => jumpToSection('glimpse'));
        }}
        onScroll={handleScroll}
        onScrollBeginDrag={() => Object.assign(scrollFeedback.current, { dragging: true, momentum: false, releasedAt: 0 })}
        onScrollEndDrag={() => Object.assign(scrollFeedback.current, { dragging: false, releasedAt: Date.now() })}
        onMomentumScrollBegin={() => {
          const touch = scrollFeedback.current;
          touch.momentum = touch.releasedAt > 0 && Date.now() - touch.releasedAt < 180;
          touch.releasedAt = 0;
        }}
        onMomentumScrollEnd={() => Object.assign(scrollFeedback.current, { momentum: false, releasedAt: 0 })}
        scrollEventThrottle={32}
      >
        {orderedSections.map((section) => (
          <React.Fragment key={section.id}>
            {renderSettingsSection(section.id)}
          </React.Fragment>
        ))}

        <View style={[styles.notice, { borderTopColor: theme.border }]}>
          <Ionicons name="layers-outline" size={20} color={theme.textMuted} />
          <Text style={[styles.noticeText, { color: theme.textSecondary }]}>More settings will appear here as Orion adds them.</Text>
        </View>
      </ScrollView>
    </View>
    <RestoreStudioEntryFocus entry={studioEntry} pending={returnStudioFocus} studioOpen={studioOpen} />
    {StudioDialog && <StudioDialog onClose={() => {
      returnStudioFocus.current = { settingsExposed: false, windowFocused: false };
      setStudioOpen(false);
    }} />}
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: spacing[2], paddingHorizontal: spacing[5], paddingBottom: 80 },
  contentTablet: { maxWidth: 900, width: "100%", alignSelf: "center" },
  section: { paddingBottom: spacing[6], marginBottom: spacing[5], borderBottomWidth: StyleSheet.hairlineWidth },
  sectionHeader: { alignItems: "flex-start", marginBottom: spacing[6] },
  sectionTitle: { fontSize: fontSizes.xl, lineHeight: 30, fontWeight: "900", letterSpacing: -0.35 },
  sectionDescription: { fontSize: fontSizes.xs, lineHeight: 18, marginTop: spacing[2], maxWidth: 620 },
  studioEntry: { borderWidth: 1, borderRadius: radii.lg, padding: spacing[3], marginBottom: spacing[4],
    minHeight: 48, alignItems: "center", gap: spacing[3], flexDirection: "row" },
  groupTitle: { fontSize: fontSizes.md, fontWeight: "900", marginBottom: spacing[4] },
  subgroupTitle: { fontSize: fontSizes.md, fontWeight: "900", marginTop: spacing[5], marginBottom: spacing[2] },
  themeGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing[3] },
  themeButton: { minHeight: 76, minWidth: 150, flexGrow: 1, flexBasis: 180, borderWidth: 2, borderRadius: radii.xl, paddingHorizontal: 14, paddingVertical: 10, flexDirection: "row", gap: 10, alignItems: "center" },
  themeSwatch: { width: 18, height: 18, borderRadius: 9 },
  themeCopy: { flex: 1, minWidth: 0 },
  themeLabel: { fontSize: fontSizes.sm, fontWeight: "800" },
  themeDescription: { fontSize: 11, lineHeight: 15, marginTop: 2 },
  settingRow: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: spacing[4] },
  settingTopDivider: { borderTopWidth: 1, paddingTop: spacing[4], marginTop: spacing[4] },
  settingCopy: { flex: 1 },
  studioEntryCopy: { minWidth: 0 },
  settingTitle: { fontSize: fontSizes.md, fontWeight: "800" },
  settingDescription: { fontSize: fontSizes.xs, lineHeight: 18, marginTop: 4 },
  customAccentRow: { marginTop: spacing[4], paddingTop: spacing[4], borderTopWidth: 1, flexDirection: "row", alignItems: "center", gap: spacing[4] },
  colorInput: { width: 116, minHeight: 48, borderWidth: 1, borderRadius: radii.lg, paddingHorizontal: 14, fontWeight: "800" },
  profileGrid: { gap: spacing[3] },
  profileOption: { minHeight: 78, borderWidth: 1, borderRadius: radii.xl, paddingHorizontal: 14, paddingVertical: 12 },
  profileOptionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[3] },
  profileOptionTitle: { flex: 1, fontSize: fontSizes.sm, fontWeight: '900' },
  profileOptionDescription: { fontSize: fontSizes.xs, lineHeight: 18, marginTop: 4 },
  profileResolvedText: { fontSize: fontSizes.xs, fontWeight: '800', marginTop: 7 },
  performanceNote: { fontSize: fontSizes.xs, lineHeight: 18, marginTop: spacing[4] },
  notice: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing[4], flexDirection: "row", alignItems: "flex-start", gap: spacing[3] },
  noticeText: { flex: 1, fontSize: fontSizes.xs, lineHeight: 19 },
  saveNotice: { marginHorizontal: spacing[5], paddingLeft: spacing[3], paddingVertical: spacing[2], borderRadius: radii.lg, borderWidth: StyleSheet.hairlineWidth, flexDirection: "row", alignItems: "center" },
  dismissSaveNotice: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
});
