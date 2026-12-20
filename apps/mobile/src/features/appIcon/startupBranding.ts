import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ImageSourcePropType } from 'react-native';
import { resolveAppIconCapability, type AppIconId } from '../settings/appIconNative';

export const STARTUP_MARKS: Readonly<Record<AppIconId, ImageSourcePropType>> = {
  classic: require('../../../assets/app-icons/startup/Orion-Classic-Startup.png'),
  nebula: require('../../../assets/app-icons/startup/Orion-Nebula-Startup.png'),
  minimal: require('../../../assets/app-icons/startup/Orion-Minimal-Startup.png'),
  layer: require('../../../assets/app-icons/startup/Orion-Layer-Startup.png'),
  orbit: require('../../../assets/app-icons/startup/Orion-Orbit-Startup.png'),
  infinity: require('../../../assets/app-icons/startup/Orion-Infinity-Startup.png'),
};

export const CLASSIC_STARTUP_MARK: AppIconId = 'classic';
const IDENTITY_WAIT_MS = 160;

async function readVerifiedIdentity(): Promise<AppIconId | null> {
  try {
    const capability = resolveAppIconCapability();
    if (capability.kind !== 'supported') return null;
    const result = await capability.native.readState();
    return result.status === 'ready' ? result.activeId : null;
  } catch {
    return null;
  }
}

export function useStartupBranding() {
  const [candidate, setCandidate] = useState<AppIconId | null>(null);
  const attempt = useRef({
    closed: false,
    frozen: false,
    candidate: null as AppIconId | null,
    imageFailed: false,
    read: null as Promise<AppIconId | null> | null,
  });

  useLayoutEffect(() => {
    const current = attempt.current;
    current.closed = false;
    return () => { current.closed = true; };
  }, []);

  useEffect(() => {
    const current = attempt.current;
    if (current.frozen) return;
    let subscribed = true;
    // Replay of the mount effect reuses the same read for this intro.
    current.read ??= readVerifiedIdentity();
    void current.read.then(id => {
      if (!subscribed || current.closed || current.frozen || id === null) return;
      current.candidate = id;
      setCandidate(id);
    });
    return () => { subscribed = false; };
  }, []);

  const reportImageReadiness = useCallback((id: AppIconId, ready: boolean) => {
    const current = attempt.current;
    if (!current.closed && !current.frozen && current.candidate === id) {
      current.imageFailed = !ready;
    }
  }, []);

  const waitForIdentity = useCallback(() => {
    const current = attempt.current;
    current.read ??= readVerifiedIdentity();
    return new Promise<boolean>(resolve => {
      const proceed = () => resolve(!current.closed);
      const deadline = setTimeout(proceed, IDENTITY_WAIT_MS);
      void current.read?.then(() => {
        clearTimeout(deadline);
        proceed();
      });
    });
  }, []);

  const freeze = useCallback(() => {
    const current = attempt.current;
    if (current.closed || current.frozen) return undefined;
    current.frozen = true;
    return current.imageFailed ? CLASSIC_STARTUP_MARK : current.candidate ?? CLASSIC_STARTUP_MARK;
  }, []);

  return { candidate, reportImageReadiness, waitForIdentity, freeze };
}
