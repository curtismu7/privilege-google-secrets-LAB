// Prepare this lab's own gateway run records for the shared ConsoleViews. Decision hops and raw
// request/response records come from the SAME redacted trace. Nothing performs a network call.
import { randomUUID } from 'node:crypto';
import { assertTrace } from './gatewayTrace.js';

export const TRACEPARENT = `00-${'1'.repeat(32)}-${'2'.repeat(16)}-01`;
const spanId = (parent, n) => (BigInt(`0x${parent}`) ^ (1n << BigInt(n))).toString(16).padStart(16, '0');
export const newTraceparent = () => `00-${randomUUID().replaceAll('-', '')}-${randomUUID().replaceAll('-', '').slice(0, 16)}-01`;
const runId = (run) => run.id ?? run.runId ?? run.trace?.runId ?? `run-${run.n}`;
// Create the server-owned run correlation before mockTrace constructs the exchange. Consumers may
// pass these into the gateway call; no post-processing invents an original request header.
export function newRunCorrelation(traceparent = newTraceparent()) {
  const id = randomUUID();
  return { id, runId: id, traceparent };
}
const hopTraceparent = (run, n) => {
  const root = run.traceparent ?? run.trace?.traceparent;
  const parts = root?.split('-');
  return parts?.length === 4 && /^[0-9a-f]{32}$/.test(parts[1]) && /^[0-9a-f]{16}$/.test(parts[2])
    ? `${parts[0]}-${parts[1]}-${spanId(parts[2], n)}-${parts[3]}`
    : null;
};
export const PROMPTS = [
  { id: 'flight-status', category: 'In scope', purpose: 'The custodian releases the secret in the agent grant.', text: 'Get the flight-status secret' },
  { id: 'billing-refusal', category: 'Out of scope', purpose: 'Policy refuses a secret outside the grant; the refusal is the product.', text: 'Get the billing secret too' },
  { id: 'tools-list', category: 'Control', purpose: 'Ask the gateway which MCP tools the agent can call.', text: 'What can I call?' },
  { id: 'wrong-key', category: 'Control', purpose: 'An unregistered key is refused before policy or release.', text: 'What happens with a wrong key?' },
];

// This lab has no live gateway. In the Real display, its simulated gateway's computed checks must
// become honestly bounded observations/inferences, never "checked" product behavior. The response
// was observed; the custodian consequence is inferred from that response and the mock grant.
export function realShapeTrace(trace) {
  const text = trace.response?.body?.result?.content?.[0]?.text ?? '';
  return { ...trace, source: 'real', simulated: true, record: null, decisions: trace.decisions.map((d) => ({
    ...d,
    basis: d.id === 'custodian' ? 'inferred' : 'observed',
    evidence: d.id === 'custodian'
      ? d.outcome === 'pass' ? 'Inferred from the simulated gateway response: the in-process custodian released the labelled MOCK credential. No live custodian was contacted.' : 'Inferred from the simulated gateway refusal: no custodian release occurred. No live custodian was contacted.'
      : d.id === 'policy' && d.outcome === 'pass' ? 'Observed in the simulated gateway response: the in-scope call returned a result. No live policy was evaluated.'
      : d.id === 'policy' && d.outcome === 'fail' ? `Observed in the simulated gateway response: ${text || 'the call was refused'}. No live policy was evaluated.`
      : d.id === 'authenticated' && d.outcome === 'pass' ? 'Observed in the simulated gateway response. Authentication by a live Privilege gateway is UNVERIFIED.'
      : d.id === 'authenticated' ? 'Observed in the simulated gateway response: invalid agent access key. No live authentication occurred.'
      : d.outcome === 'skipped' ? `Not reached in the simulated flow: ${d.evidence}`
      : d.evidence,
  })) };
}

// No credential value crosses the storage/public-data boundary. This also protects a future gateway
// adapter that accidentally places its Authorization value in an otherwise valid refusal trace.
export function redactedTrace(trace) {
  return { ...trace, request: { ...trace.request, headers: { ...trace.request.headers, authorization: 'Bearer <agent key, kept on the server>' } } };
}

const verdict = (d) => !d ? 'info' : d.outcome === 'pass' ? 'ok' : d.outcome === 'fail' ? 'deny' : 'skip';
const evidence = (t, id) => t.decisions.find((d) => d.id === id);
const base = (run, n, kind, from, to, title, fact, params, decision) => {
  const status = verdict(decision);
  const skipped = status === 'skip';
  return {
    id: run.id, sid: `${run.id}-step-${n}`, n, kind, from, to, title, narrative: title,
    fact: skipped ? 'not in this path' : fact, params,
    ...(skipped ? { note: decision.evidence } : { at: run.trace.at ?? run.at, traceparent: hopTraceparent(run, n) }),
    verdict: status, mock: run.trace.source === 'mock',
    simulated: run.trace.simulated === true,
    source: run.trace.source, stages: decision ? [{ name: decision.label, result: decision.outcome === 'pass' ? 'pass' : decision.outcome === 'fail' ? 'fail' : 'skip', outcome: decision.outcome, evidence: decision.evidence, basis: decision.basis }] : [],
    request: skipped ? {} : null, response: skipped ? {} : null,
  };
};
const withResponse = (hop, t) => { hop.response = { status: t.response.status, headers: t.response.headers ?? {}, body: t.response.body }; };

export function hopsForRun(input) {
  const problems = assertTrace(input?.trace);
  if (problems.length) throw new Error(`invalid trace: ${problems.join('; ')}`);
  if (!Number.isInteger(input?.n) || input.n < 1) throw new Error('run n must be a positive integer');
  const run = { ...input, id: input.id ?? input.runId ?? `run-${input.n}`, trace: { ...input.trace, decisions: [...input.trace.decisions].sort((a, b) => ({ authenticated: 0, policy: 1, grant: 1, custodian: 2 }[a.id] ?? 3) - ({ authenticated: 0, policy: 1, grant: 1, custodian: 2 }[b.id] ?? 3)) } };
  if (run.trace.runId !== undefined && run.trace.runId !== run.id) throw new Error('run correlation: trace and run identifiers differ');
  const root = run.traceparent ?? run.trace.traceparent;
  if (run.traceparent && run.trace.traceparent && run.traceparent !== run.trace.traceparent) throw new Error('trace correlation: trace and run roots differ');
  if (root && run.trace.request?.headers?.traceparent && root !== run.trace.request.headers.traceparent) throw new Error('trace correlation: request header and run root differ');
  if (root && !hopTraceparent({ ...run, traceparent: root }, 1)) throw new Error('trace correlation: invalid root');
  run.traceparent = root ?? null;
  const t = redactedTrace(run.trace);
  const request = { method: t.request.method, url: t.request.url, headers: { traceparent: hopTraceparent(run, 1) }, body: t.request.body };
  const tool = run.tool ?? (t.request.body?.method === 'tools/list' ? 'tools/list' : t.request.body?.params?.name);
  const authenticated = evidence(t, 'authenticated');
  const policy = evidence(t, tool === 'tools/list' ? 'grant' : 'policy');
  const custodian = evidence(t, 'custodian');
  const policyHop = policy?.outcome ? { ...policy, outcome: policy.outcome } : null;
  const isList = tool === 'tools/list';
  const steps = [
    { kind: isList ? 'tool-dispatched' : 'credential-access', from: 'agent', to: 'gateway', title: isList ? 'Agent requests its MCP tool catalog' : `Agent calls ${tool}`, decision: authenticated?.outcome === 'pass' ? authenticated : { ...authenticated, outcome: 'skipped', evidence: `not reached: ${authenticated?.evidence ?? 'the gateway refused the key'}` }, request },
    { kind: 'identity-check', from: 'gateway', to: authenticated?.outcome === 'fail' ? 'agent' : 'gateway', title: authenticated?.outcome === 'fail' ? 'Gateway refuses the unregistered agent access key' : 'Gateway verifies the agent access key', decision: authenticated, auth: true },
    { kind: isList ? 'tool-dispatched' : 'policy-check', from: 'gateway', to: policyHop?.outcome === 'fail' ? 'agent' : 'gateway', title: isList ? 'Gateway returns its tool catalog' : 'Gateway checks the agent grant and secret scope', decision: policyHop, response: true },
  ];
  if (custodian) steps.push({ kind: 'credential-access', from: custodian.outcome === 'pass' ? 'custodian' : 'gateway', to: 'agent', title: custodian.outcome === 'pass' ? 'Custodian returns the labelled MOCK credential' : 'Custodian release is not reached', decision: custodian, response: true });
  return steps.map((s, i) => {
    const h = base(run, i + 1, s.kind, s.from, s.to, s.title, s.decision?.evidence ?? s.title, s.decision?.evidence ?? s.title, s.decision);
    if (s.request && h.verdict !== 'skip') h.request = s.request;
    if (s.auth) h.request = { headers: { ...t.request.headers, authorization: s.decision?.outcome === 'pass' ? t.request.headers.authorization : "Bearer <not the agent's mock key>" } };
    if (s.auth && s.decision?.outcome === 'fail') withResponse(h, t);
    else if (s.response && s.decision?.outcome !== 'skipped' && s.kind !== 'policy-check') withResponse(h, t);
    else if (s.kind === 'policy-check' && s.decision?.outcome === 'fail') withResponse(h, t);
    else if (h.verdict !== 'skip') h.response = null;
    if (!h.request && h.verdict !== 'skip') h.request = null;
    // The opaque MOCK-issued payload is a credential in the MCP body, never a token claim.
    if (s.kind === 'credential-access') { h.credentialKind = 'mock-opaque-credential'; h.tokenKind = 'none'; }
    return h;
  });
}

const noTokens = (hops) => hops.length ? 'This run carries no tokens.' : 'No tokens yet — run the agent to see its token chain here.';

export function consoleForRun(run) {
  const hops = hopsForRun(run);
  const traceparent = run.traceparent ?? run.trace.traceparent ?? null;
  const raw = { ...redactedTrace(run.trace), runId: runId(run), traceparent };
  return { prompts: PROMPTS, runIds: [runId(run)], simulated: run.trace.simulated === true, hops, trace: [redactedTrace(raw)], tokens: [], tokensEmpty: noTokens(hops), traceparent };
}
export function consoleForRuns(runs = []) {
  let n = 0;
  const hops = runs.flatMap((run) => hopsForRun(run).map((hop) => ({ ...hop, step: hop.n, n: ++n })));
  return { prompts: PROMPTS, runIds: runs.map((run) => runId(run)), simulated: runs.some((run) => run.trace?.simulated === true), hops, trace: runs.map((run) => consoleForRun(run).trace[0]), tokens: [], tokensEmpty: noTokens(hops), traceparent: runs[0]?.traceparent ?? null };
}
