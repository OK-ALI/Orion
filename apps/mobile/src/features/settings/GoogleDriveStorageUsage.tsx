import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { fontSizes, radii, spacing } from '@orion/shared/tokens';
import { useOrionTheme } from '../../context/ThemeContext';
import { useResponsiveLayout } from '../../services/responsive';
import {
  getGoogleDriveCloudFailureCode,
  getGoogleDriveStorageQuota,
  type GoogleDriveStorageQuota,
} from '../account/googleDriveCloudProfileStore';

type StorageState =
  | { phase: 'loading' }
  | { phase: 'ready'; quota: GoogleDriveStorageQuota }
  | { phase: 'error'; message: string };

function formatStorageBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || value >= 10 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

export function GoogleDriveStorageUsage({ accountEmail }: { accountEmail: string }) {
  const { theme } = useOrionTheme();
  const { layout, fontScale } = useResponsiveLayout();
  const compact = layout === 'compact-phone' || fontScale > 1.15;
  const requestId = useRef(0);
  const [state, setState] = useState<StorageState>({ phase: 'loading' });

  const refresh = useCallback(async () => {
    const currentRequest = requestId.current + 1;
    requestId.current = currentRequest;
    setState({ phase: 'loading' });
    try {
      const quota = await getGoogleDriveStorageQuota(accountEmail);
      if (requestId.current !== currentRequest) return;
      setState({ phase: 'ready', quota });
    } catch (error) {
      if (requestId.current !== currentRequest) return;
      const code = getGoogleDriveCloudFailureCode(error);
      const message = code === 'GOOGLE_DRIVE_REAUTH_REQUIRED'
        ? 'Reconnect Orion Cloud to check Google storage. Your local library has not been changed.'
        : code === 'GOOGLE_DRIVE_PROFILE_STORAGE_QUOTA_EXCEEDED'
          ? 'Google storage is full. Cloud sync may be unable to save changes until space is available.'
          : 'Google storage details could not be loaded. Your local library and sync settings have not been changed.';
      setState({ phase: 'error', message });
    }
  }, [accountEmail]);

  useEffect(() => {
    void refresh();
    return () => {
      requestId.current += 1;
    };
  }, [refresh]);

  const loading = state.phase === 'loading';
  const quota = state.phase === 'ready' ? state.quota : null;
  const hasLimit = quota?.limitBytes != null && quota.limitBytes > 0;
  const percent = quota && hasLimit
    ? Math.max(0, Math.min(100, (quota.usageBytes / quota.limitBytes!) * 100))
    : null;
  const full = percent != null && quota != null && quota.usageBytes >= (quota.limitBytes ?? Number.MAX_SAFE_INTEGER);
  const nearLimit = percent != null && percent >= 80;
  const critical = percent != null && percent >= 95;
  const meterColor = full ? theme.danger : nearLimit ? theme.warning : theme.accent;
  const statusMessage = full
    ? 'Google storage limit reached. Cloud sync may not be able to save changes.'
    : critical
      ? 'Google storage is almost full.'
      : nearLimit
        ? 'Google storage is getting close to its limit.'
        : quota && hasLimit
          ? `${formatStorageBytes(Math.max(0, quota.limitBytes! - quota.usageBytes))} available.`
          : quota
            ? 'This Google account has no fixed storage limit.'
            : null;

  return (
    <View style={[styles.card, { backgroundColor: theme.elevated, borderColor: theme.border }]}>
      <View style={[styles.header, compact && styles.headerCompact]}>
        <View style={styles.copy}>
          <Text style={[styles.title, { color: theme.text }]}>Google storage</Text>
          <Text style={[styles.description, { color: theme.textSecondary }]}>Shared across Google services. Workspace accounts may use organization-wide storage.</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh Google storage details"
          accessibilityState={{ disabled: loading, busy: loading }}
          disabled={loading}
          onPress={() => void refresh()}
          hitSlop={6}
          style={({ pressed }) => [
            styles.refreshButton,
            { borderColor: theme.border, backgroundColor: theme.surfaceHover },
            pressed && !loading && styles.pressed,
            loading && styles.disabled,
          ]}
        >
          {loading
            ? <ActivityIndicator size="small" color={theme.textSecondary} />
            : <Ionicons name="refresh-outline" size={17} color={theme.textSecondary} />}
          <Text style={[styles.refreshText, { color: theme.textSecondary }]}>{loading ? 'Loading' : 'Refresh'}</Text>
        </Pressable>
      </View>

      {loading && (
        <View style={styles.loadingRow}>
          <Text style={[styles.supportingText, { color: theme.textMuted }]}>Checking your Google account storage…</Text>
        </View>
      )}

      {state.phase === 'error' && (
        <View style={styles.errorRow}>
          <Ionicons name="alert-circle-outline" size={18} color={theme.warning} />
          <Text accessibilityRole="alert" style={[styles.supportingText, styles.flexText, { color: theme.textSecondary }]}>
            {state.message}
          </Text>
        </View>
      )}

      {quota && (
        <>
          <View style={[styles.usageRow, compact && styles.usageRowCompact]}>
            <Text style={[styles.usageValue, { color: theme.text }]}>
              {formatStorageBytes(quota.usageBytes)} used
            </Text>
            <Text style={[styles.usageLimit, { color: theme.textSecondary }]}>
              {hasLimit ? `of ${formatStorageBytes(quota.limitBytes!)}` : 'Unlimited storage'}
            </Text>
          </View>
          {percent != null && (
            <View
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel="Google account storage usage"
              accessibilityValue={{ min: 0, max: 100, now: Math.round(percent) }}
              style={[styles.progressTrack, { backgroundColor: theme.surfaceHover }]}
            >
              <View style={[styles.progressFill, { width: `${percent}%`, backgroundColor: meterColor }]} />
            </View>
          )}
          {statusMessage && (
            <Text
              accessibilityLiveRegion={nearLimit ? 'polite' : 'none'}
              style={[styles.statusMessage, { color: full ? theme.danger : nearLimit ? theme.warning : theme.textMuted }]}
            >
              {statusMessage}
            </Text>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: radii.lg, padding: spacing[3], gap: spacing[2] },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[3] },
  headerCompact: { alignItems: 'flex-start', flexWrap: 'wrap' },
  copy: { flex: 1, minWidth: 0 },
  title: { fontSize: fontSizes.sm, fontWeight: '800' },
  description: { marginTop: 3, fontSize: fontSizes.xs, lineHeight: 17 },
  refreshButton: { minHeight: 44, minWidth: 44, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing[3], flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing[2] },
  refreshText: { fontSize: fontSizes.xs, fontWeight: '700' },
  loadingRow: { minHeight: 28, justifyContent: 'center' },
  supportingText: { fontSize: fontSizes.xs, lineHeight: 18 },
  errorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2] },
  flexText: { flex: 1, minWidth: 0 },
  usageRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing[2] },
  usageRowCompact: { flexDirection: 'column', alignItems: 'flex-start' },
  usageValue: { fontSize: fontSizes.md, fontWeight: '800' },
  usageLimit: { fontSize: fontSizes.xs, fontWeight: '600' },
  progressTrack: { height: 8, borderRadius: 4, overflow: 'hidden', width: '100%' },
  progressFill: { height: '100%', borderRadius: 4 },
  statusMessage: { fontSize: fontSizes.xs, lineHeight: 18 },
  pressed: { opacity: 0.72, transform: [{ scale: 0.985 }] },
  disabled: { opacity: 0.65 },
});
