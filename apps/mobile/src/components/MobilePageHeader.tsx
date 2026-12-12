import { useState, type ReactNode } from 'react';
import { I18nManager, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useOrionTheme } from '../context/ThemeContext';
import { useResponsiveLayout } from '../services/responsive';

export interface MobilePageHeaderProps {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  trailing?: ReactNode;
  guide?: ReactNode;
  guideLeading?: ReactNode;
  compact?: boolean;
  layoutMode?: 'regular' | 'compact';
  reserveFloatingTriggerInLandscape?: boolean;
}

export function MobilePageHeader({
  eyebrow,
  title,
  subtitle,
  trailing,
  guide,
  guideLeading,
  compact = false,
  layoutMode = 'regular',
  reserveFloatingTriggerInLandscape = false,
}: MobilePageHeaderProps) {
  const insets = useSafeAreaInsets();
  const { theme } = useOrionTheme();
  const { isTablet, isLandscape, width } = useResponsiveLayout();
  const horizontal = width < 360 ? 12 : isTablet ? 32 : 18;
  const isCompact = compact || layoutMode === 'compact';
  const phoneLandscape = isLandscape && !isTablet;
  const [headerFrame, setHeaderFrame] = useState<{ windowWidth: number; width: number } | null>(null);
  // Glimpse's narrow controls pane starts at the window's leading edge, so
  // apply only the portion of the far inset its measured header still reaches.
  const spaceAfterHeader = headerFrame?.windowWidth === width ? Math.max(0, width - headerFrame.width) : 0;
  const rtl = I18nManager?.isRTL === true;
  const mirrored = rtl && I18nManager.doLeftAndRightSwapInRTL;
  const physicalLeft = phoneLandscape ? Math.max(0, (insets.left ?? 0) - (rtl ? spaceAfterHeader : 0)) : 0;
  const physicalRight = phoneLandscape ? Math.max(0, (insets.right ?? 0) - (rtl ? 0 : spaceAfterHeader)) : 0;
  const leftInset = mirrored ? physicalRight : physicalLeft;
  const rightInset = mirrored ? physicalLeft : physicalRight;
  const [guideLayouts, setGuideLayouts] = useState<GuideLayouts>({});
  const guideLayout = (part: GuidePart) => ({ nativeEvent }: LayoutChangeEvent) => {
    const { width: partWidth, height } = nativeEvent.layout;
    setGuideLayouts(previous => {
      const prior = previous[part];
      if (prior?.width === partWidth && prior.height === height) return previous;
      return { ...previous, [part]: { width: partWidth, height } };
    });
  };
  const row = guideLayouts.row;
  const eyebrowLayout = guideLayouts.eyebrow;
  const trailingLayout = guideLayouts.trailing;
  const guideEnd = trailing ? (trailingLayout?.width ?? 0) + 8 : 0;
  const guideStart = eyebrow ? (eyebrowLayout?.width ?? 0) + HEADER_ACTION_GAP : 0;
  const guideWidth = guideLeading ? GUIDE_TARGET * 2 : GUIDE_TARGET;
  const guideFits = !!guide && row && (!eyebrow || eyebrowLayout) && (!trailing || trailingLayout)
    && row.height >= GUIDE_TARGET && row.width >= guideStart + guideWidth + guideEnd;
  const measureHeader = ({ nativeEvent }: LayoutChangeEvent) => {
    const headerWidth = nativeEvent.layout.width;
    setHeaderFrame(previous => previous?.windowWidth === width && previous.width === headerWidth
      ? previous : { windowWidth: width, width: headerWidth });
  };

  return (
    <View
      onLayout={phoneLandscape ? measureHeader : undefined}
      style={[
        styles.header,
        {
          paddingTop: isTablet ? insets.top + 20 : isLandscape ? insets.top + 12 : insets.top + 64,
          paddingLeft: (reserveFloatingTriggerInLandscape && isLandscape && !isTablet ? 72 : horizontal) + leftInset,
          paddingRight: horizontal + rightInset,
          paddingBottom: isCompact ? 12 : 18,
        },
      ]}
    >
      <View style={styles.topRow} onLayout={guide ? guideLayout('row') : undefined}>
        {!!eyebrow && <Text onLayout={guide ? guideLayout('eyebrow') : undefined} style={[styles.eyebrow, { color: theme.accent }, !!trailing && (leftInset > 0 || rightInset > 0) && styles.eyebrowInset]}>{eyebrow}</Text>}
        {guideLeading ? (guideFits ? <View style={[styles.guide, { width: guideWidth, flexDirection: 'row', alignItems: 'center', end: guideEnd, top: (row.height - GUIDE_TARGET) / 2 }]}>{guideLeading}{guide}</View> : <View style={styles.trailing}>{guideLeading}</View>) : guideFits && <View style={[styles.guide, { end: guideEnd, top: (row.height - GUIDE_TARGET) / 2 }]}>{guide}</View>}
        {!!trailing && <View onLayout={guide ? guideLayout('trailing') : undefined} style={styles.trailing}>{trailing}</View>}
      </View>
      <Text accessibilityRole="header" style={[styles.title, (isCompact || isLandscape) && styles.titleCompact, { color: theme.text }]}>{title}</Text>
      {!!subtitle && <Text style={[styles.subtitle, { color: theme.textSecondary }]}>{subtitle}</Text>}
    </View>
  );
}

const GUIDE_TARGET = 44;
const HEADER_ACTION_GAP = 12;

type GuidePart = 'row' | 'eyebrow' | 'trailing';
type GuideLayouts = Partial<Record<GuidePart, { width: number; height: number }>>;

const styles = StyleSheet.create({
  header: { width: '100%' },
  topRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: HEADER_ACTION_GAP },
  guide: { position: 'absolute', width: GUIDE_TARGET, height: GUIDE_TARGET },
  trailing: { flexShrink: 0, minHeight: 44, justifyContent: 'center' },
  eyebrowInset: { flexShrink: 1 },
  eyebrow: { fontSize: 11, lineHeight: 16, fontWeight: '900', letterSpacing: 2.1, marginBottom: 2 },
  title: { fontSize: 36, lineHeight: 43, fontWeight: '900', letterSpacing: -1.2 },
  titleCompact: { fontSize: 30, lineHeight: 36 },
  subtitle: { maxWidth: 620, marginTop: 5, fontSize: 14, lineHeight: 21, fontWeight: '500' },
});
