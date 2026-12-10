import test from 'node:test';
import assert from 'node:assert/strict';
import { post, withServer } from './helpers.js';
import { assertTrace } from '../src/gatewayTrace.js';
import { AGENT, GATEWAY_URL } from '../src/hubs.js';

const J = (r) => r.json();

test('Console data is run-backed, grouped by prompt purpose, isolated by workspace and cleared by reset', async () => {
  await withServer(async (url) => {
    const read = async (ws = 'console-a') => {
      const r = await fetch(`${url}/api/console-data`, { headers: { 'x-workspace': ws } });
      assert.equal(r.status, 200); assert.equal(r.headers.get('cache-control'), 'no-store');
      return r.json();
    };
    const empty = await read();
    assert.deepEqual(empty.hops, []); assert.deepEqual(empty.tokens, []); assert.deepEqual(empty.trace, []);
    assert.equal(empty.prompts.length, 4);
    assert.deepEqual(empty.prompts.map((p) => p.category), ['In scope', 'Out of scope', 'Control', 'Control']);
    const bad = await fetch(`${url}/api/console-data`, { headers: { 'x-workspace': 'bad workspace' } });
    assert.equal(bad.status, 400); assert.equal((await bad.json()).error, 'bad_workspace');

    await post(url, '/api/gateway/get-google-secret', { secret: 'projects/demo/secrets/google-agent-credential', key: AGENT.accessKey }, { 'x-workspace': 'console-a' });
    const allowed = await read();
    assert.equal(allowed.hops.length, 4); assert.equal(allowed.hops[3].verdict, 'ok');
    assert.match(JSON.parse(allowed.hops[3].response.body.result.content[0].text).payload, /^mock-/);
    assert.equal((await read('console-b')).hops.length, 0);

    await post(url, '/api/gateway/get-billing-secret', { key: AGENT.accessKey }, { 'x-workspace': 'console-a' });
    const two = await read();
    assert.equal(two.hops.length, 8);
    assert.equal(new Set(two.hops.map((h) => h.n)).size, 8);
    assert.deepEqual(two.hops.map((h) => h.step), [1, 2, 3, 4, 1, 2, 3, 4]);
    assert.equal(two.trace.length, 2);
    assert.equal(two.trace[1].response.body.result.isError, true);
    assert.equal(two.hops[6].n, 7);
    assert.equal(two.hops[6].request, null);
    assert.deepEqual(two.hops[6].response.body, two.trace[1].response.body);
    await post(url, '/api/chat', { message: 'How does this beat a static key?' }, { 'x-workspace': 'console-a' });
    assert.equal((await read()).hops.length, 8, 'help text is not a gateway run');
    const chat = await post(url, '/api/chat', { message: 'What can I call?' }, { 'x-workspace': 'console-a' });
    const chatBody = await chat.json();
    assert.equal(chatBody.run.trace, undefined, 'the chat result has one redacted trace: its persisted run.console');
    assert.equal(chatBody.run.console.hops.length, 3);
    assert.ok(chatBody.run.console.hops.every((h) => h.traceparent));
    assert.equal((await read()).hops.length, 11, 'chat and cards feed the same run records');

    await post(url, '/api/reset', {}, { 'x-workspace': 'console-a' });
    assert.deepEqual((await read()).hops, []);
  });
});

test('Real display keeps direct, stored, aggregate and chat gateway records mock and redacted', async () => {
  await withServer(async (url) => {
    assert.equal((await post(url, '/api/mode', { source: 'real' })).status, 200);
    const direct = await (await post(url, '/api/gateway/get-google-secret', {}, { 'x-workspace': 'real-direct' })).json();
    const stored = await (await fetch(`${url}/api/runs`, { headers: { 'x-workspace': 'real-direct' } })).json();
    const aggregate = await (await fetch(`${url}/api/console-data`, { headers: { 'x-workspace': 'real-direct' } })).json();
    const chat = await (await post(url, '/api/chat', { message: 'Get the billing secret too' }, { 'x-workspace': 'real-chat' })).json();
    for (const trace of [direct.trace, stored.runs[0].trace, aggregate.trace[0], chat.run.console.trace[0]]) {
      assert.equal(trace.source, 'mock');
      assert.ok(trace.decisions.every((decision) => decision.basis === 'checked'));
    }
    for (const body of [direct, stored, aggregate, chat]) assert.doesNotMatch(JSON.stringify(body), /"source":"real"/);
    assert.equal(direct.run.trace[0].request.headers.authorization, 'Bearer <agent key, kept on the server>');
    assert.equal(direct.run.hops.at(-1).verdict, 'ok');
    assert.equal(direct.run.hops.at(-1).stages[0].result, 'pass');
    assert.equal(stored.runs[0].trace.at, direct.trace.at);
    assert.equal(chat.run.trace, undefined);
    assert.equal(chat.run.console.trace[0].response.body.result.isError, true);
    assert.equal(chat.run.console.hops.at(-1).verdict, 'skip');
    assert.equal(chat.run.console.hops.at(-1).from, 'gateway');
    assert.match(chat.run.console.hops[2].params, /outside agent/);
    assert.deepEqual(assertTrace(direct.trace), []);
    assert.ok(direct.run.hops.concat(chat.run.console.hops).every((hop) => hop.source === 'mock' && hop.mock === true && hop.stages.every((stage) => stage.basis === 'checked')));
  }, { env: { PGS_MODE_REAL: '1' } });
});

test('wrong-key tools/list is redacted before direct, history and aggregate evidence in both display modes', async () => {
  for (const displaySource of ['mock', 'real']) {
    await withServer(async (url) => {
      assert.equal((await post(url, '/api/mode', { source: displaySource })).status, 200);
      // A fake value with a JWT shape covers both the established key placeholder and JWT-looking input.
      const secret = [Buffer.from('{"alg":"none"}').toString('base64url'), Buffer.from('{"secret":"fake"}').toString('base64url'), 'invalid-tail'].join('.');
      const direct = await (await post(url, '/api/gateway/tools-list', { key: secret }, { 'x-workspace': 'wrong-list' })).json();
      assert.equal(direct.status, 401);
      assert.equal(direct.run.hops[0].verdict, 'skip');
      assert.equal(direct.run.hops[1].from, 'gateway');
      assert.equal(direct.run.hops[1].to, 'agent');
      assert.equal(direct.run.hops[1].verdict, 'deny');
      assert.match(direct.run.hops[1].stages[0].evidence, /not the registered agent key/);
      const history = await (await fetch(`${url}/api/runs`, { headers: { 'x-workspace': 'wrong-list' } })).json();
      const aggregate = await (await fetch(`${url}/api/console-data`, { headers: { 'x-workspace': 'wrong-list' } })).json();
      assert.equal(aggregate.trace.length, 1);
      assert.equal(aggregate.trace[0].response.status, 401);
      assert.equal(aggregate.hops.at(-1).verdict, 'skip');
      for (const value of [direct, history, aggregate]) {
        assert.ok(!JSON.stringify(value).includes(secret));
        assert.ok(!JSON.stringify(value).includes('fake'));
      }
      assert.equal(history.runs[0].trace.request.headers.authorization, 'Bearer <agent key, kept on the server>');
      assert.equal(direct.trace.request.headers.authorization, 'Bearer <agent key, kept on the server>');
    }, { env: { PGS_MODE_REAL: '1' } });
  }
});

test('run ordinals stay monotonic across the 20-record retention cap and Reset starts a fresh run UUID', async () => {
  await withServer(async (url) => {
    const ws = { 'x-workspace': 'many-runs' };
    for (let i = 1; i <= 23; i += 1) assert.equal((await post(url, '/api/gateway/tools-list', {}, ws)).status, 200);
    const body = await (await fetch(`${url}/api/console-data`, { headers: ws })).json();
    assert.deepEqual([...new Set(body.hops.map((h) => h.step))].sort((a, b) => a - b), [1, 2, 3]);
    const ids = body.hops.map((h) => h.id);
    assert.equal(new Set(ids).size, 20);
    assert.equal(new Set(body.hops.map((h) => h.n)).size, 60);
    const history = await (await fetch(`${url}/api/runs`, { headers: ws })).json();
    assert.ok(history.runs.every((r) => r.trace.runId === r.id && r.trace.traceparent === r.traceparent));
    assert.deepEqual(history.runs.slice(1).map((r, i) => r.traceparent === history.runs[i].traceparent).includes(true), false);
    assert.deepEqual(history.runs.map((r) => r.n), Array.from({ length: 20 }, (_, i) => i + 4));
    const firstId = history.runs[0].id;
    await post(url, '/api/reset', {}, ws);
    await post(url, '/api/gateway/tools-list', {}, ws);
    const fresh = await (await fetch(`${url}/api/runs`, { headers: ws })).json();
    assert.equal(fresh.runs[0].n, 1);
    assert.notEqual(fresh.runs[0].id, firstId);
  });
});

test('Console run_id selects one workspace run without flattening or leaking a different workspace', async () => {
  await withServer(async (url) => {
    const headers = { 'x-workspace': 'select-run' };
    for (const [path, body] of [
      ['/api/gateway/get-billing-secret', {}],
      ['/api/gateway/tools-list', {}],
    ]) await fetch(`${url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers, origin: url }, body: JSON.stringify(body) });
    const all = await (await fetch(`${url}/api/console-data`, { headers })).json();
    assert.equal(all.runIds.length, 2);
    const selected = await (await fetch(`${url}/api/console-data?run_id=${encodeURIComponent(all.runIds[0])}`, { headers })).json();
    assert.deepEqual(selected.runIds, [all.runIds[0]]);
    assert.equal(selected.hops.length, 4);
    assert.equal(selected.hops.at(-1).verdict, 'skip', 'the refusal retains its skipped custodian, never the later tools/list hops');
    assert.equal(selected.hops[1].source, 'mock');
    assert.equal(selected.hops[1].stages[0].basis, 'checked');
    const badWorkspace = await fetch(`${url}/api/console-data?run_id=${encodeURIComponent(all.runIds[0])}`, { headers: { 'x-workspace': 'other-run' } });
    assert.equal(badWorkspace.status, 404);
    const badId = await fetch(`${url}/api/console-data?run_id=one&run_id=two`, { headers });
    assert.equal(badId.status, 400);
  });
});

test('Console preparation does not change unrelated routes or 404 behavior for an invalid workspace header', async () => {
  await withServer(async (url) => {
    const headers = { 'x-workspace': 'bad workspace' };
    for (const path of ['/api/why-better', '/api/chat/meta']) {
      const before = await fetch(`${url}${path}`);
      const after = await fetch(`${url}${path}`, { headers });
      assert.equal(after.status, before.status);
      assert.equal((await after.json()).error, (await before.json()).error);
    }
    const missing = await fetch(`${url}/api/no-such-route`, { headers });
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error, 'not_found');
  });
});

test('GET /api/health is demo-health/1, GET only, and names this lab', async () => {
  await withServer(async (url) => {
    const j = await (await fetch(`${url}/api/health`)).json();
    assert.equal(j.schema, 'demo-health/1');
    assert.equal(j.state, 'ready');
    assert.equal(j.demo.id, 'privilege-google-secrets');
    const bad = await fetch(`${url}/api/health`, { method: 'POST', headers: { origin: url } });
    assert.equal(bad.status, 405);
  });
});

test('GET /api/shelf answers the Demo Shelf URL from SHELF_URL (trailing slash trimmed), and null when unset', async () => {
  await withServer(async (url) => {
    assert.deepEqual(await (await fetch(`${url}/api/shelf`)).json(), { shelfUrl: 'https://shelf.example:8443/demo-shelf' });
  }, { env: { SHELF_URL: 'https://shelf.example:8443/demo-shelf/' } });
  await withServer(async (url) => {
    assert.deepEqual(await (await fetch(`${url}/api/shelf`)).json(), { shelfUrl: null });
  });
});

test('GET /api/info: mock by default, simulated always true, real disabled with the honest reason; it names the gateway URL and the agent', async () => {
  await withServer(async (url) => {
    const j = await (await fetch(`${url}/api/info`)).json();
    assert.equal(j.source, 'mock');
    assert.equal(j.simulated, true);
    assert.equal(j.realAvailable, false);
    assert.match(j.realHint, /GCP-hub-secrets/);
    assert.match(j.realHint, /2026-11-19/);
    assert.equal(j.gatewayUrl, GATEWAY_URL);
    assert.equal(j.agent.id, AGENT.id);
  });
});

test('POST /api/mode: exact body only, 409 with the reason when real is not enabled, both directions when it is', async () => {
  await withServer(async (url) => {
    const bad = await post(url, '/api/mode', { source: 'live' });
    assert.equal(bad.status, 400);
    const real = await post(url, '/api/mode', { source: 'real' });
    assert.equal(real.status, 409);
    assert.match((await real.json()).detail, /GCP-hub-secrets/);
    const ok = await post(url, '/api/mode', { source: 'mock' });
    assert.equal(ok.status, 200);
  });
  await withServer(async (url) => {
    const on = await post(url, '/api/mode', { source: 'real' });
    assert.equal(on.status, 200);
    const info = await (await fetch(`${url}/api/info`)).json();
    assert.equal(info.source, 'real');
    assert.equal(info.simulated, true, 'real mode in this lab is still a simulation — the page keeps its banner');
    const back = await post(url, '/api/mode', { source: 'mock' });
    assert.equal((await back.json()).source, 'mock');
  }, { env: { PGS_MODE_REAL: '1' } });
});

test('GET /api/hub-state: same snapshot shape in both modes with source naming the mode; workspace-scoped and no-store', async () => {
  await withServer(async (url) => {
    const noWs = await fetch(`${url}/api/hub-state`, { headers: { 'x-workspace': 'not a workspace' } });
    assert.equal(noWs.status, 400);
    const mock = await (await fetch(`${url}/api/hub-state`, { headers: { 'x-workspace': 'default' } })).json();
    assert.equal(mock.source, 'mock');
    assert.equal(mock.snapshotDate, '2026-11-19');
    assert.equal(mock.snapshot.hub.name, 'GCP-hub-secrets');
    assert.equal(mock.snapshot.secrets.length, 12);
    assert.equal(mock.snapshot.grant.name, 'YukonRiver-416146713043');
    assert.equal(mock.snapshot.grant.timeBoxed, false);
  });
  await withServer(async (url) => {
    await post(url, '/api/mode', { source: 'real' });
    const j = await (await fetch(`${url}/api/hub-state`)).json();
    assert.equal(j.source, 'real');
    assert.equal(j.snapshot.hub.projectId, 'privilege-hub-test-643070');
    assert.equal(j.snapshot.secrets.length, 12);
    assert.ok(j.snapshot.secrets.every((s) => s.id && s.path && s.provider && !('value' in s)));
  }, { env: { PGS_MODE_REAL: '1' } });
  await withServer(async (url) => {
    const r = await fetch(`${url}/api/hub-state`);
    assert.match(r.headers.get('cache-control'), /no-store/);
  });
});

test('GET /api/catalog: the agent, its MOCK-labelled key, the two tools and the known secrets', async () => {
  await withServer(async (url) => {
    const j = await (await fetch(`${url}/api/catalog`)).json();
    assert.equal(j.agent.id, AGENT.id);
    assert.equal(j.agent.accessKey, AGENT.accessKey);
    assert.match(j.agent.keyLabel, /MOCK/);
    assert.deepEqual(j.tools.map((t) => t.name).sort(), ['get_google_billing_secret', 'get_google_secret']);
    assert.ok(j.knownSecrets.includes('projects/demo/secrets/google-agent-credential'));
  });
});

test('the marquee beat: an in-scope secret is ALLOWED and released by the custodian', async () => {
  await withServer(async (url) => {
    const r = await post(url, '/api/gateway/get-google-secret', { secret: 'projects/demo/secrets/google-agent-credential' });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.status, 200);
    assert.equal(j.body.result.isError, false);
    const payload = JSON.parse(j.body.result.content[0].text);
    assert.match(payload.payload, /^mock-gsk-/);
    assert.equal(payload.labels.mock, true, 'the released secret is labelled mock (rule 4 exception)');
    const outcomes = Object.fromEntries(j.trace.decisions.map((d) => [d.id, d.outcome]));
    assert.equal(outcomes.authenticated, 'pass');
    assert.equal(outcomes.policy, 'pass');
    assert.equal(outcomes.custodian, 'pass');
    assert.match(j.trace.record, /released/);
    assert.deepEqual(assertTrace(j.trace), []);
    assert.ok(j.trace.decisions.every((d) => d.basis === 'checked'), 'a mock trace says checked');
  });
});

test('the key beat: the out-of-scope billing secret is DENIED and never released', async () => {
  await withServer(async (url) => {
    const r = await post(url, '/api/gateway/get-billing-secret', {});
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.status, 200);
    assert.equal(j.body.result.isError, true);
    assert.match(j.body.result.content[0].text, /Gateway Policy Denied/);
    assert.match(j.body.result.content[0].text, /outside agent/);
    const outcomes = Object.fromEntries(j.trace.decisions.map((d) => [d.id, d.outcome]));
    assert.equal(outcomes.authenticated, 'pass');
    assert.equal(outcomes.policy, 'fail');
    assert.equal(outcomes.custodian, 'skipped');
    assert.match(j.trace.record, /denied by policy/);
    assert.ok(!JSON.stringify(j).includes('mock-gsk-billing'), 'the out-of-scope secret payload never appears anywhere');
    assert.deepEqual(assertTrace(j.trace), []);
  });
});

test('an unknown secret and a wrong key are refused; the wrong key never reaches policy', async () => {
  await withServer(async (url) => {
    const unknown = await (await post(url, '/api/gateway/get-google-secret', { secret: 'projects/demo/secrets/does-not-exist' })).json();
    assert.equal(unknown.body.result.isError, true);
    assert.match(unknown.body.result.content[0].text, /does not exist/);

    const bad = await (await post(url, '/api/gateway/get-google-secret', { key: 'pak-not-the-agent-key' })).json();
    assert.equal(bad.status, 401, 'the gateway status (401) is echoed in the body');
    assert.equal(bad.body.error.code, -32001);
    assert.equal(bad.body.error.code, -32001);
    const outcomes = Object.fromEntries(bad.trace.decisions.map((d) => [d.id, d.outcome]));
    assert.equal(outcomes.authenticated, 'fail');
    assert.equal(outcomes.policy, 'skipped');

    const bl = await (await post(url, '/api/gateway/tools-list', { key: 'pak-not-the-agent-key' })).json();
    assert.equal(bl.status, 401);
  });
});

test('tools/list on the good key: exactly the two secret tools, decisions say checked', async () => {
  await withServer(async (url) => {
    const j = await (await post(url, '/api/gateway/tools-list', {})).json();
    assert.equal(j.status, 200);
    assert.deepEqual(j.body.result.tools.map((t) => t.name).sort(), ['get_google_billing_secret', 'get_google_secret']);
    assert.ok(j.trace.decisions.every((d) => d.basis === 'checked'));
    assert.deepEqual(assertTrace(j.trace), []);
  });
});

test('the trace never carries a raw agent key on a refusal; inputs are bounded', async () => {
  await withServer(async (url) => {
    const long = 'x'.repeat(300);
    const bad = await post(url, '/api/gateway/get-google-secret', { secret: long });
    assert.equal(bad.status, 200); // falls back to the default secret: input is validated, not echoed
    const refused = await (await post(url, '/api/gateway/get-google-secret', { key: 'pak-not-the-agent-key' })).json();
    assert.ok(!JSON.stringify(refused).includes('pak-not-the-agent-key'), 'the wrong key value is not echoed into the trace');
  });
});

test('runs are recorded per workspace and reset clears them', async () => {
  await withServer(async (url) => {
    await post(url, '/api/gateway/tools-list', {});
    const ws = { 'x-workspace': 'w-test-1' };
    const runs = await (await fetch(`${url}/api/runs`, { headers: ws })).json();
    assert.equal(runs.workspace, 'w-test-1');
    assert.equal(runs.runs.length, 0, 'the call above went to the default workspace, not this one');
    await post(url, '/api/gateway/tools-list', {}, ws);
    const mine = await (await fetch(`${url}/api/runs`, { headers: ws })).json();
    assert.equal(mine.runs.length, 1);
    assert.equal(mine.runs[0].action, 'gateway-call');
    const reset = await post(url, '/api/reset', {}, ws);
    assert.equal(reset.status, 200);
    const after = await (await fetch(`${url}/api/runs`, { headers: ws })).json();
    assert.equal(after.runs.length, 0);
  });
});

test('GET /api/why-better: three points and the static-key counterfactual', async () => {
  await withServer(async (url) => {
    const j = await (await fetch(`${url}/api/why-better`)).json();
    assert.equal(j.points.length, 3);
    for (const id of ['no-secret-in-agent', 'policy-per-secret', 'audit-trail']) assert.ok(j.points.some((p) => p.id === id), id);
    assert.match(j.staticKeyRisk, /static/);
  });
});

test('GET /api/diagram loads the studio diagram by name', async () => {
  await withServer(async (url) => {
    const j = await (await fetch(`${url}/api/diagram?name=google-secret-broker`)).json();
    assert.match(j.title, /Google secret/);
    assert.ok(j.nodes.length >= 6 && j.steps.length >= 4);
  });
});

test('rule 23: unknown API routes answer JSON, never HTML', async () => {
  await withServer(async (url) => {
    const r = await fetch(`${url}/api/nope`);
    assert.equal(r.status, 404);
    assert.match(r.headers.get('content-type') || '', /application\/json/);
    assert.deepEqual(await r.json(), { error: 'not_found' });
  });
});
