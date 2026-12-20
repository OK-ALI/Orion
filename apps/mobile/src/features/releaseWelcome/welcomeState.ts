export const RELEASE = '4.0.0';
export const NEXT_RELEASE = '4.1.0';
export type WelcomeRelease = typeof RELEASE | typeof NEXT_RELEASE;
export const WELCOME_KEY = 'orion.mobile.releaseWelcome.v1';
export const TEST_KEY = 'orion.mobile.releaseWelcome.qualification.v1';
export interface WelcomeStorage { get(key: string): string | null; set(key: string, value: string): void }
export interface Installation { version: string; firstInstallTime: number; lastUpdateTime: number }
export interface WelcomeRecord { schemaVersion: 1; lastCompletedReleaseWelcome: string | null; installation: 'upgrade' | 'fresh' | null; qualificationRequest?: string }
function welcomeKey(qualification: boolean, release: WelcomeRelease): string {
  if (release === NEXT_RELEASE) return qualification ? TEST_KEY + '.4.1' : WELCOME_KEY + '.4.1';
  return qualification ? TEST_KEY : WELCOME_KEY;
}

export function normalizeWelcome(raw: string | null, release: WelcomeRelease = RELEASE): WelcomeRecord {
  try { const v = JSON.parse(raw || '{}'); return { schemaVersion: 1, lastCompletedReleaseWelcome: v.lastCompletedReleaseWelcome === release ? release : null, installation: v.installation === 'upgrade' || v.installation === 'fresh' ? v.installation : null, ...(typeof v.qualificationRequest === 'string' && /^[a-z0-9-]{1,64}$/.test(v.qualificationRequest) ? { qualificationRequest: v.qualificationRequest } : {}) }; } catch { return { schemaVersion: 1, lastCompletedReleaseWelcome: null, installation: null }; }
}
export function resolveWelcome(storage: WelcomeStorage, facts: Installation, qualification = false, release: WelcomeRelease = RELEASE): boolean {
  const key = welcomeKey(qualification, release); const state = normalizeWelcome(storage.get(key), release);
  if (state.lastCompletedReleaseWelcome === release) return false;
  if (!qualification && facts.version !== release) return false;
  if (!state.installation) {
    if (!qualification && (!Number.isSafeInteger(facts.firstInstallTime) || facts.firstInstallTime <= 0 || !Number.isSafeInteger(facts.lastUpdateTime) || facts.lastUpdateTime < facts.firstInstallTime)) return false;
    state.installation = qualification || facts.lastUpdateTime > facts.firstInstallTime ? 'upgrade' : 'fresh';
    storage.set(key, JSON.stringify(state));
  }
  return state.installation === 'upgrade';
}
export function completeWelcome(storage: WelcomeStorage, qualification: boolean, release: WelcomeRelease = RELEASE): void {
  const key = welcomeKey(qualification, release);
  storage.set(key, JSON.stringify({ ...normalizeWelcome(storage.get(key), release), lastCompletedReleaseWelcome: release }));
  if (normalizeWelcome(storage.get(key), release).lastCompletedReleaseWelcome !== release) throw new Error('WELCOME_WRITE_FAILED');
}


/** Completed welcomes and known fresh installs retain the ordinary synchronous startup path. */
export function shouldCheckWelcome(storage: WelcomeStorage, productVersion: string | undefined, qualification = false, release: WelcomeRelease = RELEASE): boolean {
  if (!qualification && productVersion !== release) return false;
  const state = normalizeWelcome(storage.get(welcomeKey(qualification, release)), release);
  return state.lastCompletedReleaseWelcome !== release && state.installation !== 'fresh';
}
