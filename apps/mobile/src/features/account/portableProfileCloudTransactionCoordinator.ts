import { beginLibraryRuntimeTransitionFenceV1, isLibraryRuntimeTransitionActiveV1, type LibraryRuntimeTransitionLeaseV1, type DurablePlaybackTransitionV1 } from '../library/libraryRuntimeTransitionCoordinator';

type PortableProfileCloudTransaction<T> = () => Promise<T> | T;
type PortableProfileTransition<T> = (lease: LibraryRuntimeTransitionLeaseV1) => Promise<T> | T;

let transitionSequence = 0;
function nextTransitionOperationId(profileId: string): string {
  transitionSequence += 1;
  return `runtime-${Date.now()}-${transitionSequence}-${profileId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'profile'}`;
}

const transactionTails = new Map<string, Promise<void>>();
const transitionReservations = new Set<string>();
const retiredProfiles = new Set<string>();

export const PORTABLE_PROFILE_TRANSITION_RESERVED = 'PORTABLE_PROFILE_TRANSITION_RESERVED';

class PortableProfileTransitionReservedError extends Error {
  constructor() { super(PORTABLE_PROFILE_TRANSITION_RESERVED); }
}

/** Only coordinator admission rejection is an intentional transition stop.
 * A backend error with the same string is not a reservation rejection. */
export function isPortableProfileTransitionReservedError(error: unknown): boolean {
  return error instanceof PortableProfileTransitionReservedError;
}

function normalizeProfileId(profileId: string): string {
  const normalized = profileId.trim();
  if (!normalized) throw new Error('Portable profile cloud transaction requires a profile ID.');
  return normalized;
}

/**
 * Serializes complete PortableProfileV3 cloud transactions for one Orion
 * profile. My List, Watched and Viewing Activity share one Drive document, so
 * their read -> decide -> write/pull -> verify -> checkpoint sequences must not
 * interleave on the same device.
 *
 * Different Orion profiles remain independent. A rejected transaction never
 * poisons the queue for later work.
 */
export async function runPortableProfileCloudTransaction<T>(
  profileId: string,
  transaction: PortableProfileCloudTransaction<T>,
): Promise<T> {
  if (typeof transaction !== 'function') {
    throw new TypeError('Portable profile cloud transaction callback is required.');
  }

  const key = normalizeProfileId(profileId);
  if (transitionReservations.has(key) || retiredProfiles.has(key) || isLibraryRuntimeTransitionActiveV1(key)) {
    throw new PortableProfileTransitionReservedError();
  }
  return enqueuePortableProfileCloudTransaction(key, transaction);
}

async function enqueuePortableProfileCloudTransaction<T>(key: string, transaction: PortableProfileCloudTransaction<T>): Promise<T> {
  const previous = transactionTails.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  const tail = previous.catch(() => {}).then(() => current);
  transactionTails.set(key, tail);

  await previous.catch(() => {});
  try {
    return await transaction();
  } finally {
    release();
    if (transactionTails.get(key) === tail) transactionTails.delete(key);
  }
}

/** A reservation begins synchronously, before draining all previously admitted
 * transactions. Once drained, the coordinator acquires the requested local
 * library writer scopes and passes the verified lease to the transition. The
 * caller remains responsible for account-lifecycle authorization and for
 * arranging a fresh sync after release when appropriate. Never call the public
 * transaction API recursively for this profile from inside the transition. */
export async function runExclusivePortableProfileCloudTransition<T>(
  profileId: string,
  transition: PortableProfileTransition<T>,
  libraryScopes?: readonly (string | null)[],
  afterRelease?: (result: T, deferredWritesSucceeded: boolean) => T,
  beforeDeferredWrite?: (assertHeld: () => void) => void,
  durablePlayback?: DurablePlaybackTransitionV1,
): Promise<T> {
  if (typeof transition !== 'function') throw new TypeError('Portable profile transition callback is required.');
  const key = normalizeProfileId(profileId);
  const requestedScopes = libraryScopes ?? [key];
  if (!Array.isArray(requestedScopes) || requestedScopes.length === 0) {
    throw new Error('LIBRARY_RUNTIME_TRANSITION_SCOPES_REQUIRED');
  }
  const scopes = [...new Set([key, ...requestedScopes])];
  for (const scope of scopes) {
    if (scope !== null && (typeof scope !== 'string' || !scope.trim() || scope.trim() !== scope)) {
      throw new Error('LIBRARY_RUNTIME_TRANSITION_INVALID_PROFILE');
    }
  }
  const accountKeys = scopes.filter((scope): scope is string => scope !== null);
  if (accountKeys.some(scope => transitionReservations.has(scope) || retiredProfiles.has(scope))
      || scopes.some(scope => isLibraryRuntimeTransitionActiveV1(scope))) {
    throw new PortableProfileTransitionReservedError();
  }
  // Reserve all affected account queues synchronously. A secondary scope must
  // never be fenced while a previously admitted Cloud write is still running.
  for (const scope of accountKeys) transitionReservations.add(scope);
  try {
    await Promise.all(accountKeys.map(scope => transactionTails.get(scope) ?? Promise.resolve()));
    const lease = beginLibraryRuntimeTransitionFenceV1(scopes, nextTransitionOperationId(key), 'transitioning', Date.now(), beforeDeferredWrite, durablePlayback);
    let result: T;
    let deferredWritesSucceeded: boolean;
    try { result = await transition(lease); }
    finally { deferredWritesSucceeded = lease.release(); }
    // Keep Cloud admission closed until the successful transition result has
    // accounted for the final replay, including writes queued after an explicit flush.
    return afterRelease ? afterRelease(result, deferredWritesSucceeded) : result;
  } finally {
    for (const scope of accountKeys) transitionReservations.delete(scope);
  }
}

export function isPortableProfileCloudTransitionReserved(profileId: string): boolean {
  const key = normalizeProfileId(profileId);
  return transitionReservations.has(key) || retiredProfiles.has(key) || isLibraryRuntimeTransitionActiveV1(key);
}

/** Retire only after successful secure session removal, while exclusive. */
export function retirePortableProfileCloudSession(profileId: string): void {
  const key = normalizeProfileId(profileId);
  if (!transitionReservations.has(key)) throw new Error('Account retirement requires an exclusive transition.');
  retiredProfiles.add(key);
}

/** A newly authenticated session may use the same account again. */
export function activatePortableProfileCloudSession(profileId: string): void {
  const key = normalizeProfileId(profileId);
  if (transitionReservations.has(key)) throw new PortableProfileTransitionReservedError();
  retiredProfiles.delete(key);
}
