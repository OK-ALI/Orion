import { Platform, StyleSheet, View } from 'react-native';
import type { MobileThemeTokens } from '../context/ThemeContext';

export function usesInheritedArcticModalStatusBar(themeId: MobileThemeTokens['id']): boolean {
  return themeId === 'arctic-blue' && Platform.OS === 'android';
}

export function ArcticModalScrim() {
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.10)' }]}
    />
  );
}
