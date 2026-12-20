import type { AppIconCapability, AppIconId, AppIconResult } from './appIconNative';

type Phase = 'loading' | 'ready' | 'unsupported' | 'unavailable' | 'blocked';
type Snapshot = {
  phase: Phase;
  active: AppIconId | null;
  pending: AppIconId | null;
  busy: boolean;
  notice: string | null;
};

export function canApplyAppIcon(state: Snapshot): boolean {
  return state.phase === 'ready' && !state.busy && state.pending !== null && state.pending !== state.active;
}

export function appIconColumnCount(width: number, fontScale: number): 1 | 2 {
  return width >= 288 && fontScale <= 1.25 ? 2 : 1;
}

const EMPTY: Snapshot = { phase: 'loading', active: null, pending: null, busy: false, notice: null };

export class AppIconSettingsSession {
  private state = EMPTY;
  private listeners = new Set<() => void>();
  private focused = false;
  private foreground = false;
  private epoch = 0;
  private inFlight = false;
  private refreshQueued = false;

  constructor(private readonly capability: AppIconCapability) {}

  get canRefresh() { return this.capability.kind === 'supported'; }

  getSnapshot = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  open(foreground: boolean) {
    this.focused = true;
    this.setForeground(foreground);
  }

  close() {
    this.focused = false;
    this.foreground = false;
    this.epoch++;
    this.refreshQueued = false;
    this.publish(EMPTY);
  }

  setForeground(foreground: boolean) {
    if (!this.focused || this.foreground === foreground) return;
    this.foreground = foreground;
    this.epoch++;
    if (foreground) void this.refresh();
    else this.publish({ ...this.state, busy: true });
  }

  select(id: AppIconId) {
    if (!this.isCurrent(this.epoch) || this.state.phase !== 'ready' || this.state.busy) return;
    this.publish({ ...this.state, pending: id, notice: null });
  }

  async refresh(): Promise<void> {
    if (!this.focused || !this.foreground) return;
    if (this.capability.kind !== 'supported') {
      const unsupported = this.capability.kind === 'unsupported';
      this.publish({
        ...EMPTY, phase: this.capability.kind,
        active: unsupported ? 'classic' : null, pending: unsupported ? 'classic' : null,
      });
      return;
    }
    this.publish({ ...this.state, busy: true });
    if (this.inFlight) {
      this.refreshQueued = true;
      return;
    }
    this.inFlight = true;
    const ticket = this.epoch;
    const { native } = this.capability;
    try {
      const reconciliation = await native.reconcile().catch(() => null);
      const actual = await native.readState().catch(() => null);
      if (!this.isCurrent(ticket)) return;
      const ready = reconciliation?.canSwitch === true && actual?.canSwitch === true
        && reconciliation.activeId === actual.activeId;
      this.publishActual(actual, ready, null);
    } finally {
      this.finish();
    }
  }

  async apply(): Promise<void> {
    const desired = this.state.pending;
    if (!desired || !this.isCurrent(this.epoch) || this.inFlight
        || this.capability.kind !== 'supported' || !canApplyAppIcon(this.state)) return;

    this.inFlight = true;
    const ticket = this.epoch;
    const { native } = this.capability;
    this.publish({ ...this.state, busy: true, notice: null });
    try {
      const result = await native.applyIcon(desired).catch(() => null);
      const actual = await native.readState().catch(() => null);
      if (!this.isCurrent(ticket)) return;
      const confirmed = (result?.status === 'applied' || result?.status === 'unchanged')
        && result.activeId === desired && actual?.activeId === desired
        && (actual.status === 'ready' || actual.status === 'policyBlocked');
      this.publishActual(actual, confirmed && result.canSwitch, confirmed
        ? 'App icon applied. Your launcher may take a moment to refresh.'
        : 'Orion could not confirm the icon change. Refresh the icon status before trying again.');
    } finally {
      this.finish();
    }
  }

  private isCurrent(ticket: number) {
    return this.focused && this.foreground && ticket === this.epoch;
  }

  private finish() {
    this.inFlight = false;
    if (this.refreshQueued) {
      this.refreshQueued = false;
      void this.refresh();
    }
  }

  private publishActual(actual: AppIconResult<'readState'> | null, allowSwitching: boolean, notice: string | null) {
    const active = actual?.activeId ?? null;
    const previousPending = this.state.pending;
    const keepPending = previousPending !== null
      && (this.state.active === null || previousPending !== this.state.active);
    const phase = actual?.status === 'unsupported' ? 'unsupported'
      : !actual || actual.status === 'unavailable' ? 'unavailable'
      : allowSwitching && actual.canSwitch ? 'ready' : 'blocked';
    this.publish({
      phase, active, pending: phase === 'unsupported' ? active : keepPending ? previousPending : active,
      busy: false, notice,
    });
  }

  private publish(state: Snapshot) {
    this.state = state;
    this.listeners.forEach(listener => listener());
  }
}
