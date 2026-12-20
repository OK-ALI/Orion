import { View, Text, StyleSheet, ImageBackground, Platform, FlatList, Dimensions, useWindowDimensions, AppState } from 'react-native';
import { Pressable } from './TouchFeedbackControls';
import { LinearGradient } from 'expo-linear-gradient';
import { spacing, fontFamilies, semantic } from '@orion/shared/tokens';
import { imgUrl } from '@orion/shared/api';
import { TmdbMediaItem } from '@orion/shared/types';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import { usePathname } from 'expo-router';
import { useLibraryVisual } from '../context/LibraryContext';
import { useOrionTheme } from '../context/ThemeContext';
import { usesContrastSafePresentation } from '../features/appearance/appearanceStudioContrast';
import { resolveMotionPolicy } from '../services/motionPolicy';

interface HeroBillboardProps {
  items: TmdbMediaItem[];
  onPlay?: (item: TmdbMediaItem) => void;
  onInfo?: (item: TmdbMediaItem) => void;
  onPress?: (item: TmdbMediaItem) => void;
}

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const AUTO_ROTATE_INTERVAL = 6000;
const ARCTIC_ARTWORK_TINT = 'rgba(0,0,0,0.62)';

function HeroSlide({ item, onPlay, onInfo, onPress, width }: {
  item: TmdbMediaItem;
  onPlay?: () => void;
  onInfo?: () => void;
  onPress?: () => void;
  width: number;
}) {
  const { isSaved, toggleSave } = useLibraryVisual();
  const { theme, effectiveAppearanceThemeId, advancedAppearanceChoices } = useOrionTheme();
  const adaptive = usesContrastSafePresentation(theme.id, effectiveAppearanceThemeId,
    advancedAppearanceChoices?.custom.dark.rendering);
  const arctic = theme.id === 'arctic-blue';
  const mediaForeground = adaptive ? '#FFFFFF' : theme.onAccent;
  const mediaGlass = adaptive ? 'rgba(0,0,0,0.80)' : theme.mediaScrim;
  const SecondarySurface = arctic ? View : BlurView;
  const secondarySurfaceProps = arctic ? {} : { intensity: 80, tint: 'dark' as const };
  const [focusedAction, setFocusedAction] = useState<'list' | 'info' | null>(null);
  const secondaryButtonStyle = ({ pressed }: { pressed: boolean }) => [
    styles.infoButton,
    arctic && { backgroundColor: theme.surface },
    pressed && pressedStyle,
    pressed && arctic && styles.arcticSecondaryPressed,
  ];
  const secondaryForeground = arctic ? theme.text : mediaForeground;
  const pressedStyle = adaptive ? [styles.pressed, styles.adaptivePressed] : styles.pressed;
  const isMovie = item.media_type === 'movie' || !item.name;
  const title = isMovie ? item.title : item.name;
  const backdrop = imgUrl(item.backdrop_path, 'original');
  const saved = isSaved(item);

  return (
    <View style={[styles.slideContainer, { width }]}>
      <Pressable style={{ flex: 1 }} onPress={onPress}>
        <ImageBackground
          source={{ uri: backdrop || undefined }}
          style={styles.image}
          imageStyle={{ resizeMode: 'cover' }}
        >
          {/* A restrained readability veil keeps the artwork visible in every theme. */}
          <LinearGradient
            colors={['rgba(0,0,0,0.20)', 'transparent']}
            style={StyleSheet.absoluteFill}
          />
          
          {/* Left-to-Right vignette */}
          <LinearGradient
            colors={arctic
              ? ['rgba(0,0,0,0.18)', 'rgba(0,0,0,0.07)', 'transparent']
              : ['rgba(0,0,0,0.52)', 'rgba(0,0,0,0.18)', 'transparent']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={StyleSheet.absoluteFill}
          />

          {/* Bottom Blur Strip */}
          {!arctic && <BlurView intensity={18} tint="dark" style={styles.bottomBlurEdge} />}

          {/* Bottom-to-Top heavy fade */}
          <LinearGradient
            colors={arctic
              ? ['transparent', 'transparent', `${theme.background}30`, theme.background]
              : ['transparent', 'rgba(0,0,0,0.12)', 'rgba(0,0,0,0.48)', theme.background]}
            locations={[0, 0.42, 0.78, 1]}
            style={styles.bottomGradient}
          />

          <View style={styles.content}>
            {arctic ? (
              <View pointerEvents="none" style={styles.artworkContrast}>
                <LinearGradient colors={['rgba(0,0,0,0)', ARCTIC_ARTWORK_TINT]} style={styles.artworkFadeIn} />
                <View style={styles.artworkTint} />
                <LinearGradient colors={[ARCTIC_ARTWORK_TINT, 'rgba(0,0,0,0)']} style={styles.artworkFadeOut} />
              </View>
            ) : adaptive && <View pointerEvents="none" style={styles.adaptiveScrim} />}
            <Text style={[styles.tag, { color: adaptive ? mediaForeground : theme.accent }]}>
              SPOTLIGHT · {isMovie ? 'MOVIE' : 'SERIES'}
            </Text>
            
            <Text style={[styles.title, { color: mediaForeground }]} numberOfLines={arctic ? 2 : 1}>
              {title}
            </Text>
            
            <View style={styles.metaRow}>
              {!!item.vote_average && (
                <View style={styles.ratingBadge}>
                  <Ionicons name="star" size={12} color={semantic.warning} />
                  <Text style={[styles.metaText, { color: mediaForeground }]}>{item.vote_average.toFixed(1)}</Text>
                </View>
              )}
              <Text style={[styles.metaText, { color: mediaForeground }]}>
                {item.release_date ? item.release_date.slice(0, 4) : item.first_air_date?.slice(0, 4)}
              </Text>
            </View>

            <Text style={[styles.overview, arctic && styles.arcticOverview, { color: mediaForeground }]} numberOfLines={2}>
              {item.overview}
            </Text>

            <View style={[styles.buttonRow, arctic && styles.arcticButtonRow]}>
              <Pressable onPress={onPlay} style={({ pressed }) => [styles.playWrapper, pressed && pressedStyle]}>
                <View style={[styles.playButtonGlow, { backgroundColor: theme.accent }]} />
                <View style={[styles.playButton, arctic && styles.arcticPlayBoundary, { backgroundColor: theme.accent }]}>
                  <Ionicons name="play" size={15} color={theme.onAccent} />
                  <Text style={[styles.playText, { color: theme.onAccent }]}>Play</Text>
                </View>
              </Pressable>
              
              <Pressable
                accessibilityRole={arctic ? 'button' : undefined}
                style={secondaryButtonStyle}
                onFocus={arctic ? () => setFocusedAction('list') : undefined}
                onBlur={arctic ? () => setFocusedAction(current => current === 'list' ? null : current) : undefined}
                onPress={(e) => { e.stopPropagation(); toggleSave(item); }}
              >
                <SecondarySurface {...secondarySurfaceProps} style={[styles.blurButton, !arctic && { backgroundColor: mediaGlass }]}>
                  <Ionicons name={saved ? "checkmark" : "add"} size={18} color={secondaryForeground} />
                  <Text style={[styles.infoText, { color: secondaryForeground }]}>{saved ? "In My List" : "My List"}</Text>
                </SecondarySurface>
                {arctic && focusedAction === 'list' && (
                  <View pointerEvents="none" accessible={false} style={[styles.secondaryFocus, { borderColor: theme.accent }]} />
                )}
              </Pressable>

              <Pressable
                accessibilityRole={arctic ? 'button' : undefined}
                style={secondaryButtonStyle}
                onFocus={arctic ? () => setFocusedAction('info') : undefined}
                onBlur={arctic ? () => setFocusedAction(current => current === 'info' ? null : current) : undefined}
                onPress={(e) => { e.stopPropagation(); onInfo?.(); }}
              >
                <SecondarySurface {...secondarySurfaceProps} style={[styles.blurButton, !arctic && { backgroundColor: mediaGlass }]}>
                  <Ionicons name="information-circle-outline" size={18} color={secondaryForeground} />
                  <Text style={[styles.infoText, { color: secondaryForeground }]}>More Info</Text>
                </SecondarySurface>
                {arctic && focusedAction === 'info' && (
                  <View pointerEvents="none" accessible={false} style={[styles.secondaryFocus, { borderColor: theme.accent }]} />
                )}
              </Pressable>
            </View>
          </View>
        </ImageBackground>
      </Pressable>
    </View>
  );
}

export function HeroBillboard({ items, onPlay, onInfo, onPress }: HeroBillboardProps) {
  const { theme, preferences, systemReducedMotion } = useOrionTheme();
  const motion = resolveMotionPolicy(preferences?.reducedMotion === true, systemReducedMotion);
  const pathname = usePathname();
  const [appState, setAppState] = useState(AppState.currentState);
  const heroActive = (pathname === '/' || pathname === '/index') && appState === 'active';
  const { width: windowWidth, height: windowHeight, fontScale = 1 } = useWindowDimensions();
  const isPhoneLandscape = windowWidth > windowHeight && Math.min(windowWidth, windowHeight) < 600;
  const baseHeight = isPhoneLandscape ? Math.max(240, Math.min(300, windowHeight - 24)) : 380;
  const heroHeight = theme.id === 'arctic-blue' ? baseHeight + Math.max(0, fontScale - 1) * 185 : baseHeight;
  const spotlightItems = useMemo(() => items.slice(0, 5), [items]);
  const baseCount = spotlightItems.length;

  // Duplicate items 20 times for infinite forward looping
  const loopItems = useMemo(() => {
    if (baseCount === 0) return [];
    return Array.from({ length: 20 }).flatMap((_, loopIdx) =>
      spotlightItems.map((item, itemIdx) => ({
        ...item,
        uniqueKey: `loop_${loopIdx}_${item.id}_${itemIdx}`,
      }))
    );
  }, [spotlightItems, baseCount]);

  const initialIndex = baseCount * 5; // Start in middle set
  const flatIndexRef = useRef(initialIndex);
  const [activeDotIndex, setActiveDotIndex] = useState(0);
  const [containerWidth, setContainerWidth] = useState(SCREEN_WIDTH);
  const flatListRef = useRef<FlatList>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', setAppState);
    return () => subscription.remove();
  }, []);

  // Smooth continuous forward auto-rotation
  const startTimer = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (baseCount <= 1 || loopItems.length === 0 || motion.reduceMotion || !heroActive) return;

    timerRef.current = setInterval(() => {
      let nextIndex = flatIndexRef.current + 1;
      const maxIndex = loopItems.length - 1;

      if (nextIndex > maxIndex - baseCount) {
        // Reset to middle set boundary seamlessly
        const realIndex = nextIndex % baseCount;
        nextIndex = baseCount * 5 + realIndex;
        flatListRef.current?.scrollToIndex({ index: nextIndex, animated: false });
      } else {
        flatListRef.current?.scrollToIndex({ index: nextIndex, animated: true });
      }

      flatIndexRef.current = nextIndex;
      setActiveDotIndex(nextIndex % baseCount);
    }, AUTO_ROTATE_INTERVAL);
  }, [baseCount, heroActive, loopItems.length, motion.reduceMotion]);

  useEffect(() => {
    startTimer();
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [startTimer]);

  const handleMomentumScrollEnd = (e: any) => {
    const offsetX = e.nativeEvent.contentOffset.x;
    const width = containerWidth || SCREEN_WIDTH;
    const rawIndex = Math.round(offsetX / width);

    flatIndexRef.current = rawIndex;
    const realIndex = rawIndex % baseCount;
    setActiveDotIndex(realIndex);

    // If near the dataset boundaries, silently reset to middle set without animation
    if (rawIndex < baseCount * 2 || rawIndex > baseCount * 15) {
      const resetIndex = baseCount * 5 + realIndex;
      flatIndexRef.current = resetIndex;
      flatListRef.current?.scrollToIndex({ index: resetIndex, animated: false });
    }

    startTimer();
  };

  const handleScrollBeginDrag = () => {
    if (timerRef.current) clearInterval(timerRef.current);
  };

  if (spotlightItems.length === 0) return null;

  return (
    <View
      style={[styles.container, { height: heroHeight }]}
      onLayout={(e) => setContainerWidth(e.nativeEvent.layout.width)}
    >
      <FlatList
        ref={flatListRef}
        data={loopItems}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        initialScrollIndex={initialIndex}
        initialNumToRender={3}
        maxToRenderPerBatch={3}
        windowSize={5}
        keyExtractor={(item) => item.uniqueKey}
        onMomentumScrollEnd={handleMomentumScrollEnd}
        onScrollBeginDrag={handleScrollBeginDrag}
        getItemLayout={(_, index) => ({
          length: containerWidth,
          offset: containerWidth * index,
          index,
        })}
        renderItem={({ item }) => (
          <HeroSlide
            item={item}
            width={containerWidth}
            onPlay={() => onPlay?.(item)}
            onInfo={() => onInfo?.(item)}
            onPress={() => onPress?.(item)}
          />
        )}
      />

      {/* Pagination Dots */}
      {baseCount > 1 && (
        <View style={styles.pagination}>
          {spotlightItems.map((_, i) => (
            <View
              key={i}
              style={[
                styles.dot,
                { backgroundColor: theme.border },
                i === activeDotIndex && [styles.dotActive, { backgroundColor: theme.accent, shadowColor: theme.accent }],
              ]}
            />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    height: 380,
    width: '100%',
    marginBottom: spacing[2],
  },
  slideContainer: {
    height: '100%',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  bottomGradient: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'flex-end',
  },
  content: {
    position: 'absolute',
    bottom: 24,
    left: 18,
    right: 18,
    zIndex: 10,
  },
  artworkContrast: { ...StyleSheet.absoluteFill, left: -18, right: -18 },
  artworkFadeIn: { position: 'absolute', left: 0, right: 0, top: -52, height: 52 },
  artworkTint: { ...StyleSheet.absoluteFill, backgroundColor: ARCTIC_ARTWORK_TINT },
  artworkFadeOut: { position: 'absolute', left: 0, right: 0, bottom: -24, height: 24 },
  arcticOverview: { maxHeight: undefined, opacity: 0.9 },
  arcticButtonRow: { flexWrap: 'wrap' },
  arcticPlayBoundary: { borderWidth: 1, borderColor: '#D1D5DB' },
  adaptiveScrim: {
    position: 'absolute',
    top: -8,
    left: -8,
    right: -8,
    bottom: -8,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.72)',
  },
  tag: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.2,
    marginBottom: 4,
  },
  title: {
    fontSize: 28,
    fontFamily: fontFamilies.display,
    fontWeight: '900',
    letterSpacing: -0.5,
    marginBottom: 6,
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  ratingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: 'rgba(0,0,0,0.5)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  metaText: {
    fontSize: 11,
    fontFamily: fontFamilies.heading,
    fontWeight: '700',
  },
  overview: {
    opacity: 0.78,
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 14,
    maxHeight: 32,
  },
  buttonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  playWrapper: {
    position: 'relative',
  },
  playButtonGlow: {
    position: 'absolute',
    top: 2,
    left: 4,
    right: 4,
    bottom: 0,
    borderRadius: 8,
    opacity: 0.6,
  },
  playButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 8,
  },
  playText: {
    fontSize: 12,
    fontFamily: fontFamilies.heading,
    fontWeight: '800',
  },
  infoButton: {
    borderRadius: 8,
    overflow: 'hidden',
  },
  arcticSecondaryPressed: { backgroundColor: '#DDE6F1' },
  secondaryFocus: { ...StyleSheet.absoluteFill, borderRadius: 8, borderWidth: 2 },
  blurButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  infoText: {
    fontSize: 12,
    fontFamily: fontFamilies.heading,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.8,
    transform: [{ scale: 0.98 }],
  },
  adaptivePressed: { opacity: 1 },
  bottomBlurEdge: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 120,
  },
  pagination: {
    position: 'absolute',
    bottom: 12,
    right: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    zIndex: 20,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  dotActive: {
    width: 18,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 6,
  },
});
