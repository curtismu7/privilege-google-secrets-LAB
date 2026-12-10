import test from 'node:test';
import assert from 'node:assert/strict';
import { consoleForRuns, hopsForRun, consoleForRun, TRACEPARENT } from '../src/consoleData.js';
import { assertTrace } from '../src/gatewayTrace.js';
import { AGENT, GATEWAY_URL, TOOLS, toolsList, getGoogleSecret, getBillingSecret } from '../src/hubs.js';

const GOOD = `Bearer ${AGENT.accessKey}`;
const SECRET = 'projects/demo/secrets/google-agent-credential';
const TRACE_RE = /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/;
const fixture = (call, n = 1, at = '2026-12-07T20:30:00.000Z', traceparent = TRACEPARENT) => ({
  runId: `run-${n}`, n, tool: call.rpcMethod, decision: call.decision, at, traceparent,
  trace: { ...call.trace, at, runId: `run-${n}`, traceparent, request: { ...call.trace.request, headers: { ...call.trace.request.headers, traceparent } } },
});
const expectHop = (hop, n, kind, verdict) => {
  assert.equal(hop.n, n); assert.equal(hop.kind, kind); assert.equal(hop.verdict, verdict);
  assert.equal(hop.at, '2026-12-07T20:30:00.000Z'); assert.equal(hop.simulated, undefined);
  assert.ok(hop.at); assert.match(hop.traceparent, TRACE_RE); assert.equal(hop.mock, true);
  assert.ok(hop.title && hop.narrative && hop.fact);
  assert.ok(hop.sid && hop.id && hop.params);
};

test('an empty run has no fabricated hops or tokens, and keeps the four existing starters', () => {
  const out = consoleForRuns([]);
  assert.deepEqual(out.hops, []); assert.deepEqual(out.trace, []); assert.deepEqual(out.tokens, []);
  assert.equal(out.traceparent, null);
  assert.match(out.tokensEmpty, /no tokens/i);
  assert.deepEqual(out.prompts.map((p) => p.category), ['In scope', 'Out of scope', 'Control', 'Control']);
  assert.ok(out.prompts.every((p) => typeof p.purpose === 'string' && p.purpose.length > 0 && typeof p.text === 'string' && p.text.length > 0));
  assert.deepEqual(out.prompts.map((p) => p.text), [
    'Get the flight-status secret', 'Get the billing secret too', 'What can I call?', 'What happens with a wrong key?',
  ]);
});

test('an allowed secret call derives request, key verification, policy and custodian release hops from its one trace', () => {
  const run = fixture(getGoogleSecret({ secret: SECRET, authorization: GOOD }));
  const out = consoleForRuns([run]);
  assert.deepEqual(out.runIds, ['run-1']);
  assert.deepEqual(out.runOrdinals, [run.n]);
  assert.equal(out.hops.length, 4);
  ['credential-access', 'identity-check', 'policy-check', 'credential-access'].forEach((kind, i) => expectHop(out.hops[i], i + 1, kind, 'ok'));
  assert.equal(out.hops[1].id, 'run-1'); assert.match(out.hops[1].params, /recognised agent/);
  assert.match(out.hops[2].params, /in scope/);
  assert.match(out.hops[3].params, /MOCK secret, labelled/);
  assert.deepEqual(out.hops[3].request, null);
  const payload = JSON.parse(out.hops[3].response.body.result.content[0].text);
  assert.equal(payload.labels.source, 'mock-google-secret-manager'); assert.equal(payload.labels.mock, true);
  assert.equal(out.hops[0].response, null); assert.equal(out.hops[1].response, null); assert.equal(out.hops[2].response, null);
  assert.equal(out.hops[0].request.body.params.name, 'get_google_secret');
  assert.equal(out.hops[0].request.body.params.arguments.secret, SECRET);
  assert.equal(out.hops[0].request.headers.authorization, undefined);
  assert.equal(out.hops[0].request.headers.traceparent, out.hops[0].traceparent);
  assert.equal(out.hops[0].request.headers.traceparent.split('-')[1], out.trace[0].traceparent.split('-')[1]);
  assert.equal(out.hops[1].request.headers.authorization, 'Bearer <agent key, kept on the server>');
  assert.deepEqual(out.trace[0], { ...run.trace, runId: 'run-1', traceparent: run.traceparent, request: { ...run.trace.request, headers: { ...run.trace.request.headers, traceparent: run.traceparent } } });
  assert.equal(out.traceparent, run.traceparent);
});

test('tools/list records its request and response; policy refusal stops before release', () => {
  const list = consoleForRuns([fixture(toolsList({ authorization: GOOD }))]);
  assert.deepEqual(list.hops.map((h) => h.kind), ['tool-dispatched', 'identity-check', 'tool-dispatched']);
  assert.equal(list.hops[2].response.body.result.tools.length, 2);
  assert.match(list.hops[2].params, /2/);

  const denied = consoleForRuns([fixture(getBillingSecret({ authorization: GOOD }))]);
  assert.deepEqual(denied.hops.map((h) => h.kind), ['credential-access', 'identity-check', 'policy-check', 'credential-access']);
  assert.equal(denied.hops[3].verdict, 'skip');
  assert.equal(denied.hops[2].verdict, 'deny'); assert.equal(denied.hops[2].to, 'agent');
  assert.equal(denied.hops[2].response.status, 200);
  assert.equal(denied.hops[2].response.body.result.isError, true);
  assert.ok(!JSON.stringify(denied).includes('demo-not-the-agent-key'));
});

test('wrong-key refusal never echoes its key or fabricates a policy evaluation or release', () => {
  const out = consoleForRuns([fixture(getGoogleSecret({ secret: SECRET, authorization: 'Bearer wrong-secret-key' }))]);
  assert.deepEqual(out.hops.map((h) => h.verdict), ['skip', 'deny', 'skip']);
  assert.equal(out.hops[0].from, 'agent');
  assert.equal(out.hops[0].to, 'gateway');
  assert.deepEqual(out.hops[0].request, {});
  assert.match(out.hops[0].note, /not reached/);
  assert.equal(out.hops.find((h) => h.verdict === 'deny').from, 'gateway');
  assert.equal(out.hops[1].response.status, 401);
  assert.match(out.hops[1].params, /not the registered agent key/i);
  assert.ok(!JSON.stringify(out).includes('wrong-secret-key'));
  assert.ok(!JSON.stringify(out).includes('demo-not-the-agent-key'));
});

test('distinct runs stay separate and retain their mock source and checked decisions', () => {
  const a = fixture(toolsList({ authorization: GOOD }), 1);
  const b = fixture(getBillingSecret({ authorization: GOOD }), 2, '2026-12-07T20:31:00.000Z', '00-33333333333333333333333333333333-3333333333333333-01');
  assert.deepEqual(assertTrace(b.trace), []);
  const out = consoleForRuns([a, b]);
  assert.equal(out.hops.length, 7);
  assert.equal(out.hops[0].id, 'run-1'); assert.equal(out.hops[6].id, 'run-2');
  assert.deepEqual(out.hops.map((h) => h.n), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(out.hops[3].id, 'run-2');
  assert.deepEqual(out.hops.slice(3).map((h) => h.step), [1, 2, 3, 4]);
  assert.deepEqual(out.trace[0].response, a.trace.response);
  assert.ok(out.trace.every((trace) => trace.source === 'mock' && trace.decisions.every((decision) => decision.basis === 'checked')));
  assert.ok(out.hops.every((hop) => hop.source === 'mock' && hop.stages.every((stage) => stage.basis === 'checked')));
  assert.ok(!JSON.stringify(out).includes('demo-not-the-agent-key'));
});

test('raw trace and each hop correlate explicitly, with one trace id per run and unique executed span ids', () => {
  const first = getGoogleSecret({ secret: SECRET, authorization: GOOD });
  const second = getBillingSecret({ authorization: GOOD });
  const out = consoleForRuns([
    fixture(first, 1, undefined, '00-11111111111111111111111111111111-1111111111111111-01'),
    fixture(second, 2, undefined, '00-22222222222222222222222222222222-2222222222222222-01'),
  ]);
  for (const [index, runId] of ['run-1', 'run-2'].entries()) {
    const raw = out.trace[index];
    const hops = out.hops.filter((h) => h.id === runId);
    assert.equal(raw.runId, runId);
    assert.equal(raw.traceparent, index ? '00-22222222222222222222222222222222-2222222222222222-01' : '00-11111111111111111111111111111111-1111111111111111-01');
    assert.equal(raw.request.headers.traceparent, raw.traceparent);
    const executed = hops.filter((h) => h.verdict !== 'skip');
    assert.ok(executed.length > 0);
    assert.ok(hops.filter((h) => h.verdict === 'skip').every((h) => h.traceparent === undefined));
    assert.ok(executed.every((h) => h.traceparent.split('-')[1] === raw.traceparent.split('-')[1]));
    assert.equal(new Set(executed.map((h) => h.traceparent)).size, executed.length);
  }
  assert.equal(new Set(out.hops.map((h) => h.traceparent).filter(Boolean)).size, 7);
  assert.equal(out.runIds.length, 2);
  assert.deepEqual(out.runIds, ['run-1', 'run-2']);
});

test('raw correlation cannot be forged by a caller-supplied trace header', () => {
  const run = fixture(toolsList({ authorization: GOOD }));
  run.trace.request.headers.traceparent = '00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-aaaaaaaaaaaaaaaa-01';
  assert.throws(() => consoleForRun(run), /request header and run root differ/);
  const newRoot = '00-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb-bbbbbbbbbbbbbbbb-01';
  const good = fixture(toolsList({ authorization: GOOD }), 1, undefined, newRoot);
  const correlated = consoleForRun(good);
  assert.equal(correlated.trace[0].request.headers.traceparent, newRoot);
  assert.equal(correlated.trace[0].traceparent, newRoot);
  assert.equal(correlated.hops[0].request.headers.traceparent, correlated.hops[0].traceparent);
});

test('a run cannot claim a raw trace owned by a different run or trace root', () => {
  const run = fixture(toolsList({ authorization: GOOD }));
  assert.throws(() => consoleForRun({ ...run, runId: 'different-run' }), /run correlation/);
  assert.throws(() => consoleForRun({ ...run, trace: { ...run.trace, runId: 'different-run' } }), /run correlation/);
  assert.throws(() => consoleForRun({ ...run, trace: { ...run.trace, traceparent: '00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-aaaaaaaaaaaaaaaa-01' } }), /trace correlation/);
});

test('skipped hops carry no execution metadata, empty exchanges and an honest note', () => {
  for (const call of [
    getGoogleSecret({ secret: SECRET, authorization: 'Bearer wrong-secret-key' }),
    getBillingSecret({ authorization: GOOD }),
  ]) {
    const skipped = consoleForRun(fixture(call)).hops.filter((h) => h.verdict === 'skip');
    assert.ok(skipped.length > 0);
    for (const hop of skipped) {
      assert.equal(hop.at, undefined);
      assert.equal(hop.traceparent, undefined);
      assert.deepEqual(hop.request, {});
      assert.deepEqual(hop.response, {});
      assert.equal(hop.fact, 'not in this path');
      assert.match(hop.note, /not reached/);
    }
  }
});

test('stored mock evidence stays mock; no real display conversion exists', () => {
  const run = fixture(getGoogleSecret({ secret: SECRET, authorization: GOOD }));
  const out = consoleForRun(run);
  assert.ok(out.hops.every((hop) => hop.mock === true && hop.source === 'mock' && hop.stages.every((stage) => stage.basis === 'checked')));
  assert.equal(out.trace[0].source, 'mock');
  assert.ok(out.trace[0].decisions.every((decision) => decision.basis === 'checked'));
  assert.doesNotMatch(JSON.stringify(out), /"source":"real"/);
});

test('invalid traces are rejected, not partially converted into Console evidence', () => {
  const run = fixture(toolsList({ authorization: GOOD }));
  run.trace.decisions[0].outcome = 'made-up';
  assert.throws(() => hopsForRun(run), /invalid trace/);
  assert.throws(() => hopsForRun({ ...fixture(toolsList({ authorization: GOOD })), n: 0 }), /positive integer/);
});

test('one run envelope carries both trace hops and raw passport request/response records', () => {
  const run = fixture(getGoogleSecret({ secret: SECRET, authorization: GOOD }));
  const out = consoleForRun(run);
  assert.equal(out.hops.length, 4); assert.equal(out.trace.length, 1); assert.deepEqual(out.tokens, []);
  assert.equal(out.trace[0].request.body.method, 'tools/call');
  assert.equal(out.trace[0].decisions.length, 3);
  assert.equal(out.hops[0].traceparent.split('-')[1], run.traceparent.split('-')[1]);
  assert.notEqual(out.hops[0].traceparent, run.traceparent);
  assert.equal(out.hops[0].request.body, out.trace[0].request.body);
  assert.equal(out.hops[3].response.body, out.trace[0].response.body);
});

test('the released mock credential is not presented as a JWT token', () => {
  const out = consoleForRuns([fixture(getGoogleSecret({ secret: SECRET, authorization: GOOD }))]);
  assert.deepEqual(out.tokens, []);
  const payload = JSON.parse(out.hops[3].response.body.result.content[0].text);
  assert.match(payload.payload, /^mock-/); assert.equal(payload.labels.mock, true);
});

test('traceparent constant is a valid sampled W3C trace id', () => {
  assert.match(TRACEPARENT, TRACE_RE);
  assert.ok(TOOLS.every((tool) => !GATEWAY_URL.includes(tool.name)));
});
