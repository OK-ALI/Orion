import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../../components/TouchFeedbackControls';
import { Ionicons } from '@expo/vector-icons';
import { fontSizes, spacing } from '@orion/shared/tokens';
import { useOrionLibraryProfile } from '../account/LibraryProfileContext';
import { useOrionAccount } from '../../context/AccountContext';
import { useOrionTheme } from '../../context/ThemeContext';
import { useResponsiveLayout } from '../../services/responsive';
import {
  getGoogleDriveCloudFailureCode,
  getGoogleDriveStorageQuota,
  type GoogleDriveStorageQuota,
} from '../account/googleDriveCloudProfileStore';

type StorageState =
  | { phase: 'loading' }
  | { phase: 'ready'; quota: GoogleDriveStorageQuota; admission: () => boolean }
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
  const libraryProfile = useOrionLibraryProfile();
  const { state: accountState } = useOrionAccount();
  const account = accountState.profile;
  const { isAdmissionOpen, profileId } = libraryProfile;
  const { layout, fontScale } = useResponsiveLayout();
  const compact = layout === 'compact-phone' || fontScale > 1.15;
  const requestId = useRef(0);
  const [showInfo, setShowInfo] = useState(false);
  const [state, setState] = useState<StorageState>({ phase: 'loading' });

  const refresh = useCallback(async () => {
    const canProceed = () => account?.email === accountEmail && account.accountId === profileId && isAdmissionOpen();
    if (!canProceed()) return;
    const currentRequest = requestId.current + 1;
    requestId.current = currentRequest;
    setState({ phase: 'loading' });
    try {
      const quota = await getGoogleDriveStorageQuota(accountEmail);
      if (requestId.current !== currentRequest || !canProceed()) return;
      setState({ phase: 'ready', quota, admission: isAdmissionOpen });
    } catch (error) {
      if (requestId.current !== currentRequest || !canProceed()) return;
      const code = getGoogleDriveCloudFailureCode(error);
      const message = code === 'GOOGLE_DRIVE_REAUTH_REQUIRED'
        ? 'Reconnect Orion Cloud to check Google storage. Your local library has not been changed.'
        : code === 'GOOGLE_DRIVE_PROFILE_STORAGE_QUOTA_EXCEEDED'
          ? 'Google storage is full. Cloud sync may be unable to save changes until space is available.'
          : 'Google storage details could not be loaded. Your local library and sync settings have not been changed.';
      setState({ phase: 'error', message });
    }
  }, [accountEmail, account?.email, account?.accountId, profileId, isAdmissionOpen]);

  useEffect(() => {
    void refresh();
    return () => {
      requestId.current += 1;
    };
  }, [refresh]);

  const loading = state.phase === 'loading';
  const quota = state.phase === 'ready' && state.admission === isAdmissionOpen && isAdmissionOpen() && account?.email === accountEmail && account.accountId === profileId ? state.quota : null;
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
    <View style={[styles.panel, { borderTopColor: theme.border }]}>
      <View style={[styles.header, compact && styles.headerCompact]}>
        <View style={styles.copy}>
          <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>Google Account Storage</Text>
        </View>
        <View style={styles.tools}>
          <Pressable accessibilityRole="button" accessibilityLabel="About Google account storage"
            accessibilityState={{ expanded: showInfo }} onPress={() => setShowInfo(open => !open)}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
            <Ionicons name="information-circle-outline" size={20} color={theme.textSecondary} />
          </Pressable>
          <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh Google storage details"
          accessibilityState={{ disabled: loading, busy: loading }}
          disabled={loading}
          onPress={() => void refresh()}
          style={({ pressed }) => [
            styles.iconButton,
            pressed && !loading && styles.pressed,
            loading && styles.disabled,
          ]}
        >
          {loading
            ? <ActivityIndicator size="small" color={theme.textSecondary} />
            : <Ionicons name="refresh-outline" size={17} color={theme.textSecondary} />}
          </Pressable>
        </View>
      </View>
      {showInfo && <Text accessibilityLiveRegion="polite" style={[styles.supportingText, { color: theme.textSecondary }]}>
        Storage is shared across Google services. Workspace accounts may use storage shared by their organization.
      </Text>}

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
  panel: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: spacing[3], gap: spacing[2] },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[3] },
  headerCompact: { alignItems: 'flex-start', flexWrap: 'wrap' },
  copy: { flex: 1, minWidth: 0 },
  title: { fontSize: fontSizes.sm, fontWeight: '800' },
  tools: { flexDirection: 'row', alignItems: 'center' },
  iconButton: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  loadingRow: { minHeight: 28, justifyContent: 'center' },
  supportingText: { fontSize: fontSizes.xs, lineHeight: 18 },
  errorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2] },
  flexText: { flex: 1, minWidth: 0 },
  usageRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing[2] },
  usageRowCompact: { flexDirection: 'column', alignItems: 'flex-start' },
  usageValue: { fontSize: fontSizes.lg, fontWeight: '800' },
  usageLimit: { fontSize: fontSizes.xs, fontWeight: '600' },
  progressTrack: { height: 4, borderRadius: 2, overflow: 'hidden', width: '100%' },
  progressFill: { height: '100%', borderRadius: 4 },
  statusMessage: { fontSize: fontSizes.xs, lineHeight: 18 },
  pressed: { opacity: 0.72, transform: [{ scale: 0.985 }] },
  disabled: { opacity: 0.65 },
});
