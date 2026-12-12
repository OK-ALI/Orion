import type { IStorageAdapter } from '@orion/shared/api';
import { buildPortableMyListPreviewV1, type PortableMyListItemV1 } from '@orion/shared/types';
import { openReadyLibraryProfileV1 } from './libraryProfileStorage';

const OWNER = 'phase5.deviceMyListRemoval.v1:owner';
const KEY = (profileId: string) => `phase5.deviceMyListRemoval.v1:${encodeURIComponent(profileId)}`;
const keyPattern = /^(movie|tv)_[1-9]\d*$/;

type Pair = { saved: string | null; savedOrder: string | null };
type Ledger = {
  schemaVersion: 1;
  profileId: string;
  baseline: Record<string, PortableMyListItemV1>;
  expected: Pair;
  removed: string[];
};

const readPair = (device: Pick<IStorageAdapter,'get'>): Pair => ({saved:device.get('saved'),savedOrder:device.get('savedOrder')});
const samePair = (a: Pair, b: Pair) => a.saved === b.saved && a.savedOrder === b.savedOrder;
const owns = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);

function parse(raw: string | null, profileId: string): Ledger | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Ledger;
    if (data.schemaVersion !== 1 || data.profileId !== profileId || !data.expected || !data.baseline
        || Array.isArray(data.baseline) || typeof data.baseline !== 'object'
        || ![data.expected.saved, data.expected.savedOrder].every(v=>v === null || typeof v === 'string')
        || !Array.isArray(data.removed) || new Set(data.removed).size !== data.removed.length
        || data.removed.some(key=>!keyPattern.test(key) || !owns(data.baseline,key))) return null;
    return data;
  } catch { return null; }
}

function write(device: IStorageAdapter, key: string, bytes: string) {
  device.set(key, bytes);
  if (device.get(key) !== bytes) throw Error('DEVICE_REMOVAL_EVIDENCE_UNVERIFIED');
}

function preview(pair: Pair) {
  return buildPortableMyListPreviewV1(JSON.parse(pair.saved ?? '{}'),JSON.parse(pair.savedOrder ?? '[]'));
}

function sameRecord(a: PortableMyListItemV1, b: PortableMyListItemV1): boolean {
  const { order: _a, ...left } = a;
  const { order: _b, ...right } = b;
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Called while the existing transfer owns both scopes. Only matching, verified
 * account and device bytes establish provenance for subsequent local toggles. */
export function rememberDeviceMyListBaselineV1(root: IStorageAdapter, profileId: string, expected: Pair): void {
  const device = openReadyLibraryProfileV1(root,null).storage;
  const account = openReadyLibraryProfileV1(root,profileId).storage;
  if (!samePair(readPair(device),expected) || !samePair(readPair(account),expected)) return;
  const items = preview(expected);
  if (items.rejectedKeys.length > 0) return;
  const current = parse(device.get(KEY(profileId)),profileId);
  if (current && samePair(current.expected,expected) && current.removed.length === 0 && device.get(OWNER) === profileId) return;
  write(device,KEY(profileId),JSON.stringify({schemaVersion:1,profileId,baseline:items.records,expected,removed:[]} satisfies Ledger));
  write(device,OWNER,profileId);
}

/** Advances only after the ordinary two-key writer has successfully verified
 * the mutation. An interruption leaves mismatching bytes and no usable intent. */
export function recordDeviceMyListToggleV1(device: IStorageAdapter, before: Pair, key: string, removing: boolean): void {
  try {
    const profileId = device.get(OWNER);
    if (!profileId || !keyPattern.test(key)) return;
    const ledger = parse(device.get(KEY(profileId)),profileId);
    if (!ledger || !samePair(ledger.expected,before)) return;
    const after = readPair(device);
    const removed = ledger.removed.filter(old=>old !== key);
    if (removing && owns(ledger.baseline,key)) {
      const record = preview(before).records[key];
      if (record && sameRecord(record,ledger.baseline[key]!)) removed.push(key);
    }
    write(device,KEY(profileId),JSON.stringify({...ledger,expected:after,removed}));
  } catch { /* Library edits remain local. Unverified intent is never propagated. */ }
}

export function readDeviceRemovalEvidenceV1(root: IStorageAdapter, profileId: string): string | null {
  return openReadyLibraryProfileV1(root,null).storage.get(KEY(profileId));
}

export function verifiedDeviceMyListRemovalsV1(raw: string | null, profileId: string, current: Pair) {
  const ledger = parse(raw,profileId);
  if (!ledger || !samePair(ledger.expected,current)) return [];
  const active = preview(current).records;
  return ledger.removed.filter(key=>!owns(active,key)).map(key=>({key,record:ledger.baseline[key]!}));
}

/** Settle an already-verified removal before the reconciliation receipt moves
 * to completed. Recovery can repeat this local acknowledgement idempotently. */
export function settleDeviceRemovalEvidenceV1(root: IStorageAdapter, profileId: string, keys: readonly string[]): void {
  const device = openReadyLibraryProfileV1(root,null).storage;
  const ledger = parse(device.get(KEY(profileId)),profileId);
  if (!ledger) return;
  const removed = ledger.removed.filter(key=>!keys.includes(key));
  if (removed.length !== ledger.removed.length) write(device,KEY(profileId),JSON.stringify({...ledger,removed}));
}
