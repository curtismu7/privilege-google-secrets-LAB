// The Mock chat agent (rule 31): a fully OFFLINE interpreter over this lab's own Privilege Hubs
// gateway. It reads the visitor's message, runs the SAME hubs.js call the gateway card runs
// (tools/list, get_google_secret, get_google_billing_secret), and answers with what the GATEWAY
// decided — quoting its own trace decisions and record line. No model is called; netguard stays at
// zero attempts (rule 1). This lab has no live mode (PGS_MODE_REAL=1 only enables the switch), so
// the chat is mock in every mode; no Privilege door, key or policy name is changed by it.
import { toolsList, getGoogleSecret, getBillingSecret, AGENT, TOOLS, GATEWAY_URL } from './hubs.js';
import { AGENT_LIMITS } from './chatAgent.js';

const HELP = [
  'I am the agent holding this lab\'s Privilege agent access key: I call the mock Hubs gateway the same way the gateway cards do, and I quote what it decided.',
  'Say: "Get the flight-status secret" (in scope: the custodian releases it), "Get the billing secret too" (outside the grant: refused — the refusal is the product), "What can I call?" (tools/list), "What happens with a wrong key?" (a 401 before policy), or "What can you do?".',
].join(' ');

// The known in-scope secret the scenario names (hubs.js SECRETS key), in the visitor's words.
const FLIGHT_SECRET = 'projects/demo/secrets/google-agent-credential';

const ALIASES = [
  { kind: 'billing', re: /billing|out of scope|out-of-scope|outside the grant|not on the list/i },
  { kind: 'tools', re: /what can i call|tools list|tools\/list|list the tools|my grant|what am i allowed/i },
  { kind: 'wrong-key', re: /wrong key|bad key|invalid key|without (a|the) (agent )?key|no key/i },
  { kind: 'flight', re: /flight.status|flight status|get the.*secret|read the.*secret|show the.*secret|release the secret|google.*secret/i },
];

export function interpret(message) {
  const m = String(message ?? '');
  const hit = ALIASES.find((a) => a.re.test(m));
  if (!hit) return { kind: 'help' };
  return { kind: hit.kind };
}

// The secret name a message names, validated exactly like the route validates it. An unknown name
// is a real beat (the policy refuses: no such secret), not a parse error.
export const secretFrom = (message) => {
  const m = String(message ?? '').match(/projects\/[a-z0-9-]{1,40}\/secrets\/[a-z0-9-]{1,60}/i);
  return m ? m[0] : FLIGHT_SECRET;
};

/**
 * One mock chat turn. deps: { record(ws, run), ws } — the lab's own per-workspace runs, the same
 * rows the gateway cards write. Returns { reply, ok, run } or { error: { status, code, message } }.
 * run: { tool, decision: 'allow'|'deny', decisions: [{ id, outcome }], recordLine }.
 */
export function mockTurn({ message }, deps = {}) {
  if (typeof message !== 'string') return { error: { status: 400, code: 'bad_message', message: 'message must be text.' } };
  if (message.length > AGENT_LIMITS.messageChars) return { error: { status: 400, code: 'bad_message', message: `A message longer than ${AGENT_LIMITS.messageChars} characters is refused.` } };
  const trimmed = message.trim();
  if (!trimmed) return { error: { status: 400, code: 'bad_message', message: 'The message is empty.' } };
  if (!deps.record || !deps.ws) return { error: { status: 500, code: 'internal_error', message: 'The chat is not wired to the lab\'s runs.' } };

  const plan = interpret(trimmed);
  if (plan.kind === 'help') {
    return { reply: HELP, ok: false, run: null };
  }
  const correlation = deps.runCorrelation?.() ?? {};
  const gatewayNow = deps.now ?? Date.now;

  // The same gateway functions the cards call, with the same defaults the routes fill. Every
  // beat records a run the same way the cards' callGateway does (the refusals are the product:
  // they land in the runs list too).
  if (plan.kind === 'tools') {
    const r = toolsList({ authorization: `Bearer ${AGENT.accessKey}`, now: gatewayNow, ...correlation });
    deps.record(deps.ws, { action: 'gateway-call', tool: 'tools/list', decision: 'allow', trace: r.trace, at: r.at, id: correlation.id, traceparent: correlation.traceparent });
    const names = (r.body?.result?.tools ?? TOOLS).map((t) => t.name);
    return {
      ok: true,
      reply: `The gateway's tools/list for my key: ${names.join(', ')}. The grant is the whole list — anything else is refused by policy, not by the tool.`,
      run: { tool: 'tools/list', decision: 'allow', decisions: r.trace.decisions.map((d) => ({ id: d.id, outcome: d.outcome })), recordLine: r.trace.record },
    };
  }
  if (plan.kind === 'wrong-key') {
    const r = getGoogleSecret({ secret: FLIGHT_SECRET, authorization: 'Bearer not-the-registered-key', now: gatewayNow, ...correlation });
    deps.record(deps.ws, { action: 'gateway-call', tool: 'get_google_secret', decision: 'deny', trace: r.trace, at: r.at, id: correlation.id, traceparent: correlation.traceparent });
    return {
      ok: false,
      reply: `With a wrong key the gateway refuses before policy: ${r.body?.error?.message ?? 'invalid agent access key'} (HTTP ${r.status}). No secret name is echoed and the trace shows only the key's length placeholder.`,
      run: { tool: 'get_google_secret', decision: 'deny', decisions: r.trace.decisions.map((d) => ({ id: d.id, outcome: d.outcome })), recordLine: r.trace.record },
    };
  }
  if (plan.kind === 'billing') {
    const r = getBillingSecret({ authorization: `Bearer ${AGENT.accessKey}`, now: gatewayNow, ...correlation });
    deps.record(deps.ws, { action: 'gateway-call', tool: 'get_google_billing_secret', decision: 'deny', trace: r.trace, at: r.at, id: correlation.id, traceparent: correlation.traceparent });
    const policy = r.trace.decisions.find((d) => d.id === 'policy');
    return {
      ok: false,
      reply: `Refused: the gateway policy denied get_google_billing_secret — ${policy?.evidence ?? policy?.detail ?? 'outside my grant'}. The custodian was never reached (${r.trace.decisions.find((d) => d.id === 'custodian')?.outcome}). The refusal is the product: my key simply has no such grant.`,
      run: { tool: 'get_google_billing_secret', decision: 'deny', decisions: r.trace.decisions.map((d) => ({ id: d.id, outcome: d.outcome })), recordLine: r.trace.record },
    };
  }
  // flight (the default ask): the in-scope secret, custodian releases.
  const r = getGoogleSecret({ secret: secretFrom(trimmed), authorization: `Bearer ${AGENT.accessKey}`, now: gatewayNow, ...correlation });
  const record = deps.record;
  const policy = r.trace.decisions.find((d) => d.id === 'policy');
  const custodian = r.trace.decisions.find((d) => d.id === 'custodian');
  record(deps.ws, { action: 'gateway-call', tool: 'get_google_secret', decision: policy?.outcome === 'pass' ? 'allow' : 'deny', trace: r.trace, at: r.at, id: correlation.id, traceparent: correlation.traceparent });
  if (policy?.outcome !== 'pass') {
    return {
      ok: false,
      reply: `Refused: the gateway policy denied the call — ${policy?.evidence ?? policy?.detail ?? 'not on my grant'}. ${custodian ? `The custodian was never reached (${custodian.outcome}).` : ''}`,
      run: { tool: 'get_google_secret', decision: 'deny', decisions: r.trace.decisions.map((d) => ({ id: d.id, outcome: d.outcome })), recordLine: r.trace.record },
    };
  }
  let payload = null;
  try { payload = JSON.parse(r.body?.result?.content?.[0]?.text ?? 'null'); } catch { payload = null; }
  return {
    ok: true,
    reply: `Released: the policy passed ("${policy?.detail ?? 'in scope'}") and the custodian released ${payload?.name ?? 'the secret'} version ${payload?.version ?? '?'} to my session. The payload is MOCK-issued and labelled — the shape is what the real broker returns, the value is a teaching value.`,
    run: { tool: 'get_google_secret', decision: 'allow', decisions: r.trace.decisions.map((d) => ({ id: d.id, outcome: d.outcome })), recordLine: r.trace.record },
  };
}
