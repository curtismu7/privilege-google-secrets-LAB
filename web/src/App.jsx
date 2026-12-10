import React, { useCallback, useEffect, useRef, useState } from "react";
import ShellBar from "./top-menu/ShellBar.jsx";
import ModeModal from "./mode-modal/ModeModal.jsx";
import HubState from "./components/HubState.jsx";
import GatewayCards from "./components/GatewayCards.jsx";
import WhyBetter from "./components/WhyBetter.jsx";
import DiagramTab from "./components/DiagramTab.jsx";
import TalkTrack from "./components/TalkTrack.jsx";
import VerifyMark from "./components/VerifyMark.jsx";
import ShelfLink from "./components/ShelfLink.jsx";
import { workspaceId, workspaceFetch } from "./workspace";
import ConsolePage from "./console/ConsolePage.jsx";
import useConsoleRuns from "./console/useConsoleRuns";
import { PROMPTS } from "./console/consoleAdapter";

// TopMenu's shared bridge is synchronous, while this lab's server reset is not. The one mounted
// coordinator performs exactly one POST; only a successful acknowledgement reaches the shared agent.
// No vendored component is edited, and an error/busy result cannot announce "Started over".
function TransactionalResetMenu({ onReset, ...props }) {
  const pending = useRef(null);
  const start = useCallback(() => {
    if (pending.current) return false;
    const acknowledgment = onReset();
    pending.current = acknowledgment;
    acknowledgment.then((ok) => {
      if (pending.current === acknowledgment) pending.current = null;
      if (ok) window.dispatchEvent(new CustomEvent("lab:top-menu-reset"));
    });
    // Cancel TopMenu's immediate shared bridge: it is sent above only after success.
    return false;
  }, [onReset]);
  return <ShellBar {...props} onReset={start} />;
}


// Real selects the saved redacted hub snapshot only. The broker stays explicitly simulated.
export const MODE_LINES = {
  mock: "Everything here is simulated in-process: a mock Hubs gateway, custodian and Google Secret Manager, with no tenant and no outbound network. The one released secret is MOCK-issued and labelled.",
  real: "Only the hub-state section is real data: a redacted console export of the owner's Privilege Secrets Hub, saved in this lab (dated on the page) and not read live. The MCP broker cards stay a simulation: no live Hubs gateway, custodian or Google Secret Manager is contacted, and nothing leaves this machine.",
};

const TABS = [
  { id: "console", label: "Console" },
  { id: "gateway", label: "Gateway" },
  { id: "why", label: "Why not a static key" },
  { id: "diagram", label: "Diagram" },
  { id: "facts", label: "Facts & Talk" },
];

export default function App() {
  const [tab, setTab] = useState("console");
  const [story, setStory] = useState(null);
  const [info, setInfo] = useState(null);
  const [why, setWhy] = useState(null);
  const [error, setError] = useState(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [present, setPresent] = useState(false);
  const [talkOpen, setTalkOpen] = useState(false);
  const [theme, setTheme] = useState(() => localStorage.getItem("theme") || "auto");
  const [fontSize, setFontSize] = useState(() => localStorage.getItem("fontSize") || "M");
  const [kitExtra, setKitExtra] = useState(null);
  const [kitView, setKitView] = useState("console");
  const gateway = useRef(null);
  const chat = useConsoleRuns({ fetcher: workspaceFetch, mode: info?.mode ?? null });

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => { document.documentElement.dataset.theme = theme === "auto" ? (media.matches ? "dark" : "light") : theme; };
    apply(); localStorage.setItem("theme", theme);
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);
  useEffect(() => {
    document.documentElement.style.setProperty("--fs", { S: "14px", M: "16px", L: "18px" }[fontSize] ?? "16px");
    localStorage.setItem("fontSize", fontSize);
  }, [fontSize]);

  const loadAll = useCallback(async () => {
    try {
      const [s, i, w] = await Promise.all([
        workspaceFetch("/api/scenarios").then((r) => r.json()),
        workspaceFetch("/api/info").then((r) => r.json()),
        workspaceFetch("/api/why-better").then((r) => r.json()),
      ]);
      setStory(s); setInfo(i); setWhy(w); setError(null);
    } catch (e) { setError(String(e.message || e)); }
  }, []);
  useEffect(() => { loadAll(); }, [loadAll]);
  useEffect(() => {
    if (!present) return undefined;
    const onKey = (event) => { if (event.key === "Escape") setPresent(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [present]);

  // The mounted agent awaits this one reset before announcing success. No surrounding evidence or
  // conversation is cleared on a busy/error result; the old direct exchanges cannot be relabelled.
  const reset = useCallback(() => chat.reset().then(async (ok) => {
    if (!ok) return false;
    gateway.current?.clear(); setResetSignal((n) => n + 1); setTalkOpen(false); setTab("console");
    await loadAll();
    return true;
  }), [chat.reset, loadAll]);
  const setMode = async (source) => {
    const r = await workspaceFetch("/api/mode", { method: "POST", body: JSON.stringify({ source }) });
    if (r.ok) setInfo((i) => ({ ...i, mode: source, source }));
    return r.ok;
  };
  const onViewChange = useCallback((view, extra) => { setKitView(view); setKitExtra(extra); }, []);
  const openDirect = useCallback(() => {
    setTab("console");
    if (kitView === "details") return;
    // The shared kit owns its destination; activate its published control rather than duplicating state.
    requestAnimationFrame(() => document.querySelector('[data-testid="extra-view-switch"]')?.click());
  }, [kitView]);

  if (error && !story) return <p className="app-error">The lab could not start: {error}</p>;
  if (!story || !why) return <p className="muted">Loading…</p>;

  const extra = {
    node: <><ShelfLink /><VerifyMark id="privilege-google-secrets" />{kitExtra?.node}</>,
    sheet: <><ShelfLink /><VerifyMark id="privilege-google-secrets" />{kitExtra?.sheet}</>,
  };
  const directDetails = <>
    <section className="pgs-section" aria-labelledby="pgs-direct"><h2 id="pgs-direct">Direct gateway controls</h2><p className="pgs-section-lead">These existing controls run the same simulated broker as chat. Each result selects its complete stored run above; a result completed across a mode switch stays available in Stored run instead. No second execution is needed.</p></section>
    <GatewayCards ref={gateway} resetSignal={resetSignal} onRun={chat.direct} onBusyChange={chat.setExternalBusy} externalBusy={chat.busy} />
    {info?.mode === "real" && <HubState source={info?.source} />}
  </>;

  return (
    <div className={present ? "app app--presenter" : "app"}>
      <TransactionalResetMenu
        brand={{ mark: "AI", name: "Privilege Google Secrets Lab" }}
        nav={{ items: TABS, current: tab, onSelect: setTab }}
        mode={{ value: info?.mode ?? "mock", onChange: setMode, realAvailable: info?.realAvailable, realHint: info?.realHint }}
        theme={{ value: theme, onChange: setTheme }} fontSize={{ value: fontSize, onChange: setFontSize }}
        present={{ active: present, onToggle: () => setPresent((value) => !value) }}
        talkTrack={{ active: talkOpen, onToggle: () => { setTab("facts"); setTalkOpen((value) => !value); } }}
        onReset={reset} version={info?.version ? `v${info.version}` : undefined}
        extra={extra}
      />
      <span className="sr-only" role="status" data-testid="mode-badge">{info?.mode ?? "…"}</span>
      <main className="page">
        <div className="lab-context" data-testid="intro">
          {story.intro} <span className="keys" data-testid="mode-hint">Workspace {workspaceId()} · {info?.mode === "real" ? "only the hub state is a saved console export, everything else simulated" : "everything simulated"} · no tenant/outbound network</span>
        </div>
        <section data-testid="tab-console" hidden={tab !== "console" || undefined}>
          <ConsolePage chat={chat} prompts={PROMPTS} onViewChange={onViewChange} details={directDetails} />
        </section>
        {tab === "gateway" && <section data-testid="tab-gateway">
          <HubState source={info?.source} />
          <div className="panel"><h2>Direct gateway controls</h2><p>The one mounted set of broker controls lives in Console → Show details, beside the run it selects. Keeping one copy prevents two panels from competing for chat and direct actions.</p><p><button type="button" className="primary" data-testid="open-direct" onClick={openDirect}>Return to Console → Show details</button></p></div>
        </section>}
        {tab === "why" && <section data-testid="tab-why"><WhyBetter why={why} /></section>}
        {tab === "diagram" && <DiagramTab vertical="airlines" resetSignal={resetSignal} />}
        {tab === "facts" && <section data-testid="tab-facts">
          <div className="panel"><h2>Facts — what is measured, what is not</h2><ul className="facts">{story.facts.map((f) => <li key={f.id}><span className={`tag ${f.status === "measured" ? "tag--ok" : f.status === "UNVERIFIED" ? "tag--warn" : ""}`}>{f.status}</span> {f.text}</li>)}</ul></div>
          <div className="panel"><h2>Scenarios</h2><ol className="facts">{story.scenarios.map((sc) => <li key={sc.id}><strong>{sc.title}.</strong> {sc.lesson}</li>)}</ol></div>
          {talkOpen && <div className="panel"><h2>Talk track</h2><TalkTrack talk={story.talkTrack.map((t, i) => ({ ...t, id: i }))} /></div>}
        </section>}
      </main>
      <ModeModal mode={info?.mode ?? null} lines={MODE_LINES} storageKey="pgs-mode" />
    </div>
  );
}
