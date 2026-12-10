import React, { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import GatewayTrace from "../gateway-trace/GatewayTrace.jsx";
import Json from "../components/JsonPane.jsx";
import { getJson, postJson } from "../api";

// The three gateway cards: in-scope secret, out-of-scope secret, and the tools/list control.
// Every call renders through the shared GatewayTrace (rule 25); the released payload goes through
// the shared JsonPane (rule 24). No agent key is sent to a trace: the mock key is shown because it
// is mock-issued and labelled (rule 4 exception).
export default forwardRef(function GatewayCards({ resetSignal, onRun, onBusyChange, externalBusy = false }, ref) {
  const [catalog, setCatalog] = useState(null);
  const [secret, setSecret] = useState("projects/demo/secrets/google-agent-credential");
  const [useWrongKey, setUseWrongKey] = useState(false);
  const [exchanges, setExchanges] = useState([]);
  const [released, setReleased] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => { getJson("/api/catalog").then(setCatalog, (e) => setError(e.message)); }, []);

  useEffect(() => { if (resetSignal) { setExchanges([]); setReleased(null); setStep(0); } }, [resetSignal]);
  // Console Reset is transactional across the run and the directly mounted gateway evidence.
  // The ref lets App clear both together only after the one server reset has succeeded.
  useImperativeHandle(ref, () => ({
    clear() { setExchanges([]); setReleased(null); setStep(0); },
  }), []);

  if (!catalog && error) return <p className="field-error" role="alert">Could not load the gateway catalog ({error}).</p>;
  if (!catalog) return <p className="muted">Loading…</p>;

  const key = useWrongKey ? "pak-not-the-registered-agent-key" : catalog.agent.accessKey;

  const call = async (path, payload, title) => {
    if (onRun && externalBusy) return;
    setBusy(true);
    const operation = onBusyChange?.(true);
    setError(null);
    try {
      const { ok, status, body } = await postJson(path, payload);
      if (!ok) { setError(body.detail || body.message || body.error || `HTTP ${status}`); return; }
      onRun?.({ run: body.run, origin: "direct", title, generation: operation?.generation, historyGeneration: operation?.historyGeneration });
      setStep((n) => n + 1);
      setExchanges((xs) => [...xs, { step: xs.length + 1, title, status: body.status, trace: simplifyTrace(body.trace) }]);
      if (path !== "/api/gateway/tools-list") {
        const denied = body.trace.decisions.some((d) => d.id === "policy" && d.outcome === "fail");
        setReleased(denied ? null : parseReleased(body));
      }
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setBusy(false); onBusyChange?.(false);
    }
  };

  const parseReleased = (body) => {
    const text = body?.body?.result?.content?.[0]?.text;
    if (!text) return null;
    try { return JSON.parse(text); } catch { return { raw: text }; }
  };

  // The MCP envelope (jsonrpc/id/headers) is noise for this story: the trace's response pane shows
  // just what the tools/call answered — result.content[0] (type + text) on success, error.message on refusal.
  const simplifyTrace = (trace) => {
    if (!trace?.response) return trace;
    const body = trace.response.body;
    const simple = body?.error
      ? { error: body.error.message ?? body.error }
      : { content: (body?.result?.content ?? []).map((c) => ({ type: c?.type, text: c?.text })) };
    return { ...trace, response: { ...trace.response, body: simple } };
  };

  return (
    <div data-testid="gateway-cards">
      <section className="pgs-section" aria-labelledby="pgs-h-cast">
        <h2 id="pgs-h-cast"><span className="step-num" aria-hidden="true">1</span>Who is in the story</h2>
        <p className="pgs-section-lead">
          Three actors. The <strong>agent</strong> is an AI program that needs a Google credential to do its job.
          <strong> Privilege Hubs</strong> is the broker in the middle: it knows which agents exist and what each one is allowed to have.
          The <strong>custodian</strong> holds the actual Google Secret Manager credentials — the agent never sees them until Hubs releases one.
        </p>
        <div className="card" data-testid="agent-card">
          <h3>The agent</h3>
          <p>
            <strong>{catalog.agent.label}</strong> (<code>{catalog.agent.id}</code>) holds exactly one credential:{" "}
            <code data-testid="agent-key">{catalog.agent.accessKey}</code>
          </p>
          <p className="small muted">{catalog.agent.keyLabel}</p>
          <label className="check">
            <input type="checkbox" checked={useWrongKey} onChange={(e) => setUseWrongKey(e.target.checked)} data-testid="wrong-key" />
            Present a wrong key instead (the 401 control)
          </label>
        </div>
      </section>

      <section className="pgs-section" aria-labelledby="pgs-h-try">
        <h2 id="pgs-h-try"><span className="step-num" aria-hidden="true">2</span>Try it — same agent, two secrets, one policy</h2>
        <p className="pgs-section-lead">
          Each button sends a real MCP <code>tools/call</code> to the Hubs gateway. Watch the trace at the bottom:
          the gateway checks the agent key, then the secret policy, then releases or refuses.
          Card 1 is on the agent's grant — policy passes and the custodian releases the secret.
          Card 2 is not on the grant — the gateway refuses it, and that refusal is the point.
        </p>
        <div className="duo">
          <div className="card">
            <h3>Card 1 — get_google_secret (in scope)</h3>
            <p className="small muted">MCP tools/call against <code>{catalog.gatewayUrl}</code>. The default secret is on the agent key's grant: policy passes, the custodian releases it.</p>
            <label>Secret name
              <input value={secret} onChange={(e) => setSecret(e.target.value)} data-testid="secret-input" maxLength={120} list="known-secrets" />
            </label>
            <datalist id="known-secrets">{catalog.knownSecrets.map((s) => <option key={s} value={s} />)}</datalist>
            <p className="actions">
              <button type="button" disabled={busy || (onRun && externalBusy)} data-testid="call-in-scope" onClick={() => call("/api/gateway/get-google-secret", { secret, key }, "Gateway check: tools/call get_google_secret")}>Call gateway</button>
            </p>
          </div>

          <div className="card">
            <h3>Card 2 — get_google_billing_secret (out of scope)</h3>
            <p className="small muted">The same key asks for the billing secret. Policy refuses: <strong>the refusal is the product</strong>. Read the policy reason in the trace.</p>
            <p className="actions">
              <button type="button" disabled={busy || (onRun && externalBusy)} data-testid="call-out-of-scope" onClick={() => call("/api/gateway/get-billing-secret", { key }, "Gateway check: tools/call get_google_billing_secret (refused)")}>Call gateway (expect DENY)</button>
            </p>
          </div>
        </div>

        <div className="card">
          <h3>tools/list (the grant, as the gateway reports it)</h3>
          <p className="small muted">What this key's grant exposes on this door — the two secret tools. No Google credential is involved at any point.</p>
          <p className="actions">
            <button type="button" disabled={busy || (onRun && externalBusy)} data-testid="call-tools-list" onClick={() => call("/api/gateway/tools-list", { key }, "Gateway check: tools/list")}>Call tools/list</button>
          </p>
        </div>
      </section>

      {released && (
        <section className="pgs-section" aria-labelledby="pgs-h-released">
          <h2 id="pgs-h-released"><span className="step-num" aria-hidden="true">3</span>What the agent received</h2>
          <p className="pgs-section-lead">
            The custodian released this into the agent session after the policy passed.
            It is <strong>MOCK-issued and labelled</strong> — shown so the flow is legible, never a real credential.
            In a real deployment the agent would use it for Google API calls without ever having seen a service-account key file.
          </p>
          <div className="card" data-testid="released">
            <h3>Released secret (MOCK, rule 4 exception)</h3>
            <Json value={released} label="Released secret" testId="released-secret" hot={["name", "payload", "mock"]} />
          </div>
        </section>
      )}

      {error && <p className="error" data-testid="gateway-error" role="alert">{error}</p>}

      <GatewayTrace exchanges={exchanges} source="mock" hot={[]} basisNote="Simulated: this lab's in-process gateway runs the checks in the same order, so these decisions are what it computed (checked). A real Privilege gateway reports no per-check detail — its trace may only say observed or inferred." />
    </div>
  );
});
