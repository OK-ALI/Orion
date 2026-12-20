import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../../components/TouchFeedbackControls';
import { Ionicons } from '@expo/vector-icons';
import { OrionDialog } from '../../components/OrionDialog';
import { useOrionTheme } from '../../context/ThemeContext';
import { useOrionAccount } from '../../context/AccountContext';
import { useOrionLibraryProfile } from '../account/LibraryProfileContext';
import { mmkvStorageAdapter } from '../../services/storageAdapter';
import { decorativePresentationBorder, studioReadableForeground } from '../appearance/appearanceStudioContrast';
import { LIBRARY_TRANSFER_DOMAINS, type LibraryTransferDomain, type LibraryTransferPlanV1, type LibraryTransferSnapshot, type LibraryPreservationCoverage } from '../library/libraryContinuityTransfer';
import { prepareLibrarySignOutV1, type LibrarySignOutPreparation } from '../library/librarySignOutPreparation';
import { LibraryOperationProgress } from './LibraryOperationProgress';
import type { LibraryOperationStage, ReportLibraryOperation } from '../account/accountRetirementDiagnostics';
import type { LibraryCloudDisconnectionResult } from '../library/libraryCloudDisconnection';

const LABELS: Record<LibraryTransferDomain, string> = {
  myList: 'My List', watched: 'Watched', viewingActivity: 'Viewing Activity',
};
const ICONS: Record<LibraryTransferDomain, keyof typeof Ionicons.glyphMap> = {
  myList: 'bookmark-outline', watched: 'checkmark-done-outline', viewingActivity: 'time-outline',
};
const DRIVE_STATUS_WAIT_MS = 8_000;
type DriveStatusWait = 'complete' | 'failed' | 'timed-out' | 'cancelled';

function collectionCounts(snapshot: LibraryTransferSnapshot, domain: LibraryTransferDomain): string {
  const count = (raw: string | null) => raw == null ? 0 : Object.keys(JSON.parse(raw)).length;
  if (domain === 'myList') return `${count(snapshot.saved)} titles`;
  if (domain === 'watched') return `${count(snapshot.watched)} records`;
  return `${count(snapshot.history)} history · ${count(snapshot.progress)} positions`;
}

export function LibrarySignOutDialog({ profileId, onDismiss, disconnectCloud }: {
  profileId: string;
  onDismiss: () => void;
  disconnectCloud?: (prepare: () => LibrarySignOutPreparation, report?: ReportLibraryOperation) => Promise<LibraryCloudDisconnectionResult>;
}) {
  const { theme } = useOrionTheme();
  const { signOut, getPendingDriveStatusCheck, getVerifiedStartupSession } = useOrionAccount();
  const libraryProfile = useOrionLibraryProfile();
  const [selected, setSelected] = useState<LibraryTransferDomain[]>([...LIBRARY_TRANSFER_DOMAINS]);
  const [coverage, setCoverage] = useState<LibraryPreservationCoverage | null>(null);
  const [coverageFailed, setCoverageFailed] = useState(false);
  const [review, setReview] = useState<LibraryTransferPlanV1 | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<LibraryOperationStage>('checking');
  const busyRef = useRef(false);
  const mountedRef = useRef(false);
  const cancelAccountWaitRef = useRef<(() => void) | null>(null);
  const [focused, setFocused] = useState<LibraryTransferDomain | null>(null);
  const { profileId: boundProfile, session, isAdmissionOpen, inspectPreservationCoverage } = libraryProfile;
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelAccountWaitRef.current?.();
    };
  }, []);
  useEffect(() => {
    if (disconnectCloud || busyRef.current || boundProfile !== profileId || !session || !isAdmissionOpen()) return;
    try {
      const current = inspectPreservationCoverage(profileId);
      if (!isAdmissionOpen()) return;
      setCoverage(current);
      setCoverageFailed(false);
    } catch {
      setCoverage(null);
      setCoverageFailed(true);
    }
  }, [boundProfile, disconnectCloud, isAdmissionOpen, inspectPreservationCoverage, profileId, session]);

  const remaining = LIBRARY_TRANSFER_DOMAINS.filter(domain => coverage?.[domain] !== 'preserved');
  const saveTargets = selected.filter(domain => remaining.includes(domain));
  const allPreserved = coverage !== null && remaining.length === 0;
  const coverageReady = Boolean(disconnectCloud) || coverage !== null;
  const dismiss = () => { if (!busyRef.current) onDismiss(); };
  const submit = async (save: boolean, approved: LibraryTransferPlanV1 | null = null) => {
    if (!mountedRef.current || boundProfile !== profileId || !isAdmissionOpen()) return;
    if (!coverageReady || busyRef.current || (save && saveTargets.length === 0 && !allPreserved)) return;
    busyRef.current = true; setBusy(true); setMessage(null); setStage('checking');
    try {
      const pending = disconnectCloud ? null : getPendingDriveStatusCheck(profileId);
      if (pending) {
        setStage('waiting-for-account-check');
        const outcome = await new Promise<DriveStatusWait>(resolve => {
          const finish = (result: DriveStatusWait) => {
            if (cancelAccountWaitRef.current !== cancel) return;
            clearTimeout(timer);
            cancelAccountWaitRef.current = null;
            resolve(result);
          };
          const cancel = () => finish('cancelled');
          const timer = setTimeout(() => finish('timed-out'), DRIVE_STATUS_WAIT_MS);
          cancelAccountWaitRef.current = cancel;
          void pending.then(() => finish('complete'), () => finish('failed'));
        });
        if (outcome === 'cancelled' || !mountedRef.current) return;
        let current = false;
        try { current = session?.profileId === profileId && getVerifiedStartupSession() === session && isAdmissionOpen(); }
        catch { /* The account is no longer verified. */ }
        if (!current) {
          setReview(null);
          setMessage('Your Google account or Library changed. Review the current collections before continuing.');
          return;
        }
        if (outcome !== 'complete') {
          setMessage(outcome === 'timed-out'
            ? 'The account check is taking longer than expected. Your review is still open. Try again.'
            : 'Orion couldn’t check the account. Your review is still open. Try again.');
          return;
        }
        setStage('checking');
      }
      const prepare = () => prepareLibrarySignOutV1(mmkvStorageAdapter, profileId, save ? saveTargets : [], approved, coverage ?? undefined, setStage);
      const result = disconnectCloud ? await disconnectCloud(prepare,setStage) : await signOut(profileId, prepare,setStage);
      if (!mountedRef.current) return;
      if (result.kind === 'review') {
        setReview(result.plan);
        if (result.stale) setMessage('The library changed. Review the current collections before continuing.');
      } else if (result.kind === 'coverage-changed') {
        setCoverage(result.coverage);
        setReview(null);
        setMessage('Your library changed. Review what is saved on this device before continuing.');
      } else if (result.kind === 'failed') {
        setMessage(result.message);
        if (!('reason' in result && result.reason === 'busy')) setReview(null);
      } else {
        onDismiss();
      }
    } catch {
      if (mountedRef.current) setMessage('Orion could not finish the request. Please check your account state before trying again.');
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };
  const conflicts = review?.conflicts ?? [];
  const signOutLabel = allPreserved ? 'Sign Out' : remaining.length === 1
    ? 'Save ' + LABELS[remaining[0]!] + ' & Sign Out' : 'Save & Sign Out';
  return <OrionDialog visible title={review ? 'Review local collections' : disconnectCloud ? 'Disconnect Orion Cloud?' : 'Signing out of Google?'}
    icon={disconnectCloud ? 'cloud-offline-outline' : 'log-out-outline'} allowWideActions accessibleReviewLayout themedCollectionLayout dismissible={!busy} onDismiss={dismiss}
    message={review
      ? conflicts.length
        ? 'Your device library differs. Review what will be replaced. Orion keeps a copy first.'
        : 'Your library changed. Review it again.'
      : disconnectCloud
        ? 'Choose what to keep on this device for use without Cloud sync. Your Google account remains connected, and your account library and Cloud data stay as they are.'
        : allPreserved
          ? 'All three collections are already saved on this device.'
          : 'Choose what else to save before signing out.'}
    actions={review ? [
      { label: 'Back', role: 'cancel', disabled: busy, onPress: () => { setReview(null); setMessage(null); } },
      { label: 'Cancel', role: 'secondary', disabled: busy, onPress: dismiss },
      { label: disconnectCloud ? (conflicts.length ? 'Replace & Disconnect' : 'Save & Disconnect') : (conflicts.length ? 'Replace & Sign Out' : 'Save & Sign Out'), role: conflicts.length ? 'destructive' : 'primary', disabled: busy, onPress: () => void submit(true, review) },
    ] : [
      { label: 'Cancel', role: 'cancel', disabled: busy, onPress: dismiss },
      ...(!allPreserved ? [{ label: disconnectCloud ? 'Disconnect Without Saving' : 'Sign Out Without Saving',
        role: 'secondary' as const, disabled: busy || !coverageReady, onPress: () => void submit(false) }] : []),
      { label: disconnectCloud ? 'Save & Disconnect' : signOutLabel, role: 'primary',
        disabled: busy || !coverageReady || (!allPreserved && saveTargets.length === 0), onPress: () => void submit(true) },
    ]}>
    <View style={styles.content}>
      {review ? <>
        {review.selected.map(domain => <View key={domain} style={styles.row}>
          <Ionicons name={ICONS[domain]} size={20} color={theme.textSecondary} />
          <View style={styles.copy}><Text style={[styles.label, { color: theme.text }]}>{LABELS[domain]}</Text>
          <Text style={[styles.detail, { color: theme.textSecondary }]}>{conflicts.includes(domain) ? 'Replace this collection in your device library' : 'Keep the account collection on this device'}</Text>
          <Text style={[styles.detail, { color: theme.textSecondary }]}>Account: {collectionCounts(review.source, domain)}</Text>
          <Text style={[styles.detail, { color: theme.textSecondary }]}>Local: {collectionCounts(review.destination, domain)}</Text></View>
        </View>)}
        <Text style={[styles.detail, { color: theme.textSecondary }]}>Go back to change your selection. Other collections and Cloud records stay unchanged.</Text>
      </> : !coverageReady ? <View style={styles.row} accessibilityLiveRegion="polite">
        {!coverageFailed && <ActivityIndicator color={theme.accent} />}
        <Text style={[styles.detail, { color: theme.textSecondary }]}>{coverageFailed
          ? 'Orion couldn’t check your local Library. Close this window and try again.'
          : 'Checking what’s saved on this device…'}</Text>
      </View> : <>
        {LIBRARY_TRANSFER_DOMAINS.map(domain => {
          const state = coverage?.[domain];
          if (state === 'preserved') return <View key={domain} style={styles.row}>
            <Ionicons name={ICONS[domain]} size={20} color={theme.textSecondary} />
            <Text style={[styles.label, styles.copy, { color: theme.text }]}>{LABELS[domain]}</Text>
            <Text style={[styles.detail, { color: theme.textSecondary }]}>Saved on this device</Text>
          </View>;
          const checked = saveTargets.includes(domain);
          return <Pressable key={domain} accessibilityRole="checkbox" accessibilityLabel={LABELS[domain]}
            accessibilityState={{ checked, disabled: busy }} disabled={busy}
            onFocus={() => setFocused(domain)} onBlur={() => setFocused(current => current === domain ? null : current)}
            onPress={() => setSelected(current => current.includes(domain) ? current.filter(d => d !== domain) : [...current, domain])}
            style={({ pressed }) => [styles.option, { backgroundColor: theme.surface, borderColor: focused === domain ? studioReadableForeground(theme.surface, theme.text, 3) : decorativePresentationBorder(theme) }, pressed && styles.pressed]}>
            <Ionicons name={ICONS[domain]} size={20} color={theme.textSecondary} />
            <View style={styles.copy}>
              <Text style={[styles.label, { color: theme.text }]}>{LABELS[domain]}</Text>
              {state === 'different' && <Text style={[styles.detail, { color: theme.textSecondary }]}>Local copy differs</Text>}
            </View>
            <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={24} color={checked ? studioReadableForeground(theme.surface, theme.accent, 3) : theme.textSecondary} />
          </Pressable>;
        })}
        {!allPreserved && <Text style={[styles.detail, { color: theme.textSecondary }]}>{disconnectCloud
          ? 'Includes changes not yet synced. New activity stays with your account. Without saving, your separate device library stays unchanged; your active account collections remain available.'
          : remaining.length === 1
            ? 'If you continue without saving, the account copy of ' + LABELS[remaining[0]!] + ' stays with your account and won’t be added to your local Library.'
            : 'Collections you skip stay with your account. Your local Library keeps its existing records.'}</Text>}
      </>}
      {!disconnectCloud && <Text style={[styles.detail, { color: theme.textSecondary }]}>
        Signing out disconnects your Google account, stops Orion Cloud synchronization on this device, and switches to your independent Local Profile. Your device library stays available, and your Cloud data stays with your account.
      </Text>}
      {busy && <LibraryOperationProgress stage={stage} />}
      {!!message && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.detail, { color: theme.text }]}>{message}</Text>}
    </View>
  </OrionDialog>;
}
const styles = StyleSheet.create({
  content: { marginTop: 14, gap: 8 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, minHeight: 48, borderWidth: 1, borderRadius: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 5 },
  copy: { flex: 1, flexShrink: 1 },
  label: { fontSize: 15, lineHeight: 21, fontWeight: '700' },
  detail: { fontSize: 13, lineHeight: 19 },
  pressed: { opacity: 0.8 },
});
