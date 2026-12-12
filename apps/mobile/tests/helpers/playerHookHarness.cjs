const assert = require('node:assert/strict');
/** Minimal effect/state scheduler: exercises real hooks without Android or a second renderer. */
function hookHarness() {
  const slots = []; let index = 0; let result; let hook; let props; let queued = false; let disposed = false;
  const effects = []; const layoutEffects = [];
  let inLayout = false; let layoutDirty = false;
  const same = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  const schedule = () => {
    if (disposed) return;
    if (inLayout) { layoutDirty = true; return; }
    if (queued) return;
    queued = true; queueMicrotask(() => { queued = false; if (!disposed) render(); });
  };
  const react = {
    useRef(value) { const at = index++; return slots[at] ??= { current: value }; },
    useState(value) {
      const at = index++; if (!slots[at]) slots[at] = { value: typeof value === 'function' ? value() : value };
      return [slots[at].value, next => {
        const value = typeof next === 'function' ? next(slots[at].value) : next;
        if (Object.is(value, slots[at].value)) return;
        slots[at].value = value; schedule();
      }];
    },
    useMemo(fn, deps) {
      const at = index++; if (!slots[at] || !same(slots[at].deps, deps)) slots[at] = { deps, value: fn() };
      return slots[at].value;
    },
    useCallback(fn, deps) {
      const at = index++; if (!slots[at] || !same(slots[at].deps, deps)) slots[at] = { deps, fn };
      return slots[at].fn;
    },
    // Test-only external-store support: read the snapshot during render,
    // subscribe after render, compare by Object.is, and clean up on disposal
    // or a changed subscribe function. No constant/no-op snapshot mock.
    useSyncExternalStore(subscribe, getSnapshot) {
      const at = index++;
      const value = getSnapshot();
      let slot = slots[at];
      if (!slot || slot.subscribe !== subscribe) {
        const previous = slot;
        slot = { subscribe, getSnapshot, value };
        slots[at] = slot;
        const current = slot;
        effects.push(() => {
          previous?.cleanup?.();
          if (disposed || slots[at] !== current) return;
          const notify = () => {
            if (disposed || slots[at] !== current) return;
            const next = current.getSnapshot();
            if (Object.is(next, current.value)) return;
            current.value = next;
            schedule();
          };
          current.cleanup = subscribe(notify);
          notify(); // Catch a snapshot change between render and subscription.
        });
      } else {
        slot.getSnapshot = getSnapshot;
        slot.value = value;
      }
      return value;
    },
    // Layout effects run after render and before passive effects, with cleanup
    // on dependency changes and disposal. A layout-triggered state update is
    // flushed synchronously before returning the committed result.
    useLayoutEffect(fn, deps) {
      const at = index++;
      if (!slots[at] || !same(slots[at].deps, deps)) {
        const previous = slots[at]; const current = { deps }; slots[at] = current;
        layoutEffects.push(() => { previous?.cleanup?.(); current.cleanup = fn(); });
      }
    },
    useEffect(fn, deps) {
      const at = index++;
      if (!slots[at] || !same(slots[at].deps, deps)) {
        const previous = slots[at]; slots[at] = { deps };
        effects.push(() => { previous?.cleanup?.(); slots[at].cleanup = fn(); });
      }
    },
  };
  function render() {
    let passes = 0;
    do {
      assert(++passes <= 50, 'Layout-effect render loop');
      layoutDirty = false; index = 0; result = hook(props);
      inLayout = true;
      try { while (layoutEffects.length) layoutEffects.shift()(); }
      finally { inLayout = false; }
      // Flush effects of this commit before a synchronous layout update.
      while (effects.length) effects.shift()();
    } while (layoutDirty && !disposed);
  }
  return { react, start(fn, input) { hook = fn; props = input; render(); },
    update(input) { props = input; render(); }, get result() { return result; },
    async settle() { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); },
    dispose() { disposed = true; for (const slot of slots) slot?.cleanup?.(); },
    assertMounted() { assert.equal(disposed, false); } };
}
module.exports = { hookHarness };
