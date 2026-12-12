/** Phase 5D.3C.3B.2D.2B.1: secure retirement evidence foundation.
 * This is NOT a login credential or a library-write authorization. The live
 * sign-out and startup owners must separately validate and fence the exact
 * local recovery checkpoint before they may use a receipt. No live caller is
 * enabled in this substage. Never expose receipt contents in UI/diagnostics.
 */
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { loadVerifiedAccountSession } from './accountSessionStore';
import type { OrionAccountProfile } from './accountTypes';

const KEY = 'orion.mobile.account.retirement.v1';
const MAX_PROFILE_LENGTH = 256;
const MAX_RECEIPT_LENGTH = 1024;

export interface AccountRetirementReceiptV1 {
  readonly schemaVersion: 1;
  readonly state: 'prepared-retirement';
  readonly profileId: string;
  readonly connectedAt: number;
  readonly operationId: string;
  /** Digest of the independently validated, immutable recovery checkpoint.
   * The future library owner computes and verifies this; this module only
   * validates its representation and binds it to secure identity evidence. */
  readonly checkpointSha256: string;
}
export type AccountRetirementObservationV1 =
  | { readonly state: 'none' }
  | { readonly state: 'same-session' | 'session-absent'; readonly receipt: AccountRetirementReceiptV1 }
  | { readonly state: 'blocked' };

function fail(): never { throw new Error('ORION_ACCOUNT_RETIREMENT_UNVERIFIED'); }
function profileIdValid(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_PROFILE_LENGTH
    && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
}
function parse(raw: string): AccountRetirementReceiptV1 {
  if (typeof raw !== 'string' || raw.length > MAX_RECEIPT_LENGTH) return fail();
  const r = JSON.parse(raw) as AccountRetirementReceiptV1;
  if (!r || typeof r !== 'object' || Array.isArray(r) || Object.keys(r).length !== 6
    || r.schemaVersion !== 1 || r.state !== 'prepared-retirement' || !profileIdValid(r.profileId)
    || !Number.isSafeInteger(r.connectedAt) || r.connectedAt < 0
    || typeof r.operationId !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(r.operationId)
    || typeof r.checkpointSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(r.checkpointSha256)) return fail();
  const canonical: AccountRetirementReceiptV1 = {
    schemaVersion: 1, state: 'prepared-retirement', profileId: r.profileId,
    connectedAt: r.connectedAt, operationId: r.operationId, checkpointSha256: r.checkpointSha256,
  };
  // Reject unknown fields, duplicate JSON keys, and ambiguous/noncanonical
  // encodings. The only writer below produces this exact representation.
  if (JSON.stringify(canonical) !== raw) return fail();
  return Object.freeze(canonical);
}
function sameSession(profile: OrionAccountProfile | null, receipt: AccountRetirementReceiptV1): boolean {
  return profile !== null && profile.accountId === receipt.profileId && profile.connectedAt === receipt.connectedAt;
}
function assertNative(): void { if (Platform.OS === 'web') fail(); }
let busy = false;
async function exclusive<T>(work: () => Promise<T>): Promise<T> {
  assertNative();
  if (busy) return fail();
  busy = true;
  try { return await work(); }
  finally { busy = false; }
}

/** Persist before secure session removal, while the exact authenticated
 * lifecycle and both library writer scopes are independently held. The guard
 * must throw if the checkpoint, session epoch, or ownership changes. This
 * function does not remove the account session, modify libraries or call Cloud.
 * If write acknowledgement is lost, preserve the bytes and report failure. */
export async function prepareAccountRetirementReceiptV1(
  input: Pick<AccountRetirementReceiptV1, 'profileId' | 'connectedAt' | 'operationId' | 'checkpointSha256'>,
  assertOwnedCheckpoint: () => void,
): Promise<AccountRetirementReceiptV1> {
  return exclusive(async () => {
    assertOwnedCheckpoint();
    const raw = JSON.stringify({ schemaVersion: 1, state: 'prepared-retirement', profileId: input.profileId,
      connectedAt: input.connectedAt, operationId: input.operationId, checkpointSha256: input.checkpointSha256 });
    const receipt = parse(raw);
    if (!sameSession(await loadVerifiedAccountSession(), receipt)) return fail();
    assertOwnedCheckpoint();
    if (await SecureStore.getItemAsync(KEY) !== null) return fail();
    assertOwnedCheckpoint();
    // Reconfirm the same secure session after observing the empty receipt slot.
    if (!sameSession(await loadVerifiedAccountSession(), receipt)) return fail();
    assertOwnedCheckpoint();
    if (await SecureStore.getItemAsync(KEY) !== null) return fail();
    assertOwnedCheckpoint();
    await SecureStore.setItemAsync(KEY, raw);
    assertOwnedCheckpoint();
    if (await SecureStore.getItemAsync(KEY) !== raw) return fail();
    assertOwnedCheckpoint();
    if (!sameSession(await loadVerifiedAccountSession(), receipt)) return fail();
    assertOwnedCheckpoint();
    if (await SecureStore.getItemAsync(KEY) !== raw) return fail();
    assertOwnedCheckpoint();
    return receipt;
  });
}

/** Read-only classification. An absent session is distinguished from a failed
 * secure read. No account is inferred from ordinary library storage. A receipt
 * with a different or replacement session is not usable. The caller must keep
 * account lifecycle/startup admission closed across the complete observation. */
export async function observeAccountRetirementReceiptV1(
  assertAdmissionClosed: () => void,
): Promise<AccountRetirementObservationV1> {
  try {
    return await exclusive(async (): Promise<AccountRetirementObservationV1> => {
      assertAdmissionClosed();
      const raw = await SecureStore.getItemAsync(KEY);
      assertAdmissionClosed();
      const receipt = raw === null ? null : parse(raw);
      const current = await loadVerifiedAccountSession();
      assertAdmissionClosed();
      if (await SecureStore.getItemAsync(KEY) !== raw) return fail();
      assertAdmissionClosed();
      const confirmed = await loadVerifiedAccountSession();
      assertAdmissionClosed();
      if ((current === null) !== (confirmed === null) || (current && confirmed &&
          (current.accountId !== confirmed.accountId || current.connectedAt !== confirmed.connectedAt || current.email !== confirmed.email))) return fail();
      if (await SecureStore.getItemAsync(KEY) !== raw) return fail();
      assertAdmissionClosed();
      if (!receipt) return { state: 'none' };
      if (confirmed === null) return { state: 'session-absent', receipt };
      if (!sameSession(confirmed, receipt)) return fail();
      return { state: 'same-session', receipt };
    });
  } catch { return { state: 'blocked' }; }
}

/** Remove only the exact known receipt after a separately verified local
 * settlement (or explicit abort with the original secure session intact).
 * A receipt is not evidence that settlement occurred. No automatic cleanup.
 * The guard must also verify the immutable checkpoint digest and hold the
 * appropriate exclusive lifecycle and writer scopes throughout this call. */
export async function clearAccountRetirementReceiptV1(
  expected: AccountRetirementReceiptV1,
  outcome: 'settled-signed-out' | 'aborted-same-session',
  assertSettledCheckpoint: () => void,
): Promise<void> {
  return exclusive(async () => {
    assertSettledCheckpoint();
    const raw = JSON.stringify(expected);
    const receipt = parse(raw);
    if (outcome !== 'settled-signed-out' && outcome !== 'aborted-same-session') return fail();
    const matches = (profile: OrionAccountProfile | null) => outcome === 'settled-signed-out'
      ? profile === null : sameSession(profile, receipt);
    if (!matches(await loadVerifiedAccountSession())) return fail();
    assertSettledCheckpoint();
    if (await SecureStore.getItemAsync(KEY) !== raw) return fail();
    assertSettledCheckpoint();
    if (!matches(await loadVerifiedAccountSession())) return fail();
    assertSettledCheckpoint();
    if (await SecureStore.getItemAsync(KEY) !== raw) return fail();
    assertSettledCheckpoint();
    await SecureStore.deleteItemAsync(KEY);
    assertSettledCheckpoint();
    if (await SecureStore.getItemAsync(KEY) !== null) return fail();
    assertSettledCheckpoint();
    if (!matches(await loadVerifiedAccountSession())) return fail();
    assertSettledCheckpoint();
    if (await SecureStore.getItemAsync(KEY) !== null) return fail();
    assertSettledCheckpoint();
  });
}
