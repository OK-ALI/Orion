import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useOrionTheme } from '../../context/ThemeContext';
import { libraryOperationCopy, type LibraryOperationStage } from '../account/accountRetirementDiagnostics';

export function LibraryOperationProgress({ stage }: { stage: LibraryOperationStage }) {
  const { theme } = useOrionTheme();
  return <View style={styles.row}>
    <ActivityIndicator size="small" color={theme.accent} />
    <Text accessibilityLiveRegion="polite" style={[styles.text,{color:theme.text}]}>{libraryOperationCopy[stage]}</Text>
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection:'row',alignItems:'center',gap:10,minHeight:36 },
  text: { flex:1,fontSize:14,lineHeight:20 },
});
