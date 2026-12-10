import React, { useCallback, useState } from "react";
import ConsoleViews, { nextConsoleStep } from "../agent-run/ConsoleViews.jsx";
import AgentColumn from "../agent-run/AgentColumn.jsx";
import EvidenceColumn from "../agent-run/EvidenceColumn.jsx";
import { nowOf } from "../agent-run/nowLine.js";
import Json from "../components/JsonPane.jsx";
import { GRAPH, INTRO, usePhoneGraph } from "./consoleAdapter";

export function RunSelector({ runs, value, busy, onSelect }) {
  if (!runs.length) return null;
  return <label className="lab-run-selector">Stored run
    <select value={value || ""} disabled={busy} onChange={(event) => onSelect(event.target.value)} data-testid="stored-run-select">
      {runs.map((run) => <option value={run.id} key={run.id}>{run.label}</option>)}
    </select>
  </label>;
}

// Only composition and small lab-owned notes/controls live here. Console and each evidence view
// are the unmodified shared kit. One mounted agent travels between both destinations.
export default function ConsolePage({ chat, prompts, onViewChange, details = null }) {
  const graph = usePhoneGraph();
  const [view, setView] = useState("console");
  const viewChanged = useCallback((next, controls) => { setView(next); onViewChange?.(next, controls); }, [onViewChange]);
  const selector = <RunSelector runs={chat.runs} value={chat.run.runIds[0]} busy={chat.busy} onSelect={chat.selectId} />;
  const actionNotice = (visible) => chat.actionError && <div className="notice lab-action-notice" role="alert" data-testid="console-action-error" hidden={!visible || undefined}><p>{chat.actionError}</p></div>;
  const turns = chat.turns.map((turn) => ({ ...turn,
    steps: turn.id === chat.latestTurn ? chat.live.shown : turn.steps,
    working: turn.working || (turn.id === chat.latestTurn && chat.live.playing),
  }));
  const run = {
    hops: chat.run.hops, shown: chat.live.shown, live: chat.live,
    selected: chat.selected, onSelect: chat.setSelected, runKey: `${chat.run.runIds[0] || "empty"}:${chat.presentationEpoch}`,
    JsonView: Json, mode: "mock", evidenceReady: !chat.evidenceError, tokensEmpty: chat.run.tokensEmpty,
    error: chat.evidenceError, retry: chat.retry, decision: chat.decision,
  };
  const agent = <AgentColumn
    agent={{ id: "agent", name: "Flight operations agent" }}
    turns={turns}
    live={chat.live}
    now={nowOf(chat.live)}
    starter={{ title: "Ask the agent", blurb: "Send a request. Every action and decision stays Mock, including beside the saved Real hub snapshot." }}
    composer={{
      kind: "chat", value: chat.draft, onChange: chat.setDraft,
      onSubmit: () => chat.ask(chat.draft), running: chat.busy,
      placeholder: "Ask for an in-scope secret, a refusal, or the tool catalog…",
      maxLength: 2000,
      step: {
        disabled: !nextConsoleStep({ hops: chat.run.hops, live: chat.live }),
        onStep: chat.live.stepForward,
        title: "Reveal one recorded entry; this sends nothing",
      },
    }}
    foot={chat.actionError ? <>{actionNotice(view === "console")}{selector}</> : selector}
    onStartOver={chat.completeStartOver}
  />;
  const evidence = <EvidenceColumn
    {...run} started={Boolean(chat.run.runIds.length)} working={chat.busy || chat.live.playing}
    onCloseDetail={() => chat.setSelected(null)} onSkip={chat.live.skip} onReplay={chat.live.replay}
    flowControls={chat.live} saveTurns={turns.filter((turn) => turn.id === chat.latestTurn)} graph={GRAPH}
    headerExtra={selector}
    lead={<>
      <p className="lab-console-evidence-note">SIMULATED in-process broker · source: Mock · decision basis: checked. No live model, Privilege gateway or Google Secret Manager is contacted. Opaque MOCK credentials are not token claims.</p>
      {chat.evidenceError && <div className="notice" role="alert" data-testid="details-evidence-error"><p>Stored run evidence is unavailable: {chat.evidenceError}. No new decision or token is inferred.</p>{chat.retry && <button type="button" onClick={chat.retry}>Try stored evidence again</button>}</div>}
      {actionNotice(view === "details")}
    </>}
    hint="Choose any recorded step to inspect its request, response and actual checked decision. The token view is empty honestly: this run carries an opaque credential, not a token."
    starterCast={[{ id: "agent", label: "Flight operations agent" }, { id: "gateway", label: "Privilege Hubs gateway" }, { id: "custodian", label: "Secret custodian" }]}
  >{details}</EvidenceColumn>;

  return <ConsoleViews
    labId="privilege-google-secrets" prompts={prompts} usedPrompts={chat.turns.map((turn) => turn.you).filter(Boolean)}
    busy={chat.busy} onFill={chat.setDraft} onAsk={chat.ask}
    externalHeader onViewChange={viewChanged}
    agent={agent} graph={graph} intro={{ ...INTRO, summary: graph !== GRAPH ? "Choose a prompt or type a request. Inspect its checked mock decisions below or in Show details." : INTRO.summary }} run={run}
    layoutProps={{ evidence }}
    details={(slot) => <div className="lab-console-details">{slot}</div>}
  />;
}
