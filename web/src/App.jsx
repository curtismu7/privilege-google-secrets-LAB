import React, { useCallback, useEffect, useState } from "react";
import TopMenu from "./top-menu/TopMenu.jsx";
import ModeModal from "./mode-modal/ModeModal.jsx";
import HubState from "./components/HubState.jsx";
import GatewayCards from "./components/GatewayCards.jsx";
import WhyBetter from "./components/WhyBetter.jsx";
import DiagramTab from "./components/DiagramTab.jsx";
import TalkTrack from "./components/TalkTrack.jsx";
import VerifyMark from "./components/VerifyMark.jsx";
import ShelfLink from "./components/ShelfLink.jsx";
import ChatPanel from "./chat-agent/ChatPanel";
import { workspaceId, workspaceFetch } from "./workspace";

// The Real-or-mock modal (shared/mode-modal): what the old simulation banner said, in two short lines. mode={null} (nothing shown) until /api/info has answered.
export const MODE_LINES = {
  mock: "Everything here is simulated in-process: a mock Hubs gateway, custodian and Google Secret Manager, with no tenant and no outbound network. The one released secret is MOCK-issued and labelled.",
  real: "Only the hub-state section is real data: a redacted console export of the owner's Privilege Secrets Hub, saved in this lab (dated on the page) and not read live. The MCP broker cards stay a simulation: no live Hubs gateway, custodian or Google Secret Manager is contacted, and nothing leaves this machine.",
};

const TABS = [
  { id: "agent", label: "Agent" },
  { id: "gateway", label: "Gateway" },
  { id: "why", label: "Why not a static key" },
  { id: "diagram", label: "Diagram" },
  { id: "facts", label: "Facts & Talk" },
];

// The chat panel's session, shared by the chat-agent kit (rule 31). Starters in the visitor's
// words; the note says what Mock does here (this lab has no live mode at all).
const CHAT_STARTERS = [
  "Get the flight-status secret",
  "Get the billing secret too",
  "What can I call?",
  "What happens with a wrong key?",
];
const CHAT_NOTE = {
  mock: "SIMULATED agent holding the lab's mock Privilege agent access key. No model is called: it reads your message and runs the same Hubs gateway call the cards run, then quotes the gateway's own trace decisions.",
  real: "SIMULATED agent. This lab has no live mode (the Real switch only changes which hub-state section shows), so the chat runs the same mock gateway whatever the toggle says.",
};
// The kit's onSend spreads its return into the agent message: adapt the API's { ok, body } to
// { text, run, error } — an error status renders as a chat error line, never a thrown promise.
async function chatSend(message) {
  const r = await workspaceFetch("/api/chat", { method: "POST", body: JSON.stringify({ message }) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) return { error: true, text: body.message || body.error || `The chat failed (HTTP ${r.status}).` };
  const run = body.run
    ? { ...body.run, ok: body.run.decision === "allow", headline: body.run.decision === "allow" ? "released" : "refused", detail: body.run.tool }
    : null;
  return { text: body.reply ?? "", run, console: body.run?.console ?? null };
}

export default function App() {
  const [tab, setTab] = useState("agent");
  const [story, setStory] = useState(null);
  const [info, setInfo] = useState(null);
  const [why, setWhy] = useState(null);
  const [error, setError] = useState(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [present, setPresent] = useState(false);
  const [talkOpen, setTalkOpen] = useState(false);
  const [theme, setTheme] = useState(() => (localStorage.getItem("theme") || "auto"));
  const [fontSize, setFontSize] = useState(() => (localStorage.getItem("fontSize") || "M"));

  useEffect(() => {
    document.documentElement.dataset.theme = theme === "auto" ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : theme;
    localStorage.setItem("theme", theme);
  }, [theme]);

  // TopMenu's S/M/L + A-/A+ steppers map to root font sizes; persisted like the theme.
  useEffect(() => {
    document.documentElement.style.setProperty("--fs", { S: "14px", M: "16px", L: "18px" }[fontSize] ?? "16px");
    localStorage.setItem("fontSize", fontSize);
  }, [fontSize]);

  const loadAll = useCallback(async () => {
    try {
      const [s, i, w] = await Promise.all([
        fetch("/api/scenarios").then((r) => r.json()),
        fetch("/api/info").then((r) => r.json()),
        fetch("/api/why-better").then((r) => r.json()),
      ]);
      setStory(s); setInfo(i); setWhy(w);
      setError(null);
    } catch (e) {
      setError(String(e.message || e));
    }
  }, []);
  useEffect(() => { loadAll(); }, [loadAll]);

  // Presenter mode exits on Escape (the key hint says so).
  useEffect(() => {
    if (!present) return undefined;
    const onKey = (e) => { if (e.key === "Escape") setPresent(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [present]);

  const reset = async () => {
    await fetch("/api/reset", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    setResetSignal((n) => n + 1);
    await loadAll();
  };

  const setMode = async (source) => {
    const r = await fetch("/api/mode", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ source }) });
    if (r.ok) setInfo((i) => ({ ...i, mode: source, source }));
    return r.ok;
  };

  if (error && !story) return <p className="app-error">The lab could not start: {error}</p>;
  if (!story || !why) return <p className="muted">Loading…</p>;

  return (
    <div className={present ? "app app--presenter" : "app"}>
      <header className="shell-bar">
        <span className="shell-brand">
          <span className="shell-logo">AI</span>
          Privilege Google Secrets Lab
          <span className={`shell-badge ${info?.mode === "real" ? "shell-badge--real" : ""}`} data-testid="mode-badge">{info?.mode ?? "…"}</span>
        </span>
        <nav className="shell-nav" aria-label="Tabs">
          {TABS.map((t) => (
            <a key={t.id} href={`#${t.id}`} aria-current={tab === t.id ? "page" : undefined} onClick={(e) => { e.preventDefault(); setTab(t.id); }}>{t.label}</a>
          ))}
        </nav>
        <TopMenu
          mode={{ value: info?.mode ?? "mock", onChange: setMode, realAvailable: info?.realAvailable, realHint: info?.realHint }}
          theme={{ value: theme, onChange: setTheme }}
          fontSize={{ value: fontSize, onChange: setFontSize }}
          present={{ active: present, onToggle: () => setPresent((p) => !p) }}
          talkTrack={{ active: talkOpen, onToggle: () => setTalkOpen((t) => !t) }}
          onReset={reset}
          version={info?.version ? `v${info.version}` : undefined}
        >
          <ShelfLink />
          <VerifyMark id="privilege-google-secrets" />
        </TopMenu>
      </header>
      <main className="page">
        <p className="intro" data-testid="intro">{story.intro}</p>
        <p className="keys" data-testid="mode-hint">Workspace {workspaceId()} · {info?.mode === "real" ? "only the hub state is a saved console export, everything else simulated" : "everything simulated"} · no tenant, no outbound network</p>
        {tab === "agent" && (
          <section data-testid="tab-agent">
            {/* Rule 31: the chat is the lab's front door — the first thing on the landing tab.
                The chip stays SIMULATED in Real: this lab has no live data path, the switch only
                changes which hub-state section shows. */}
            <ChatPanel mode={info?.mode === "real" ? "real" : "mock"} chip={{ real: "SIMULATED" }} starters={CHAT_STARTERS} note={CHAT_NOTE} onSend={chatSend} />
          </section>
        )}
        {tab === "gateway" && (
          <section data-testid="tab-gateway">
            <HubState source={info?.source} />
            <GatewayCards resetSignal={resetSignal} />
          </section>
        )}
        {tab === "why" && <section data-testid="tab-why"><WhyBetter why={why} /></section>}
        {tab === "diagram" && <DiagramTab vertical="airlines" resetSignal={resetSignal} />}
        {tab === "facts" && (
          <section data-testid="tab-facts">
            <div className="panel">
              <h2>Facts — what is measured, what is not</h2>
              <ul className="facts">
                {story.facts.map((f) => (
                  <li key={f.id}>
                    <span className={`tag ${f.status === "measured" ? "tag--ok" : f.status === "UNVERIFIED" ? "tag--warn" : ""}`}>{f.status}</span> {f.text}
                  </li>
                ))}
              </ul>
            </div>
            <div className="panel">
              <h2>Scenarios</h2>
              <ol className="facts">
                {story.scenarios.map((sc) => <li key={sc.id}><strong>{sc.title}.</strong> {sc.lesson}</li>)}
              </ol>
            </div>
            {talkOpen && <div className="panel"><h2>Talk track</h2><TalkTrack talk={story.talkTrack.map((t, i) => ({ ...t, id: i }))} /></div>}
          </section>
        )}
      </main>
      <ModeModal mode={info?.mode ?? null} lines={MODE_LINES} storageKey="pgs-mode" />
    </div>
  );
}
