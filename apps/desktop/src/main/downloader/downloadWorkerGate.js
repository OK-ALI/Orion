// Serialize Resume for each task and wait for its paused worker to close.
function createDownloadWorkerGate({ stopTimeoutMs = 10000 } = {}) {
  const starts = new Map();
  const stops = new Map();

  function pause(id, proc) {
    const start = starts.get(id);
    if (start) start.cancelled = true;
    if (!proc || stops.get(id)?.proc === proc) return;
    const stop = { proc, done: null };
    stop.done = new Promise(resolve => proc.once('close', () => {
      if (stops.get(id) === stop) stops.delete(id);
      resolve();
    }));
    stops.set(id, stop);
  }

  async function waitForStop(id) {
    const stop = stops.get(id);
    if (!stop) return;
    let timeout;
    try {
      await Promise.race([
        stop.done,
        new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('The paused downloader is still closing. Try Resume again shortly.')), stopTimeoutMs); }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }

  function resume(id, start) {
    if (starts.has(id)) return starts.get(id).promise;
    const state = { cancelled: false, promise: null };
    state.promise = Promise.resolve().then(() => start(() => state.cancelled)).finally(() => {
      if (starts.get(id) === state) starts.delete(id);
    });
    starts.set(id, state);
    return state.promise;
  }

  return { pause, resume, waitForStop };
}

module.exports = { createDownloadWorkerGate };
