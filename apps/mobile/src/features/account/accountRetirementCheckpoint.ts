/** Exact v1 retirement checkpoint, scoped to one guarded operation. */
import type { IStorageAdapter } from '@orion/shared/api';
import { prepareAccountRetirementReceiptV1, type AccountRetirementReceiptV1 } from './accountRetirementReceipt';
import { isPortableProfileCloudTransitionReserved } from './portableProfileCloudTransactionCoordinator';
import { assertRetirementReconciliationClearV1, classifyStartupReconciliationV1, captureRawReconciliationEvidenceV1 } from '../library/libraryReconciliationLocal';
import { observeLocalLibraryTransferV1 } from '../library/libraryContinuityTransfer';
import type { RetirementDiagnostics } from './accountRetirementDiagnostics';
import { openReadyLibraryProfileV1 } from '../library/libraryProfileStorage';
import { isLibraryRuntimeTransitionActiveV1, type LibraryRuntimeTransitionLeaseV1 } from '../library/libraryRuntimeTransitionCoordinator';

// The checkpoint binds two scopes and the retained transfer journal (which may
// itself contain multiple raw snapshots). This is a digest-only bound, not a
// wire, SecureStore, or collection limit. Preserve the original v1 encoding.
const MAX_CHECKPOINT_CHARS = 64_000_000;
const capacity = (): never => { throw new Error('ORION_ACCOUNT_RETIREMENT_CHECKPOINT_CAPACITY'); };
const fail = (): never => { throw new Error('ORION_ACCOUNT_RETIREMENT_CHECKPOINT_UNVERIFIED'); };

// FIPS 180-4 SHA-256 over bounded ASCII input. No Node/DOM/native dependency.
// The checkpoint encoder below escapes non-ASCII UTF-16 code units, so the
// bytes hashed on Hermes and Node are unambiguous, including lone surrogates.
const K = [
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
];
const rot = (x: number, n: number) => (x >>> n) | (x << (32 - n));
export function retirementCheckpointSha256AsciiV1(input: string): string {
  if (typeof input !== 'string') return fail();
  if (input.length > MAX_CHECKPOINT_CHARS) return capacity();
  if (/[^\x00-\x7f]/.test(input)) return fail();
  const size = input.length, padded = Math.ceil((size + 9) / 64) * 64;
  const bits = size * 8; // bounded below 2^32 bits, high length word is zero
  const byte = (i: number) => i < size ? input.charCodeAt(i) : i === size ? 128
    : i >= padded - 4 ? (bits >>> (8 * (padded - 1 - i))) & 255 : 0;
  const h = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const w = new Uint32Array(64);
  for (let p = 0; p < padded; p += 64) {
    for (let i = 0; i < 16; i++) {
      const j = p + 4*i;
      w[i] = (byte(j)<<24) | (byte(j+1)<<16) | (byte(j+2)<<8) | byte(j+3);
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i-15], y = w[i-2];
      w[i] = (w[i-16] + (rot(x,7)^rot(x,18)^(x>>>3)) + w[i-7] + (rot(y,17)^rot(y,19)^(y>>>10))) >>> 0;
    }
    let [a,b,c,d,e,f,g,z] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (z + (rot(e,6)^rot(e,11)^rot(e,25)) + ((e&f)^(~e&g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rot(a,2)^rot(a,13)^rot(a,22)) + ((a&b)^(a&c)^(b&c))) >>> 0;
      z=g; g=f; f=e; e=(d+t1)>>>0; d=c; c=b; b=a; a=(t1+t2)>>>0;
    }
    const next = [a,b,c,d,e,f,g,z];
    for (let i = 0; i < 8; i++) h[i] = (h[i] + next[i]) >>> 0;
  }
  return h.map(x => x.toString(16).padStart(8,'0')).join('');
}

export interface RetirementCheckpointPortV1 {
  readonly root: IStorageAdapter;
  readonly lease: LibraryRuntimeTransitionLeaseV1;
  readonly profileId: string;
  readonly connectedAt: number;
  readonly diagnostics?: RetirementDiagnostics;
  /** Must independently verify the exact live session generation/lifecycle or,
   * for a future recovery caller, its separately authorized recovery ownership.
   * The receipt alone must never satisfy this assertion. */
  assertOwnedIdentity(): void;
  /** Future durable owner must independently settle accepted events, stop
   * accepting new events and throw if any late admission invalidates the seal.
   * This detached checkpoint adapter does not itself implement that owner. */
  assertPlaybackSealed(): void;
}
function assertOwned(port: RetirementCheckpointPortV1): void {
  if (typeof port.profileId !== 'string' || !port.profileId || port.profileId.trim() !== port.profileId
    || port.profileId.length > 256 || /[\u0000-\u001f\u007f]/.test(port.profileId)
    || !Number.isSafeInteger(port.connectedAt) || port.connectedAt < 0) return fail();
  port.assertOwnedIdentity(); port.assertPlaybackSealed(); port.lease.assertHeld();
  const scopes = port.lease.scopes;
  if (scopes.length !== 2 || !scopes.includes('local') || !scopes.includes('profile:'+port.profileId)
    || !isLibraryRuntimeTransitionActiveV1(null) || !isLibraryRuntimeTransitionActiveV1(port.profileId)
    || !isPortableProfileCloudTransitionReserved(port.profileId)) return fail();
}
type ObservedFields = ReadonlyMap<string, string | null>;
type Checkpoint = {
  root: IStorageAdapter;
  lease: LibraryRuntimeTransitionLeaseV1;
  leaseId: string;
  profileId: string;
  connectedAt: number;
  operationId: string;
  fields: ObservedFields;
  digest: string;
};
const checkpoints = new WeakMap<RetirementCheckpointPortV1, Checkpoint>();

function readGuarded(port: RetirementCheckpointPortV1, key: string): string | null {
  assertOwned(port);
  if (key.endsWith(':phase5.libraryContinuity.v1:journal')) port.diagnostics?.add('journalReads');
  const raw = port.root.get(key);
  assertOwned(port);
  if (raw !== null && typeof raw !== 'string') return fail();
  return raw;
}

function capture(port: RetirementCheckpointPortV1, operationId: string, fields: Map<string, string | null>): string {
  port.diagnostics?.add('captures');
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(operationId)) return fail();
  assertOwned(port);
  // Guard every observation. No writes or implicit profile initialization.
  const root: IStorageAdapter = {
    get(key) {
      const raw = readGuarded(port, key);
      if (fields.has(key) && fields.get(key) !== raw) return fail();
      fields.set(key, raw);
      return raw;
    },
    set: fail, remove: fail,
  };
  // Deliberately narrow: a completed retained reconciliation must first be
  // explicitly archived by its existing owner. Never reinterpret a marker.
  if (classifyStartupReconciliationV1(root,port.profileId).state !== 'none') return fail();
  const transfer = observeLocalLibraryTransferV1(root, () => port.diagnostics?.add('journalDecodes'));
  if (transfer.pending) return fail();
  const evidence=captureRawReconciliationEvidenceV1(root,port.profileId);
  const scopeEvidence = [null,port.profileId].map(profileId => {
    const scope=openReadyLibraryProfileV1(root,profileId);
    const manifest=root.get('p8.libraryProfile.v1:manifest:'+scope.scope.scopeId);
    const affinity=scope.storage.get('sourceAffinityV1');
    if (manifest === null) return fail();
    if (affinity !== null) {
      try { if (!Array.isArray(JSON.parse(affinity))) return fail(); } catch { return fail(); }
    }
    return {profileId,manifest,affinity};
  });
  if (classifyStartupReconciliationV1(root,port.profileId).state !== 'none'
    || observeLocalLibraryTransferV1(root).raw !== transfer.raw) return fail();
  // Exact raw strings (including whitespace) remain bound. This is a digest
  // of selected storage evidence, not an export or a complete library backup.
  const started = performance.now();
  const json=JSON.stringify({schemaVersion:1,kind:'settled-retirement-checkpoint',
    profileId:port.profileId,connectedAt:port.connectedAt,operationId,evidence,scopeEvidence,transfer:transfer.raw});
  if (json.length > MAX_CHECKPOINT_CHARS) return capacity();
  const ascii=json.replace(/[^\x00-\x7f]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  if (ascii.length > MAX_CHECKPOINT_CHARS) return capacity();
  port.diagnostics?.add('serializationMs', performance.now() - started);
  assertOwned(port);
  return ascii;
}
function assertFields(port: RetirementCheckpointPortV1, fields: ObservedFields): void {
  port.diagnostics?.add('observations');
  for (const [key, raw] of fields) {
    if (readGuarded(port, key) !== raw) return fail();
  }
}

function assertCheckpoint(port: RetirementCheckpointPortV1, checkpoint: Checkpoint): void {
  assertOwned(port);
  if (port.root !== checkpoint.root || port.lease !== checkpoint.lease
      || port.lease.operationId !== checkpoint.leaseId || port.profileId !== checkpoint.profileId
      || port.connectedAt !== checkpoint.connectedAt) return fail();
  // Two independent storage observations, compared against the validated
  // snapshot. The original raw fields retain JSON order, whitespace and bytes.
  assertRetirementReconciliationClearV1(port.root);
  assertFields(port, checkpoint.fields);
  assertFields(port, checkpoint.fields);
  assertRetirementReconciliationClearV1(port.root);
  assertOwned(port);
}

function checkpointFor(port: RetirementCheckpointPortV1, operationId: string): Checkpoint {
  const existing = checkpoints.get(port);
  if (existing) {
    if (existing.operationId !== operationId) return fail();
    assertCheckpoint(port, existing);
    return existing;
  }
  const fields = new Map<string, string | null>();
  const root = port.root, lease = port.lease, leaseId = lease.operationId;
  const profileId = port.profileId, connectedAt = port.connectedAt;
  const ascii = capture(port, operationId, fields);
  const started = performance.now();
  const digest = retirementCheckpointSha256AsciiV1(ascii);
  port.diagnostics?.add('digestMs', performance.now() - started);
  const checkpoint = { root, lease, leaseId, profileId, connectedAt, operationId, fields, digest };
  assertCheckpoint(port, checkpoint);
  checkpoints.set(port, checkpoint);
  return checkpoint;
}
/** Prepare the exact secure receipt against settled evidence. The returned
 * value is not authorization to delete the session. This function never
 * removes either key, changes the library, or invokes an authentication API. */
export async function prepareSettledRetirementCheckpointV1(port: RetirementCheckpointPortV1): Promise<AccountRetirementReceiptV1> {
  const checkpoint = checkpointFor(port, port.lease.operationId);
  const guard = () => assertCheckpoint(port, checkpoint);
  guard();
  const receipt = await prepareAccountRetirementReceiptV1({
    profileId: checkpoint.profileId, connectedAt: checkpoint.connectedAt,
    operationId: checkpoint.operationId, checkpointSha256: checkpoint.digest,
  }, guard);
  guard();
  return receipt;
}
/** Read-only equality check for a receipt already independently observed in
 * SecureStore. Does not read or clear the receipt, authorize identity, replay
 * activity, repair bytes, or prove that sign-out occurred. */
export function verifySettledRetirementCheckpointV1(port: RetirementCheckpointPortV1, receipt: AccountRetirementReceiptV1): void {
  if (receipt.schemaVersion!==1 || receipt.state!=='prepared-retirement' || receipt.profileId!==port.profileId
    || receipt.connectedAt!==port.connectedAt || !/^[0-9a-f]{64}$/.test(receipt.checkpointSha256)) return fail();
  if (checkpointFor(port, receipt.operationId).digest !== receipt.checkpointSha256) return fail();
  assertOwned(port);
}
