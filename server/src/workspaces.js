import { randomUUID } from 'node:crypto';

// Rule 13: a workspace id keeps one visitor's state apart from another's. Per workspace: the
// injected incidents, the relabel switch, the recent actions. Bounded in count, size and age.
export const WORKSPACE_RE = /^[a-z0-9-]{1,40}$/;
export const DEFAULT_WORKSPACE = 'default';
export const MAX_RUNS = 20;
export const MAX_INJECTED = 200;

export function workspaceFrom(req) {
  const raw = req.headers['x-workspace'];
  if (raw === undefined) return DEFAULT_WORKSPACE;
  return typeof raw === 'string' && WORKSPACE_RE.test(raw) ? raw : null;
}

export function createWorkspaces({ max = 500, ttlMs = 60 * 60 * 1000, now = Date.now } = {}) {
  const map = new Map(); // id -> { runs, injected, relabel, seq, at }
  const sweep = () => {
    const t = now();
    // Evict by oldest TOUCH (insertion order lies: a long-lived active workspace is touched
    // constantly), and consider every entry — no early break.
    const expired = [...map.entries()].filter(([, v]) => t - v.at > ttlMs).sort((a, b) => a[1].at - b[1].at);
    for (const [id] of expired) map.delete(id);
    const byAge = [...map.entries()].sort((a, b) => a[1].at - b[1].at);
    while (map.size > max) { const [id] = byAge.shift(); map.delete(id); }
  };
  const blank = () => ({ runs: [], injected: [], relabel: true, seq: 0, at: now() });
  return {
    state(id) {
      sweep();
      let v = map.get(id);
      if (!v) { v = blank(); map.set(id, v); }
      v.at = now();
      return v;
    },
    runs(id) { sweep(); const v = map.get(id); return { workspace: id, runs: v ? v.runs : [] }; },
    record(id, run) {
      const v = this.state(id);
      v.seq += 1;
      // New gateway/chat runs receive these fields during exchange construction; keep legacy records compatible.
      const recorded = { id: run.trace?.runId ?? run.id ?? randomUUID(), ...run, n: v.seq, ...(run.at !== undefined || run.trace?.at !== undefined ? { at: run.at ?? run.trace.at } : {}) };
      if (recorded.trace) {
        recorded.trace = { ...recorded.trace, runId: recorded.id, traceparent: recorded.traceparent ?? recorded.trace.traceparent };
        if (recorded.at !== undefined) recorded.trace.at ??= recorded.at;
      }
      v.runs = [...v.runs, recorded].slice(-MAX_RUNS);
      sweep();
      return v.runs;
    },
    resetWorkspace(id) { map.delete(id); },
    size() { return map.size; },
  };
}
