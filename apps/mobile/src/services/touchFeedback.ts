import { useSyncExternalStore } from 'react';
import { NativeModules, Platform } from 'react-native';

type Feedback = 'tap' | 'toggleOn' | 'toggleOff' | 'section' | 'confirm';

interface AndroidTouchFeedback {
  initiallyEnabled: boolean;
  setEnabled(enabled: boolean): Promise<boolean>;
  perform(kind: Feedback, reactTag: number): void;
}

const native = Platform.OS === 'android'
  ? NativeModules?.OrionTouchFeedback as AndroidTouchFeedback | undefined
  : undefined;

export const touchFeedbackAvailable = typeof native?.setEnabled === 'function'
  && typeof native?.perform === 'function';

let snapshot = { enabled: native?.initiallyEnabled === true, saving: false, failed: false };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const read = () => snapshot;

function publish(next: typeof snapshot) {
  snapshot = next;
  for (const listener of listeners) listener();
}

export function useTouchFeedback() {
  return useSyncExternalStore(subscribe, read, read);
}

export async function setTouchFeedbackEnabled(enabled: boolean) {
  if (!native || !touchFeedbackAvailable || snapshot.saving || enabled === snapshot.enabled) return;
  publish({ ...snapshot, saving: true, failed: false });
  try {
    const saved = await native.setEnabled(enabled);
    publish({ enabled: saved ? enabled : snapshot.enabled, saving: false, failed: !saved });
    if (saved && enabled) playTouchFeedback('toggleOn');
  } catch {
    publish({ ...snapshot, saving: false, failed: true });
  }
}

export function playTouchFeedback(kind: Feedback, target?: number | string) {
  if (!snapshot.enabled || snapshot.saving || !touchFeedbackAvailable) return;
  try {
    const tag = Number(target);
    native?.perform(kind, Number.isSafeInteger(tag) && tag > 0 ? tag : 0);
  } catch {
    // Feedback must never block the action if the native bridge is unavailable.
  }
}
