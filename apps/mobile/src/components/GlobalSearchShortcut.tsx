import { useEffect, useRef, useState } from 'react';
import { Animated, Keyboard, StyleSheet, View } from 'react-native';
import { Pressable } from './TouchFeedbackControls';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useOrionTheme } from '../context/ThemeContext';
import { usesContrastSafePresentation } from '../features/appearance/appearanceStudioContrast';
import { resolveMotionPolicy } from '../services/motionPolicy';
import { useNetworkStatus } from '../context/NetworkContext';
import { subscribeLibrarySelectionToolbar } from '../features/library/libraryExchangeRequest';

/**
 * A single app-level express lane into Discover search.
 * Native Modals naturally render above this layer, and playback routes opt out
 * entirely so Orion never places browsing chrome over the streaming surface.
 */
export function GlobalSearchShortcut() {
  const router = useRouter();
  const pathname = usePathname();
  const network = useNetworkStatus();
  const insets = useSafeAreaInsets();
  const { theme, preferences, systemReducedMotion, effectiveAppearanceThemeId, advancedAppearanceChoices } = useOrionTheme();
  const adaptive = usesContrastSafePresentation(theme.id, effectiveAppearanceThemeId,
    advancedAppearanceChoices?.custom.dark.rendering);
  const motion = resolveMotionPolicy(preferences?.reducedMotion === true, systemReducedMotion);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const scale = useRef(new Animated.Value(1)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const [toolbarHeight,setToolbarHeight]=useState(0);
  const lift=useRef(new Animated.Value(0)).current;
  const libraryRoute=pathname==='/library';
  useEffect(()=>subscribeLibrarySelectionToolbar(setToolbarHeight),[]);
  useEffect(()=>{
    if(!libraryRoute){lift.setValue(0);return;}
    const animation=Animated.timing(lift,{toValue:toolbarHeight>0?-(toolbarHeight+16):0,duration:motion.reduceMotion?0:180,useNativeDriver:true});
    animation.start();return()=>animation.stop();
  },[libraryRoute,toolbarHeight,lift,motion.reduceMotion]);

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  const streaming = pathname.startsWith('/player');
  // Discover search is remote-only; local Library/Downloads keep their own actions.
  if (streaming || keyboardVisible || !network.remoteReady) return null;

  const openSearch = () => {
    const request = String(Date.now());
    const navigate = () => {
      if (pathname === '/discover') {
        router.setParams({ focusSearch: request });
      } else {
        router.push({ pathname: '/discover', params: { focusSearch: request } } as any);
      }
      scale.setValue(1);
      opacity.setValue(1);
    };

    if (motion.reduceMotion) {
      navigate();
      return;
    }

    Animated.parallel([
      Animated.timing(scale, { toValue: 0.88, duration: 105, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 0.42, duration: 105, useNativeDriver: true }),
    ]).start(navigate);
  };

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.layer,
        { right: Math.max(insets.right, 12) + 14, bottom: Math.max(insets.bottom, 8) + 18 },
      ]}
    >
      <Animated.View style={{ transform: libraryRoute ? [{ translateY:lift },{ scale }] : [{ scale }], opacity }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Search Orion"
          accessibilityHint="Opens Discover and focuses search"
          hitSlop={4}
          onPress={openSearch}
          style={({ pressed }) => [
            styles.button,
            {
              borderColor: theme.border,
              shadowColor: theme.dark ? '#000000' : theme.accent,
            },
            pressed && styles.pressed,
            adaptive && { backgroundColor: theme.surface, opacity: 1 },
          ]}
        >
          {adaptive ? (
            <View pointerEvents="none" style={styles.glassInner}>
              <Ionicons name="search" size={20} color={theme.accent} />
            </View>
          ) : (
            <BlurView
              intensity={78}
              tint={theme.dark ? 'dark' : 'light'}
              pointerEvents="none"
              style={styles.glassInner}
            >
              <View
                style={[
                  styles.glassWash,
                  { backgroundColor: theme.dark ? 'rgba(5, 7, 12, 0.34)' : 'rgba(255, 255, 255, 0.30)' },
                ]}
              />
              <View
                style={[
                  styles.accentHalo,
                  { backgroundColor: theme.accentSoft, opacity: theme.dark ? 0.34 : 0.22 },
                ]}
              />
              <Ionicons name="search" size={20} color={theme.accent} />
            </BlurView>
          )}
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: {
    position: 'absolute',
    zIndex: 9000,
    elevation: 18,
  },
  button: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 1,
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.24,
    shadowRadius: 14,
  },
  glassInner: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  glassWash: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  accentHalo: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  pressed: {
    transform: [{ scale: 0.96 }],
    opacity: 0.82,
  },
});
