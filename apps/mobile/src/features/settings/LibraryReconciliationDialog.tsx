import type { LibraryOperationStage } from '../account/accountRetirementDiagnostics';
import { LibraryOperationProgress } from './LibraryOperationProgress';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../../components/TouchFeedbackControls';
import { Ionicons } from '@expo/vector-icons';
import { OrionDialog } from '../../components/OrionDialog';
import { useOrionTheme } from '../../context/ThemeContext';
import type { LocalOnlyActivityCountsV1 } from '../library/libraryReconciliationLocal';
import { decorativePresentationBorder, studioReadableForeground } from '../appearance/appearanceStudioContrast';
import {
  planPortableLibraryReconciliationV1,
  type ReconciliationChoice, type ReconciliationConflictV1, type ReconciliationCounts, type ReconciliationInputV1,
  type ReconciliationPlanV1,
} from '../../../../../packages/shared/src/types/portableLibraryReconciliation';

type ReviewChoice = Exclude<ReconciliationChoice, 'cancel'>;
const OPTIONS = [
  { choice: 'merge', title: 'Merge Libraries', detail: 'Bring together saved titles and viewing activity from your libraries. Some differences may need your attention.' },
  { choice: 'merge-with-device-removals', title: 'Merge and apply device removals', detail: 'After separate confirmation, remove verified device deletions from Account and Cloud.' },
  { choice: 'replace-local-with-cloud', title: 'Use Cloud Library', detail: 'Replace the active account library on this device with the Cloud library. Keep the independent device library and Cloud source unchanged.' },
  { choice: 'replace-cloud-with-local', title: 'Use Device Library', detail: 'Use the independent device library as the source. Replace Cloud and the active account library on this device.' },
] as const satisfies readonly { choice: ReviewChoice; title: string; detail: string }[];
const COLLECTIONS = [
  ['myList', 'My List'], ['watched', 'Watched'], ['history', 'Viewing Activity — history'], ['progress', 'Viewing Activity — playback positions'],
] as const;
const SOURCE_LABELS = { local: 'Independent device library', cached: 'Account library on this device', cloud: 'Cloud library' } as const;
const SOURCES = ['local', 'cached', 'cloud'] as const;

type Planned = Extract<ReconciliationPlanV1, { state: 'planned' }>;
function evaluate(input: ReconciliationInputV1) {
  try {
    const merge = planPortableLibraryReconciliationV1(input, 'merge');
    if (merge.state !== 'planned' && merge.state !== 'needs-review') return null;
    const plans = { merge, 'merge-with-device-removals': planPortableLibraryReconciliationV1(input, 'merge-with-device-removals'), 'replace-local-with-cloud': planPortableLibraryReconciliationV1(input, 'replace-local-with-cloud'), 'replace-cloud-with-local': planPortableLibraryReconciliationV1(input, 'replace-cloud-with-local') };
    // Never combine counts from different observations of the supplied snapshot.
    if (Object.values(plans).some(p => (p.state === 'planned' || p.state === 'needs-review') && p.comparison.inputEvidence !== merge.comparison.inputEvidence)) return null;
    return { comparison: merge.comparison, plans };
  } catch { return null; }
}
function current(check: (input: ReconciliationInputV1) => boolean, input: ReconciliationInputV1) {
  try { return check(input) === true; } catch { return false; }
}
function unavailableReason(plan: ReconciliationPlanV1): string | undefined {
  if (plan.state === 'needs-review') return `${plan.conflicts.length} conflicting records — merge requires separate review.`;
  if (plan.state === 'blocked' && plan.reason === 'no-cloud-library-to-restore') return 'No Cloud library exists to restore.';
  if (plan.state === 'blocked' && plan.reason === 'device-removals-unverified') return 'Account or Cloud no longer matches the verified removal baseline. Review the difference before changing either copy.';
  if (plan.state !== 'planned') return 'This choice is unavailable.';
  return undefined;
}

const CONFLICT_LABELS = { myList: 'My List', watched: 'Watched', history: 'History', progress: 'Playback position' } as const;

type ConflictDisplayFields = {
  title?: unknown;
  episodeTitle?: unknown;
  media?: { title?: unknown; season?: unknown; episode?: unknown };
  presentation?: { episodeTitle?: unknown; seriesTitle?: unknown };
};

function displayTitle(value: unknown): string {
  return typeof value === 'string'
    ? value.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, 180)
    : '';
}

function episodeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function describeConflicts(input: ReconciliationInputV1, conflicts: readonly ReconciliationConflictV1[]) {
  const ordinals = { myList: 0, watched: 0, history: 0, progress: 0 };
  return conflicts.map(conflict => {
    const { namespace, key } = conflict;
    const fallback = CONFLICT_LABELS[namespace] + ' conflict ' + ++ordinals[namespace];
    const records = conflict.sources.flatMap(source => {
      const snapshot = input[source];
      if (snapshot.state !== 'found') return [];
      const profile = snapshot.profile as {
        namespaces?: Record<string, { records?: Record<string, { deletedAt: number | null; value?: ConflictDisplayFields }> }>;
      };
      const record = profile.namespaces?.[namespace]?.records?.[key];
      return record?.deletedAt === null && record.value ? [record.value] : [];
    });
    const firstTitle = (read: (fields: ConflictDisplayFields) => unknown) =>
      records.map(record => displayTitle(read(record))).find(Boolean);

    if (namespace === 'myList') {
      return { conflict, title: firstTitle(record => record.episodeTitle ?? record.title) || fallback };
    }

    const mediaTitle = firstTitle(record => record.media?.title);
    const seriesTitle = firstTitle(record => record.presentation?.seriesTitle);
    const episodeTitle = firstTitle(record => record.presentation?.episodeTitle);
    const media = records.find(record => episodeNumber(record.media?.season) || episodeNumber(record.media?.episode))?.media;
    const season = episodeNumber(media?.season);
    const episode = episodeNumber(media?.episode);
    const numbering = [season && 'Season ' + season, episode && 'Episode ' + episode].filter(Boolean).join(', ');
    const primary = namespace === 'watched' ? mediaTitle || episodeTitle || seriesTitle : episodeTitle || seriesTitle || mediaTitle;
    const title = [...new Set([primary || fallback, seriesTitle, numbering].filter(Boolean))].join(' · ');
    return { conflict, title };
  });
}

/** Presentation only. Mount for one comparison; unmount on dismissal.
 * The caller owns the verified snapshot and its live session/fence admission.
 * A review request is NOT approval and must not execute a reconciliation.
 * No storage, network or mutation port is accepted by this component. */
export function LibraryReconciliationDialog({ input, isComparisonCurrent, onReviewChoice, onDismiss, limitedPreview, localOnlyActivityCounts, onRefresh, refreshBusy, refreshFailure }: {
  input: ReconciliationInputV1;
  onRefresh?: () => void;
  refreshBusy?: boolean;
  refreshFailure?: string | null;
  limitedPreview?: string;
  localOnlyActivityCounts?: {independent:LocalOnlyActivityCountsV1;account:LocalOnlyActivityCountsV1};
  isComparisonCurrent: (snapshot: ReconciliationInputV1) => boolean;
  onReviewChoice: (choice: ReviewChoice, snapshot: ReconciliationInputV1, inputEvidence: string) => void;
  onDismiss: () => void;
}) {
  const { theme } = useOrionTheme();
  const surfaceText = studioReadableForeground(theme.surface, theme.text);
  const surfaceDetail = studioReadableForeground(theme.surface, theme.textSecondary);
  const bodyText = studioReadableForeground(theme.elevated, theme.text);
  const bodyDetail = studioReadableForeground(theme.elevated, theme.textSecondary);
  const [selection, setSelection] = useState<{ choice: ReviewChoice; snapshot: ReconciliationInputV1; evidence: string } | null>(null);
  const [focused, setFocused] = useState<ReviewChoice | null>(null);
  const [stale, setStale] = useState(false);
  const [detailsOpen,setDetailsOpen]=useState(false);
  const retired = useRef(false);
  const selectionRef = useRef<typeof selection>(null);
  useEffect(() => { retired.current = false; return () => { retired.current = true; }; }, []);
  const invalidate = () => { selectionRef.current = null; setSelection(null); setStale(true); };
  const dismiss = () => { if (!retired.current) { retired.current = true; onDismiss(); } };
  // The captured model is for display. Review still re-plans verified inputs.
  const model = useMemo(() => evaluate(input), [input]);
  const outdated = stale || !current(isComparisonCurrent, input);
  const selected = !outdated && model && selection?.snapshot === input && selection.evidence === model.comparison.inputEvidence ? selection.choice : null;
  const selectedPlan = model && selected ? model.plans[selected] : null;
  const planned = selectedPlan?.state === 'planned' ? selectedPlan : null;
  const stillCurrent = (choice: ReviewChoice, evidence: string): Planned | null => {
    if (!current(isComparisonCurrent, input)) return null;
    const fresh = evaluate(input);
    const p = fresh?.plans[choice];
    return p?.state === 'planned' && p.comparison.inputEvidence === evidence && current(isComparisonCurrent, input) ? p : null;
  };
  const select = (choice: ReviewChoice) => {
    if (retired.current || limitedPreview) return;
    if (outdated || !model || !stillCurrent(choice, model.comparison.inputEvidence)) { invalidate(); return; }
    const next = { choice, snapshot: input, evidence: model.comparison.inputEvidence };
    selectionRef.current = next; setSelection(next);
  };
  const review = () => {
    if (retired.current || limitedPreview || selectionRef.current !== selection) return;
    if (!selected || !planned || !stillCurrent(selected, planned.comparison.inputEvidence)) { invalidate(); return; }
    retired.current = true;
    onReviewChoice(selected, input, planned.comparison.inputEvidence);
  };
  const counts = (value: ReconciliationCounts) => COLLECTIONS.map(([key, label]) => (
    <Text key={key} style={[styles.detail, { color: surfaceDetail }]}>{label}: {value[key].active} available · {value[key].deleted} previously removed</Text>
  ));
  const section = (label: string, value: ReconciliationCounts) => <View key={label} style={[styles.card, { borderColor: decorativePresentationBorder(theme), backgroundColor: theme.surface }]}>
    <Text accessibilityRole="header" style={[styles.label, { color: surfaceText }]}>{label}</Text>{counts(value)}
  </View>;
  const exclusions = (p: Planned) => SOURCES.map(source => section(`${SOURCE_LABELS[source]} — items that may change`, p.excludedRecords[source]));
  const merge = model?.plans.merge;
  const conflicts = useMemo(() => merge?.state === 'needs-review' ? describeConflicts(input, merge.conflicts) : [], [input, merge]);
  const supersededPositions = ([
    ['Device-only', localOnlyActivityCounts?.independent.reasons?.['P-WATCHED']],
    ['Account', localOnlyActivityCounts?.account.reasons?.['P-WATCHED']],
  ] as const).flatMap(([scope, count]) =>
    count ? [count.toLocaleString() + ' ' + scope + ' ' + (count === 1 ? 'position' : 'positions')] : [],
  );
  return <OrionDialog visible accessibleReviewLayout themedCollectionLayout pinCollectionActions title="Compare libraries" icon="swap-horizontal-outline" onDismiss={dismiss}
    message={model ? outdated ? 'This comparison is out of date. You can still read it. Compare again before making changes.' : limitedPreview ? `Some older viewing activity couldn’t be compared. Library changes are unavailable.` : 'Choose what to keep. Nothing changes until you confirm.' : 'We couldn’t compare your libraries. Close this window and try again.'}
    actions={[
      { label: limitedPreview?'Done':'Cancel', role: 'cancel', onPress: dismiss },
      ...(outdated && onRefresh ? [{ label: refreshBusy ? 'Comparing…' : 'Compare again', role: 'primary' as const, disabled: refreshBusy, onPress: onRefresh }]
        : !limitedPreview ? [{ label: 'Review choice', role: 'primary' as const, disabled: !planned, onPress: review }] : []),
    ]}>
    {refreshFailure && <Text accessibilityRole="alert" style={[styles.detail,{color:bodyDetail}]}>{refreshFailure}</Text>}
    {model && <View style={styles.content}>
      <View style={[styles.card,{borderColor:decorativePresentationBorder(theme),backgroundColor:theme.surface}]}>
        <Text accessibilityRole="header" style={[styles.label,{color:surfaceText}]}>Your libraries</Text>
        <View style={styles.tableRow}><Text style={[styles.tableLabel,{color:surfaceDetail}]}>Stories & activity</Text>{['Device only','Account','Cloud'].map(label=><Text key={label} style={[styles.tableValue,{color:surfaceText,fontWeight:'700'}]}>{label}</Text>)}</View>
        {COLLECTIONS.map(([key,label],index)=><View key={key} style={styles.tableRow}>
          <Text style={[styles.tableLabel,{color:surfaceDetail}]}>{['My List','Comparable Watched','Watch history','Active resume positions'][index]}</Text>
          {SOURCES.map(source=>{const missing=source==='cached'?model.comparison.cachedState==='missing':source==='cloud'&&model.comparison.cloudState==='missing';return <Text key={source} accessibilityLabel={`${key === 'watched' ? 'Comparable watched movies and episodes' : key === 'progress' ? 'Active comparable resume positions' : label}, ${SOURCE_LABELS[source]}: ${missing?'No library found yet':model.comparison.counts[source][key].active}`} style={[styles.tableValue,{color:surfaceText}]}>{missing?'—':model.comparison.counts[source][key].active}</Text>;})}
        </View>)}
        <Text style={[styles.detail,{color:surfaceDetail}]}>Device only is your independent library. — means no library found. Watched compares movies and exact episodes. Derived whole-series summaries stay on the device.</Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityState={{expanded:detailsOpen}} onPress={()=>setDetailsOpen(v=>!v)} style={styles.disclosure}><Text style={[styles.label,{color:bodyText,flex:1}]}>{detailsOpen?'Hide comparison details':'View comparison details'}</Text><Ionicons name={detailsOpen?'chevron-up':'chevron-down'} size={18} color={bodyText}/></Pressable>
      {supersededPositions.length > 0 && <Text style={[styles.detail,{color:bodyDetail}]}>Watched records supersede {supersededPositions.join(' and ')} in the comparison.</Text>}
      {detailsOpen && localOnlyActivityCounts && <View style={[styles.card,{borderColor:decorativePresentationBorder(theme),backgroundColor:theme.surface}]}>
        <Text style={[styles.label,{color:surfaceText}]}>Activity not included</Text>
        <Text style={[styles.detail,{color:surfaceDetail}]}>Device only: {localOnlyActivityCounts.independent.history} history · {localOnlyActivityCounts.independent.progress} positions</Text>
        <Text style={[styles.detail,{color:surfaceDetail}]}>Account: {localOnlyActivityCounts.account.history} history · {localOnlyActivityCounts.account.progress} positions</Text>
        {([['Device',localOnlyActivityCounts.independent],['Account',localOnlyActivityCounts.account]] as const).map(([scope,counts])=>{
          const entries=Object.entries(counts.reasons??{}).filter(([code,n])=>code !== 'P-WATCHED' && (n??0)>0);
          return entries.length>0?<Text key={scope} style={[styles.reference,{color:surfaceDetail}]}>{scope} reference: {entries.map(([code,n])=>`${code} ${n}`).join(' · ')}</Text>:null;
        })}
        <Text style={[styles.detail,{color:surfaceDetail}]}>{limitedPreview?'Read-only snapshot. Reopen to refresh. Your activity is unchanged.':'Your original activity is retained in recovery evidence when a library change is confirmed.'}</Text>
      </View>}
      {detailsOpen && SOURCES.map(source => {
        const missing = source === 'cached' ? model.comparison.cachedState === 'missing' : source === 'cloud' && model.comparison.cloudState === 'missing';
        return missing ? <View key={source} style={[styles.card, { borderColor: decorativePresentationBorder(theme), backgroundColor: theme.surface }]}>
          <Text accessibilityRole="header" style={[styles.label, { color: surfaceText }]}>{SOURCE_LABELS[source]}</Text>
          <Text style={[styles.detail, { color: surfaceDetail }]}>No library found yet.</Text>
        </View> : section(SOURCE_LABELS[source], model.comparison.counts[source]);
      })}
      {detailsOpen && conflicts.length > 0 && <View style={[styles.card,{borderColor:decorativePresentationBorder(theme),backgroundColor:theme.surface}]}>
        <Text accessibilityRole="header" style={[styles.label,{color:surfaceText}]}>Records that need review</Text>
        {conflicts.map(({ conflict, title },index) => <View key={index}>
          <Text style={[styles.label,{color:surfaceText}]}>{title}</Text>
          <Text style={[styles.detail,{color:surfaceDetail}]}>{COLLECTIONS.find(([key])=>key===conflict.namespace)?.[1]} · {conflict.sources.map(source=>SOURCE_LABELS[source]).join(', ')}</Text>
          <Text style={[styles.detail,{color:surfaceDetail}]}>{conflict.reason === 'deletion-versus-active'
            ? 'One library records a removal and another keeps this record. Orion needs a separate review before changing either copy.'
            : 'These libraries hold different values for the same record. Orion cannot safely choose which version to keep.'}</Text>
        </View>)}
      </View>}
      {detailsOpen && !!input.deviceRemovals?.length && <View style={[styles.card,{borderColor:decorativePresentationBorder(theme),backgroundColor:theme.surface}]}>
        <Text accessibilityRole="header" style={[styles.label,{color:surfaceText}]}>Removed from your Device Library</Text>
        {input.deviceRemovals.map(({key,record}) => <Text key={key} style={[styles.detail,{color:surfaceDetail}]}>{record.title}</Text>)}
        <Text style={[styles.detail,{color:surfaceDetail}]}>{model.plans['merge-with-device-removals'].state === 'planned'
          ? 'These titles still exist in Account and Cloud. Orion will keep both copies until you confirm their removal.'
          : 'Orion could not verify that these removals can be applied safely. Account and Cloud remain unchanged.'}</Text>
      </View>}
      {detailsOpen && <Text style={[styles.detail,{color:bodyDetail}]}>Merge keeps records that are present in Account or Cloud unless you explicitly choose to apply verified device removals.</Text>}
      {!limitedPreview && model.comparison.identical && <Text style={[styles.detail, { color: bodyDetail }]}>Your libraries match. Nothing has been changed.</Text>}
      {limitedPreview && <Text style={[styles.reference,{color:bodyDetail}]}>Reference: {limitedPreview}</Text>}
      {!limitedPreview && <>
      <Text accessibilityRole="header" style={[styles.label, { color: bodyText }]}>Choose how to continue</Text>
      <View accessibilityRole="radiogroup" style={styles.group}>{OPTIONS.filter(option=>option.choice !== 'merge-with-device-removals' || !!input.deviceRemovals?.length).map(option => {
        const reason = unavailableReason(model.plans[option.choice]);
        const checked = selected === option.choice;
        const color = studioReadableForeground(theme.surface, theme.accent, 3);
        const focusColor = studioReadableForeground(theme.surface, theme.text, 3);
        return <Pressable key={option.choice} accessibilityRole="radio" accessibilityLabel={`${option.title}. ${option.detail}${reason ? ` ${reason}` : ''}`}
          accessibilityState={{ checked, disabled: outdated || !!reason }} disabled={outdated || !!reason} onPress={() => { if (!outdated && !reason) select(option.choice); }}
          onFocus={() => setFocused(option.choice)} onBlur={() => setFocused(old => old === option.choice ? null : old)}
          style={({ pressed }) => [styles.option, { backgroundColor: theme.surface, borderColor: focused === option.choice ? focusColor : checked ? color : decorativePresentationBorder(theme) }, pressed && !reason && { borderColor: focusColor }]}>
          <Ionicons accessible={false} importantForAccessibility="no" name={checked ? 'radio-button-on' : 'radio-button-off'} size={24} color={checked ? color : studioReadableForeground(theme.surface, theme.textSecondary, 3)} />
          <View style={styles.copy}><Text style={[styles.label, { color: surfaceText }]}>{option.title}</Text>
          <Text style={[styles.detail, { color: surfaceDetail }]}>{option.detail}</Text>
          {reason && <Text style={[styles.detail, { color: surfaceText }]}>{reason}</Text>}</View>
        </Pressable>;
      })}</View>
      {planned && <View style={styles.content}>
        <Text accessibilityLiveRegion="polite" accessibilityRole="header" style={[styles.label, { color: bodyText }]}>Proposed result</Text>
        {section('Resulting collections', planned.resultCounts)}
        {planned.destructiveConfirmationRequired && <Text accessibilityRole="alert" style={[styles.label, { color: bodyText }]}>{selected === 'merge-with-device-removals' ? 'Applying these removals changes Account and Cloud. You’ll confirm separately.' : 'Replacing a library may remove existing titles or viewing activity. You’ll confirm this separately.'}</Text>}
        <Text style={[styles.detail, { color: bodyDetail }]}>These numbers show what would change. Your separate device library stays as it is.</Text>
        {exclusions(planned)}
      </View>}</>}
    </View>}
  </OrionDialog>;
}
const styles = StyleSheet.create({
  content: { gap: 10, marginTop: 12 },
  tableRow:{flexDirection:'row',alignItems:'center',gap:4,minHeight:32},
  tableLabel:{flex:1.5,fontSize:13,lineHeight:18},
  tableValue:{flex:1,textAlign:'center',fontSize:12,lineHeight:18},
  disclosure:{minHeight:44,flexDirection:'row',alignItems:'center',gap:8},
  card: { padding: 12, borderWidth: 1, borderRadius: 14, gap: 4 },
  group: { gap: 10 },
  option: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: 12, minHeight: 48, borderWidth: 2, borderRadius: 14 },
  copy: { flex: 1, flexShrink: 1, minWidth: 0, gap: 4 },
  label: { fontSize: 15, lineHeight: 21, fontWeight: '700' },
  detail: { fontSize: 13, lineHeight: 19 },
  reference: { fontSize: 12, lineHeight: 17 },
});

/** One immutable review identity, supplied by the comparison owner. Evidence is private. */
export interface LibraryReconciliationReviewV1 {
  readonly choice: ReviewChoice;
  readonly snapshot: ReconciliationInputV1;
  readonly inputEvidence: string;
}

/** Presentation status from the execution owner, never inferred from counts or a promise resolving. */
export type LibraryReconciliationPresentationV1 =
  | { readonly review: LibraryReconciliationReviewV1; readonly phase: 'review' | 'checking-preservation' | 'processing' | 'recovery-required' }
  | { readonly review: LibraryReconciliationReviewV1; readonly phase: 'blocked'; readonly reason: 'stale-comparison' | 'preservation-unverified' | 'cloud-unavailable' | 'admission-closed' | 'storage-unavailable' }
  | { readonly review: LibraryReconciliationReviewV1; readonly phase: 'completed'; readonly preservationVerified: boolean; readonly completionVerified: boolean; readonly deferredWritesSucceeded: boolean };

type ConfirmationProps = {
  operationStage?: LibraryOperationStage;
  /** Read-only mounting stage: review without an execution affordance. */
  previewOnly?: boolean;
  retainedJournal?: boolean;
  review: LibraryReconciliationReviewV1;
  presentation: LibraryReconciliationPresentationV1;
  isComparisonCurrent: (snapshot: ReconciliationInputV1) => boolean;
  onConfirm: (review: LibraryReconciliationReviewV1) => void;
  onDismiss: () => void;
};
const BLOCKED_MESSAGES = {
  'stale-comparison': 'Your library changed. Compare again before continuing.',
  'preservation-unverified': 'We couldn’t confirm your library can be updated safely. Please reopen Orion before trying again.',
  'cloud-unavailable': 'We couldn’t connect to Orion Cloud. Please check your connection before trying again.',
  'admission-closed': 'Your account or library is not ready. Reopen Orion and compare again.',
  'storage-unavailable': 'We couldn’t access your library safely. Please reopen Orion.',
} as const;

function confirmationPlan(review: LibraryReconciliationReviewV1, check: ConfirmationProps['isComparisonCurrent']): Planned | null {
  try {
    if (!current(check, review.snapshot)) return null;
    const plan = planPortableLibraryReconciliationV1(review.snapshot, review.choice);
    return plan.state === 'planned' && plan.choice === review.choice && plan.comparison.inputEvidence === review.inputEvidence && current(check, review.snapshot) ? plan : null;
  } catch { return null; }
}
function verifiedCompletion(p: LibraryReconciliationPresentationV1): boolean {
  return p.phase === 'completed' && p.preservationVerified === true && p.completionVerified === true && p.deferredWritesSucceeded === true;
}

/** Mount once for the exact review identity. onConfirm is user intent, not a runtime approval token.
 * The owner must acquire fences, revalidate evidence, verify preservation and report actual outcomes.
 * A dispatched request is never cancelled by Back, backdrop, or stale action callbacks. */
export function LibraryReconciliationConfirmationDialog(props: ConfirmationProps) {
  const { theme } = useOrionTheme();
  const surfaceText = studioReadableForeground(theme.surface, theme.text);
  const surfaceDetail = studioReadableForeground(theme.surface, theme.textSecondary);
  const bodyText = studioReadableForeground(theme.elevated, theme.text);
  const bodyDetail = studioReadableForeground(theme.elevated, theme.textSecondary);
  const initial = useRef({ review: props.review, choice: props.review.choice, snapshot: props.review.snapshot, evidence: props.review.inputEvidence, previewOnly: props.previewOnly === true });
  const latest = useRef(props);
  const mounted = useRef(false);
  const retired = useRef(false);
  const submitted = useRef(false);
  const acknowledged = useRef(false);
  const [checked, setChecked] = useState(false);
  const [checkboxFocused, setCheckboxFocused] = useState(false);
  const [sent, setSent] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const invalidated = useRef(false);
  const [dispatchUncertain, setDispatchUncertain] = useState(false);
  useLayoutEffect(() => { latest.current = props; }, [props]);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const matches = (p: ConfirmationProps) => (p.previewOnly === true) === initial.current.previewOnly && p.review === initial.current.review && p.presentation.review === p.review &&
    p.review.choice === initial.current.choice && p.review.snapshot === initial.current.snapshot && p.review.inputEvidence === initial.current.evidence;
  const invalidate = () => { invalidated.current = true; acknowledged.current = false; setChecked(false); setInvalid(true); };
  const livePlan = !invalid && matches(props) && props.presentation.phase === 'review' && !sent ? confirmationPlan(props.review, props.isComparisonCurrent) : null;
  useLayoutEffect(() => { if (!submitted.current && (!matches(props) || (props.presentation.phase === 'review' && !livePlan))) invalidate(); }, [props, livePlan?.comparison.inputEvidence]);
  const option = OPTIONS.find(o => o.choice === initial.current.choice);
  const deviceRemovals = initial.current.choice === 'merge-with-device-removals';
  const destructive = initial.current.choice !== 'merge';
  const toggle = () => {
    const p = latest.current;
    if (p.previewOnly || !mounted.current || retired.current || submitted.current) return;
    if (invalidated.current || !matches(p) || p.presentation.phase !== 'review' || !confirmationPlan(p.review, p.isComparisonCurrent)) { invalidate(); return; }
    acknowledged.current = !acknowledged.current; setChecked(acknowledged.current);
  };
  const confirm = () => {
    const p = latest.current;
    if (p.previewOnly || !mounted.current || retired.current || submitted.current) return;
    if (invalidated.current || !matches(p) || p.presentation.phase !== 'review' || !confirmationPlan(p.review, p.isComparisonCurrent)) { invalidate(); return; }
    if (destructive && !acknowledged.current) return;
    submitted.current = true; setSent(true);
    try { p.onConfirm(p.review); } catch { setDispatchUncertain(true); }
  };
  const terminal = (p: ConfirmationProps) => matches(p) && submitted.current && ['completed','blocked','recovery-required'].includes(p.presentation.phase);
  const dismiss = () => {
    const p = latest.current;
    if (!mounted.current || retired.current) return;
    if (submitted.current ? !terminal(p) : p.presentation.phase !== 'review' || p.review !== initial.current.review || p.presentation.review !== p.review) return;
    retired.current = true; p.onDismiss();
  };
  let title = 'Confirm library changes';
  let message = 'Orion checks your libraries before making the changes you confirm.';
  let busy = false;
  let final = false;
  let success = false;
  if (sent || props.presentation.phase !== 'review' || props.review !== initial.current.review || props.presentation.review !== props.review) {
    const status = props.presentation;
    if (sent && matches(props) && (status.phase === 'completed' || status.phase === 'blocked' || status.phase === 'recovery-required')) {
      final = true; success = verifiedCompletion(status);
      if (success) { title = 'Library updated'; message = 'Your library has been updated.'; }
      else if (status.phase === 'blocked') { title = 'Couldn’t update your library'; message = Object.prototype.hasOwnProperty.call(BLOCKED_MESSAGES, status.reason) ? BLOCKED_MESSAGES[status.reason] : 'We couldn’t safely complete your library update. Please reopen Orion before trying again.'; }
      else { title = 'Library update needs attention'; message = 'We couldn’t confirm the update finished. Please reopen Orion before trying again. Don’t clear your app data.'; }
    } else {
      busy = true;
      if (sent && matches(props) && status.phase === 'checking-preservation') { title = 'Checking your libraries'; message = 'We’re checking that your library can be updated safely.'; }
      else if (sent && matches(props) && status.phase === 'processing') { title = 'Updating your library'; message = 'Your update is in progress. Keep Orion open until it finishes.'; }
      else { title = 'Checking your update'; message = dispatchUncertain ? 'We’re checking whether your update started. Please don’t try again yet.' : 'Keep Orion open while we check your update.'; }
    }
  } else if (!livePlan) { title = 'Comparison expired'; message = 'Your comparison is no longer current. Close this window and compare again.'; }
  if (props.previewOnly && !busy && !final && livePlan) { title = 'Review your choice'; message = props.retainedJournal ? 'You can review this choice, but finish your previous library update before making another change.' : 'You can review this choice, but changes are unavailable right now.'; }
  const actions = busy ? [{ label: 'Please wait', role: 'secondary' as const, disabled: true, onPress: () => {} }]
    : final ? [{ label: 'Close', role: 'primary' as const, onPress: dismiss }]
    : props.previewOnly ? [{ label: 'Close', role: 'cancel' as const, onPress: dismiss }]
    : [{ label: 'Cancel', role: 'cancel' as const, onPress: dismiss }, { label: deviceRemovals ? 'Confirm removals' : destructive ? 'Confirm replacement' : 'Confirm merge', role: destructive ? 'destructive' as const : 'primary' as const, disabled: !livePlan || (destructive && !checked), onPress: confirm }];
  return <OrionDialog visible accessibleReviewLayout themedCollectionLayout dismissible={!busy} title={title} icon={success ? 'checkmark-circle-outline' : busy ? 'time-outline' : 'alert-circle-outline'} message={message} actions={actions} onDismiss={dismiss}>
    {livePlan && option && <View style={styles.content}>
      <Text accessibilityRole="header" style={[styles.label, { color: bodyText }]}>{option.title}</Text>
      <Text style={[styles.detail, { color: bodyDetail }]}>{option.detail}</Text>
      <Text accessibilityRole="header" style={[styles.label, { color: bodyText }]}>Proposed result</Text>
      {COLLECTIONS.map(([key,label]) => <Text key={key} style={[styles.detail, { color: bodyDetail }]}>{label}: {livePlan.resultCounts[key].active} available · {livePlan.resultCounts[key].deleted} previously removed</Text>)}
      {deviceRemovals && <View style={styles.content}>
        <Text accessibilityRole="header" style={[styles.label,{color:bodyText}]}>Remove these titles from Account and Cloud</Text>
        {props.review.snapshot.deviceRemovals?.map(({key,record})=><Text key={key} style={[styles.detail,{color:bodyDetail}]}>{record.title}</Text>)}
      </View>}
      {destructive && <View style={styles.content}>
        <Text accessibilityRole="alert" style={[styles.label, { color: bodyText }]}>{deviceRemovals ? 'The listed titles will be removed from Account and Cloud. Your separate Device Library stays as it is.' : 'Replacing a library may remove or change existing titles and viewing activity. Your separate device library stays as it is.'}</Text>
        {SOURCES.map(source => <View key={source} style={[styles.card, { borderColor: decorativePresentationBorder(theme), backgroundColor: theme.surface }]}>
          <Text accessibilityRole="header" style={[styles.label, { color: surfaceText }]}>{SOURCE_LABELS[source]} — items that may change</Text>
          {COLLECTIONS.map(([key,label]) => <Text key={key} style={[styles.detail, { color: surfaceDetail }]}>{label}: {livePlan.excludedRecords[source][key].active} available · {livePlan.excludedRecords[source][key].deleted} previously removed</Text>)}
        </View>)}
        {!props.previewOnly && <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }} accessibilityLabel={deviceRemovals ? 'I confirm removing the listed titles from Account and Cloud' : 'I understand the replacement and its effect on the destination library'} onPress={toggle} onFocus={() => setCheckboxFocused(true)} onBlur={() => setCheckboxFocused(false)} style={({ pressed }) => [styles.option, { borderColor: checkboxFocused || pressed ? studioReadableForeground(theme.surface, theme.text, 3) : checked ? studioReadableForeground(theme.surface, theme.accent, 3) : decorativePresentationBorder(theme), backgroundColor: theme.surface }]}>
          <Ionicons accessible={false} importantForAccessibility="no" name={checked ? 'checkbox-outline' : 'square-outline'} size={24} color={checked ? studioReadableForeground(theme.surface, theme.accent, 3) : studioReadableForeground(theme.surface, theme.textSecondary, 3)} />
          <Text style={[styles.copy, styles.detail, { color: surfaceText }]} >{deviceRemovals ? 'I confirm removing the listed titles from Account and Cloud.' : 'I understand the replacement and its effect on the destination library.'}</Text>
        </Pressable>}
      </View>}
    </View>}
    {busy && props.operationStage && <LibraryOperationProgress stage={props.operationStage} />}
    {(busy || final) && <View style={styles.content}><Text accessibilityLiveRegion="polite" style={[styles.detail, { color: bodyDetail }]}>{busy ? 'Keep Orion open until your update finishes.' : success ? 'You may close this dialog.' : 'Closing this message won’t make any further changes.'}</Text></View>}
  </OrionDialog>;
}
