// Keeps only the latest rect per id and applies them all once per flush.
function createCoalescer(apply, schedule) {
  const pending = new Map();
  let queued = false;
  return {
    push(id, rect) {
      pending.set(id, rect);
      if (queued) return;
      queued = true;
      schedule(() => {
        queued = false;
        const batch = [...pending];
        pending.clear();
        for (const [i, r] of batch) apply(i, r);
      });
    },
    drop(id) { pending.delete(id); },
  };
}
module.exports = { createCoalescer };
