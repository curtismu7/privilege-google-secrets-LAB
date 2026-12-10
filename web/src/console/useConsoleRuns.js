import { useCallback, useEffect, useRef, useState } from "react";
import { useRevealedHops } from "../agent-run/useRevealedHops";
import useChatResume from "../agent-run/useChatResume";
import { clearChat } from "../agent-run/chatResume";
import { decisionFor, idPrefix, labelRun } from "./consoleAdapter";
import { workspaceId } from "../workspace";

export const EMPTY = { runIds: [], hops: [], trace: [], tokens: [] };
const selectionKey = (prefix) => `${prefix}:selected-console-run`;
const draftKey = (prefix) => `${prefix}:console-draft`;

async function bodyOf(response) {
  const body = await response.json();
  // Chat's legacy `ok` is an action verdict, not transport success: false also covers help (run=null).
  if (!response.ok) throw new Error(body.message || body.detail || body.error || "The action failed.");
  return body;
}
const validRun = (run) => run?.runIds?.length === 1 && typeof run.runIds[0] === "string"
  && Array.isArray(run.hops) && Array.isArray(run.trace) && run.trace.length === 1
  && run.trace[0]?.source === "mock" && run.trace[0]?.runId === run.runIds[0]
  && run.hops.every((hop) => hop.source === "mock" && Array.isArray(hop.stages) && hop.stages.every((stage) => stage.basis === "checked"));

// All gateway actions in this lab are Mock, including while the saved Real hub snapshot is visible.
// Loading/selecting an old run performs GETs only. Only Send and an explicit direct Run action POST.
export default function useConsoleRuns({ fetcher, mode }) {
  const prefix = idPrefix(workspaceId());
  const api = useRef(fetcher); api.current = fetcher;
  const [run, setRun] = useState(EMPTY);
  const [runs, setRuns] = useState([]);
  const [turns, setTurns] = useState([]);
  const [presentationEpoch, setPresentationEpoch] = useState(0);
  const [draft, setDraftState] = useState(() => {
    try { return sessionStorage.getItem(draftKey(prefix)) || ""; } catch { return ""; }
  });
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [evidenceError, setEvidenceError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [fresh, setFresh] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const [latestTurn, setLatestTurn] = useState(null);
  const flight = useRef(false);
  const externalBusy = useRef(false);
  const chatOperation = useRef(null);
  const resetOperation = useRef(null);
  const generation = useRef(0);
  const historyGeneration = useRef(0);
  const evidenceTarget = useRef(null);
  const restoreOperation = useRef(null);
  const draftRevision = useRef(0);
  const remember = useCallback((entries) => {
    const additions = (Array.isArray(entries) ? entries : [entries]).filter((entry) => typeof entry?.id === "string" && (entry.ordinal === null || (Number.isInteger(entry.ordinal) && entry.ordinal > 0)));
    if (!additions.length) return;
    setRuns((old) => {
      const merged = [...old];
      for (const entry of additions) {
        const at = merged.findIndex((item) => item.id === entry.id);
        if (at >= 0) merged.splice(at, 1, { ...merged[at], ...entry });
        else merged.push(entry);
      }
      // server/src/workspaces.js retains the latest 20. Late list responses merge in ordinal order,
      // including records completed after that request began; Reset separately rejects stale data.
      return merged.sort((a, b) => (a.ordinal ?? 0) - (b.ordinal ?? 0)).slice(-20);
    });
  }, []);
  const live = useRevealedHops({
    hops: run.hops, runKey: `${prefix}:${run.runIds[0] || "empty"}:${epoch}`,
    animate: fresh, intervalMs: 900,
  });
  const modeRef = useRef(mode);
  const modeChanged = modeRef.current != null && modeRef.current !== mode;
  const presentation = modeChanged ? { run: EMPTY, shown: [], selected: null, decision: null } : { run, shown: live.shown, selected, decision: evidenceError ? null : decisionFor({ hops: run.hops }) };
  useEffect(() => {
    if (modeRef.current === mode) return;
    // Initial mode discovery is not a user-initiated Mock/Real switch: do not discard a run
    // that restored while the mode was still unknown. An actual switch remains unrun below.
    if (modeRef.current == null) { modeRef.current = mode; return; }
    modeRef.current = mode;
    // Preserve stored records/chat, but a mode change is a fresh, visibly unrun diagram.
    ++generation.current; evidenceTarget.current = null;
    setRun({ ...EMPTY }); setSelected(null); setLatestTurn(null); setActionError(null); setEvidenceError(null);
    setFresh(false); setEpoch((value) => value + 1); setPresentationEpoch((value) => value + 1);
  }, [mode]);
  useChatResume({ labId: prefix, turns, setTurns, mode, modeKnown: mode != null });
  useEffect(() => {
    try { if (draft) sessionStorage.setItem(draftKey(prefix), draft); else sessionStorage.removeItem(draftKey(prefix)); } catch { /* the mounted draft is still usable */ }
  }, [prefix, draft]);
  const setDraft = useCallback((value) => { ++draftRevision.current; setDraftState(String(value ?? "")); }, []);

  const persist = useCallback((next) => {
    try { sessionStorage.setItem(selectionKey(prefix), next.runIds[0]); } catch { /* in-memory selection still works */ }
  }, [prefix]);

  const selectId = useCallback(async (id, { reveal = false, preserveActionError = false } = {}) => {
    if (!id || flight.current || externalBusy.current) return false;
    const request = ++generation.current;
    evidenceTarget.current = { kind: "run", id };
    setFresh(false); setEvidenceError(null); if (!preserveActionError) setActionError(null); setSelected(null);
    try {
      const next = await bodyOf(await api.current(`/api/console-data?run_id=${encodeURIComponent(id)}`));
      if (request !== generation.current) return false;
      if (!validRun(next)) throw new Error("The selected record is not a complete checked Mock run.");
      setRun(next); setFresh(reveal); setLatestTurn(null); persist(next);
      return true;
    } catch (cause) {
      if (request === generation.current) setEvidenceError(cause.message || String(cause));
      return false;
    }
  }, [persist]);

  const restore = useCallback(async ({ preserveActionError = false, internal = false } = {}) => {
    if (!internal && (flight.current || externalBusy.current)) return false;
    const operation = {};
    restoreOperation.current = operation;
    const request = ++generation.current;
    const historyRequest = ++historyGeneration.current;
    evidenceTarget.current = { kind: "list" };
    setEvidenceError(null); if (!preserveActionError) setActionError(null);
    let wanted = null;
    try { wanted = sessionStorage.getItem(selectionKey(prefix)); } catch { /* server data remains available */ }
    try {
      const all = await bodyOf(await api.current("/api/console-data"));
      const ids = Array.isArray(all.runIds) ? all.runIds.filter((id, index) => typeof id === "string" && all.trace?.[index]?.runId === id && all.runIds.indexOf(id) === index && (!all.runOrdinals || (Number.isInteger(all.runOrdinals[index]) && all.runOrdinals[index] > 0))) : [];
      if (historyRequest === historyGeneration.current) remember(ids.map((id, position) => {
        const entry = labelRun(all, all.runIds.indexOf(id));
        return all.runOrdinals ? entry : { ...entry, ordinal: position + 1 };
      }));
      // An overlapping action owns selection. Its history is still merged, never the old list's active run.
      if (request !== generation.current) return false;
      const id = ids.includes(wanted) ? wanted : ids.at(-1);
      if (id) return selectId(id, { preserveActionError });
      if (evidenceTarget.current?.kind === "list") evidenceTarget.current = null;
      return true;
    } catch (cause) {
      if (request === generation.current) setEvidenceError(cause.message || String(cause));
      return false;
    } finally {
      if (restoreOperation.current === operation) restoreOperation.current = null;
    }
  }, [prefix, selectId, remember]);

  useEffect(() => {
    restore({ internal: true });
    return () => { generation.current++; evidenceTarget.current = null; };
  }, [restore]);

  const setExternalBusy = useCallback((working) => {
    externalBusy.current = Boolean(working);
    setBusy(flight.current || externalBusy.current);
    return working ? { generation: generation.current, historyGeneration: historyGeneration.current } : null;
  }, []);

  const ask = useCallback(async (value) => {
    const text = String(value ?? draft).trim();
    if (!text || flight.current || externalBusy.current) return false;
    const operation = {};
    chatOperation.current = operation;
    flight.current = true; setBusy(true); setActionError(null); setEvidenceError(null); setFresh(false);
    const request = ++generation.current;
    const historyRequest = historyGeneration.current;
    const id = `turn-${request}`;
    const working = { id, you: text, text: "", working: true, who: "Mock Hubs agent" };
    setTurns((old) => [...old, working]); setDraft("");
    const draftBefore = draft;
    const draftStarted = draftRevision.current;
    const settle = (extra) => setTurns((old) => old.map((turn) => turn.id === id ? { ...turn, working: false, ...extra } : turn));
    try {
      const response = await bodyOf(await api.current("/api/chat", { method: "POST", body: JSON.stringify({ message: text }) }));
      const next = response.run?.console;
      if (next?.runIds?.length && (!validRun(next) || !Number.isInteger(next.runOrdinals?.[0]) || next.runOrdinals[0] < 1)) throw new Error("The response was not a complete checked Mock run.");
      const current = request === generation.current;
      if (next?.runIds?.length) {
        if (historyRequest !== historyGeneration.current) {
          settle({ text: "The action completed before Reset and was not added to the cleared history.", status: "nomatch" });
          return true;
        }
        remember(labelRun(next, 0));
        if (current) {
          setRun(next); setFresh(true); setSelected(null); setLatestTurn(id); persist(next);
          settle({ text: response.reply, outcome: decisionFor({ hops: next.hops }).outcome, steps: [], call: { hops: next.hops } });
        } else settle({ text: response.reply, outcome: decisionFor({ hops: next.hops }).outcome, status: "nomatch" });
      } else {
        // Help without a run does not clear a different mode's already-cleared presentation.
        if (current) setLatestTurn(id);
        settle({ text: response.reply, status: "nomatch" });
      }
      return true;
    } catch (cause) {
      const message = cause.message || String(cause);
      settle({ text: `The action could not run: ${message}`, status: "error" });
      if (request === generation.current) {
        if (draftRevision.current === draftStarted) setDraftState((value) => value || draftBefore || text);
        setActionError(message);
      }
      return false;
    } finally {
      if (chatOperation.current === operation) {
        chatOperation.current = null; flight.current = false; setBusy(externalBusy.current);
      }
    }
  }, [draft, persist, remember]);

  const direct = useCallback((result) => {
    if (!result?.run?.runIds?.length || !validRun(result.run) || !Number.isInteger(result.run.runOrdinals?.[0]) || result.run.runOrdinals[0] < 1) return;
    // GatewayCards supplies opaque start metadata. Reset invalidates history; a display-mode switch
    // leaves the valid Mock record selectable without restoring its old active presentation.
    if (result.historyGeneration !== historyGeneration.current) return;
    remember(labelRun(result.run, 0, true));
    if (!Number.isInteger(result.generation) || result.generation !== generation.current) return;
    ++generation.current;
    setRun(result.run); setFresh(true); setSelected(null); setLatestTurn(null); setEvidenceError(null); setActionError(null); persist(result.run);
  }, [persist, remember]);

  const resetPending = useRef(null);
  const reset = useCallback(() => {
    if (resetPending.current) return resetPending.current;
    const pending = (async () => {
      // TopMenu's synchronous bridge cannot await this coordinator. Report an actual busy state,
      // not a false success; the caller waits for the acknowledged reset without double-submitting.
      if (flight.current || externalBusy.current) {
        setActionError("Reset is waiting for the current action to finish. Press Reset again once it has finished; nothing was cleared.");
        return false;
      }
      const operation = {};
      resetOperation.current = operation;
      const request = ++generation.current;
      const resetHistory = ++historyGeneration.current;
      flight.current = true; setBusy(true); setFresh(false); live.skip(); evidenceTarget.current = null;
      // Restart reveal immediately; a slow reset must not resume the run it is clearing.
      setEpoch((value) => value + 1);
      try {
        await bodyOf(await api.current("/api/reset", { method: "POST", body: "{}" }));
        // The server acknowledgement is authoritative even if display mode changed while pending.
        // Stale pre-Reset list/chat/direct responses are rejected by the new history generation.
        ++generation.current; ++historyGeneration.current;
        setRun({ ...EMPTY }); setRuns([]); setTurns([]); setDraft(""); setSelected(null);
        setLatestTurn(null); setActionError(null); setEvidenceError(null); setEpoch((value) => value + 1);
        clearChat(prefix);
        try { sessionStorage.removeItem(selectionKey(prefix)); } catch { /* memory cleared */ }
        return true;
      } catch (cause) {
        setActionError(`Reset failed: ${cause.message || cause}. The displayed run was not cleared.`);
        // The failed Reset invalidated an in-flight mount restore. Re-read once after releasing
        // the action lock, unless a concurrent mode switch now owns presentation. One GET cannot
        // restore pre-Reset history after success, and the original Reset error remains visible.
        const recoverRestore = restoreOperation.current && generation.current === request && historyGeneration.current === resetHistory;
        if (recoverRestore) {
          resetOperation.current = null; flight.current = false; setBusy(externalBusy.current);
          await restore({ preserveActionError: true });
        }
        return false;
      } finally {
        if (resetOperation.current === operation) {
          resetOperation.current = null; flight.current = false; setBusy(externalBusy.current);
        }
      }
    })();
    resetPending.current = pending;
    pending.finally(() => { if (resetPending.current === pending) resetPending.current = null; });
    return pending;
  }, [prefix, live.skip, restore]);

  // The shell has already performed and acknowledged the server reset before this shared
  // Start-over bridge runs. This callback clears only the shared agent's local presentation.
  const completeStartOver = useCallback(() => {
    ++generation.current; ++historyGeneration.current;
    setRun({ ...EMPTY }); setSelected(null); setLatestTurn(null); setActionError(null); setEvidenceError(null);
    setFresh(false); setEpoch((value) => value + 1);
  }, []);

  const retry = evidenceError
    ? evidenceTarget.current?.kind === "run"
      ? () => selectId(evidenceTarget.current.id)
      : evidenceTarget.current?.kind === "list" ? restore : undefined
    : undefined;

  return {
    run: presentation.run, runs, turns, draft, setDraft, busy, error: evidenceError || actionError, evidenceError, actionError, selected: presentation.selected, setSelected,
    live: { ...live, shown: presentation.shown }, presentationEpoch, latestTurn, ask, direct, reset, completeStartOver, setExternalBusy, selectId,
    decision: presentation.decision,
    retry,
  };
}
