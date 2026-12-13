// Keep progress writes off the tool path and allow at most one in flight per task.
export function taskCheckpoints(write: () => Promise<void>, onError: () => void, intervalMs = 2000) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<void> | undefined;
  let pending = false;
  let stopped = false;
  let reported = false;

  function schedule() {
    if (stopped || !pending || timer || saving) return;
    timer = setTimeout(() => {
      timer = undefined;
      pending = false;
      saving = Promise.resolve().then(write).catch(() => {
        if (!reported) {
          reported = true;
          onError();
        }
      }).finally(() => {
        saving = undefined;
        schedule();
      });
    }, intervalMs);
  }

  return {
    changed() {
      pending = true;
      schedule();
    },
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await saving;
    },
  };
}
