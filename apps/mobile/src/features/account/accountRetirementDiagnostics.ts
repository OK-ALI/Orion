type RetirementMetric = 'captures' | 'observations' | 'journalReads' | 'journalDecodes'
  | 'serializationMs' | 'digestMs';
export type RetirementStage = 'started' | 'preserving' | 'receipt-prepared' | 'session-deletion-requested'
  | 'session-absence-verified' | 'receipt-settled' | 'local-profile-admitted' | 'failed';

export function createRetirementDiagnostics(owner: 'sign-out' | 'startup') {
  const started = performance.now();
  let last = started;
  const counts: Record<RetirementMetric, number> = {
    captures: 0, observations: 0, journalReads: 0, journalDecodes: 0, serializationMs: 0, digestMs: 0,
  };
  return {
    add(metric: RetirementMetric, amount = 1) { counts[metric] += amount; },
    stage(stage: RetirementStage) {
      const now = performance.now();
      // This allowlisted record contains neither storage names nor user data.
      try {
        console.info('[Orion retirement]', {
          owner, stage, elapsedMs: Math.round(now - started), stageMs: Math.round(now - last),
          ...counts, serializationMs: Math.round(counts.serializationMs), digestMs: Math.round(counts.digestMs),
        });
      } catch { /* Losing a diagnostic must not change a retirement outcome. */ }
      last = now;
    },
  };
}

export type RetirementDiagnostics = ReturnType<typeof createRetirementDiagnostics>;

export type LibraryRecoveryStage = 'checking' | 'preparing' | 'securing' | 'verifying' | 'finishing' | 'complete';

export type LibraryOperationStage = 'waiting-for-account-check' | 'checking' | 'preparing' | 'preserving' | 'applying' | 'verifying'
  | 'stopping-cloud' | 'signing-out' | 'activating-local';
export type ReportLibraryOperation = (stage: LibraryOperationStage) => void;

export const libraryOperationCopy: Record<LibraryOperationStage, string> = {
  'waiting-for-account-check': 'Waiting for the account check to finish…',
  checking: 'Checking your saved information…',
  preparing: 'Preparing your Local Library…',
  preserving: 'Preserving existing records…',
  applying: 'Applying selected collection changes…',
  verifying: 'Verifying your Library…',
  'stopping-cloud': 'Stopping Orion Cloud synchronization…',
  'signing-out': 'Completing Google sign-out…',
  'activating-local': 'Activating Local Profile…',
};

export function publishLibraryOperationStage(report: ReportLibraryOperation | undefined, stage: LibraryOperationStage): void {
  try { report?.(stage); } catch { /* Presentation must not change the transaction outcome. */ }
}
