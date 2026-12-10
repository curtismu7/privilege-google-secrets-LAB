// Lab-owned data and action adapters for the unmodified published ConsoleViews.
// A selected run_id is the only boundary between chat/direct calls and the shared evidence.
import { useEffect, useState } from "react";
export const PROMPTS = [
  { id: "flight-status", category: "In scope", text: "Get the flight-status secret" },
  { id: "billing-refusal", category: "Out of scope", text: "Get the billing secret too" },
  { id: "tools-list", category: "Control", text: "What can I call?" },
  { id: "wrong-key", category: "Control", text: "What happens with a wrong key?" },
];

export const GRAPH = {
  nodes: [
    { id: "agent", label: "Flight operations agent", group: "agent", sub: "Asks for a scoped secret; holds only a mock agent key." },
    { id: "gateway", label: "Privilege Hubs gateway", group: "hub", sub: "Checks the key, policy and scope before every call." },
    { id: "custodian", label: "Secret custodian", group: "custodian", sub: "Releases a MOCK secret only after policy permits its scope." },
    { id: "googlesecretmanager", label: "Google Secret Manager", group: "googlesecretmanager", sub: "A simulated resource; no Google API is contacted." },
  ],
  edges: [
    { id: "agent-gateway", source: "agent", target: "gateway" },
    { id: "gateway-custodian", source: "gateway", target: "custodian" },
    { id: "custodian-google", source: "custodian", target: "googlesecretmanager" },
  ],
};

// The published kit accepts lab-owned graph coordinates and copy. Desktop keeps its automatic graph;
// the phone keeps its standard two-row flow with shorter labels. INTRO retains every actor's full explanation.
export const PHONE_GRAPH = {
  ...GRAPH,
  nodes: [
    { ...GRAPH.nodes[0], label: "Flight agent", sub: "Asks for a scoped secret", x: 0, y: 0 },
    { ...GRAPH.nodes[1], label: "Privilege Hubs", sub: "Checks key and scope", x: 135, y: 0 },
    { ...GRAPH.nodes[2], label: "Custodian", sub: "Releases a MOCK secret", x: 0, y: 130 },
    { ...GRAPH.nodes[3], label: "Secret Manager", sub: "Simulated resource", x: 135, y: 130 },
  ],
};

export const usePhoneGraph = () => {
  const [phone, setPhone] = useState(() => globalThis.matchMedia?.("(max-width: 600px)")?.matches ?? false);
  useEffect(() => {
    const media = globalThis.matchMedia?.("(max-width: 600px)");
    if (!media) return undefined;
    const change = () => setPhone(media.matches);
    change(); media.addEventListener?.("change", change);
    return () => media.removeEventListener?.("change", change);
  }, []);
  return phone ? PHONE_GRAPH : GRAPH;
};

export const INTRO = {
  title: "Privilege Hubs · Google Secret Manager",
  summary: "An in-process mock releases only a labelled MOCK secret. Ask the flight operations agent, then inspect its exact recorded policy decisions.",
  steps: [
    { label: "You ask the agent", text: "Choose a prompt or type a request for one of this lab's own Google secrets." },
    { label: "The agent calls Hubs", text: "The agent presents its mock access key. It never holds a reusable Google credential." },
    { label: "The gateway decides", text: "The in-process mock checks identity and policy; a custodian may release a labelled MOCK secret." },
    { label: "You inspect the evidence", text: "Read requests, responses and checked decisions. This lab's actions carry opaque credentials, not token claims." },
  ],
  apis: [
    { term: "Flight operations agent", description: "The lab's in-process chat interpreter. Its rule-based simulated agent runs the same lab-owned flow as the direct buttons; no model is called." },
    { term: "Privilege Hubs gateway", description: "The lab's mock MCP gateway authenticates the agent key and evaluates the secret's scope. Requests, response bodies and per-check evidence are redacted and retained per browser workspace." },
    { term: "Secret custodian", description: "The mock custodian releases a labelled MOCK-issued secret only after policy allows its scope; no real Google or Privilege system is contacted." },
    { term: "Google Secret Manager", description: "The simulated resource representing a labelled secret; no Google project, live secret or Google API is contacted." },
  ],
};

export function labelRun(data, index, direct = false) {
  const id = data.runIds[index];
  const name = data.trace[index]?.request?.body?.params?.name || data.trace[index]?.request?.body?.method;
  const labels = { "tools/list": "Tools list", get_google_secret: "In-scope Google secret", get_google_billing_secret: "Billing refusal" };
  const ordinal = data.runOrdinals?.[index];
  const number = Number.isInteger(ordinal) && ordinal > 0 ? ordinal : null;
  return { id, ordinal: number, label: `${number ? `Run ${number}` : "Stored run"}${labels[name] ? ` · ${labels[name]}` : name ? ` · ${name}` : ""}${direct ? " · direct" : ""}` };
}

export function decisionFor({ hops = [], error = "", busy = false } = {}) {
  if (!hops.length) return null;
  const denied = hops.some((hop) => hop?.verdict === "deny");
  const outcomes = [...new Set(hops.flatMap((hop) => hop?.stages?.map((s) => s.outcome) || []))];
  // Direct buttons run individual checks; chat requests describe their whole allowed/refused action.
  // Report exactly what was recorded, not a different generic deny merely because authentication passed.
  if (error) return { outcome: "DENY", text: error };
  if (!outcomes.length && hops.length) return { outcome: denied ? "DENY" : "RESULT", text: "The run was recorded without a stage decision." };
  const failed = hops.find((hop) => hop?.verdict === "deny") || hops.find((hop) => hop?.stages?.some((s) => s.outcome === "fail"));
  const stage = failed?.stages?.find((s) => s.outcome === "fail");
  return {
    outcome: denied || failed ? "DENY" : "PERMIT",
    text: stage ? `${stage.name}: ${stage.evidence}` : "The in-process gateway and custodian completed the checks recorded for this allowed action.",
  };
}

export const idPrefix = (workspace) => {
  const ws = typeof workspace === "string" ? workspace : "unknown";
  return `privilege-google-secrets:${ws}`;
};
