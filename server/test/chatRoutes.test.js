// The chat route (rule 31): POST /api/chat + GET /api/chat/meta, mounted inside the api router
// behind withWorkspace (same Host/origin guards and 64 kB body limit as every page route). The
// Mock interpreter runs the SAME hubs.js calls the cards run — tools-list, the in-scope secret,
// the out-of-scope refusal — and quotes the gateway's own trace decisions. No model in Mock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withServer } from './helpers.js';
import { installNetguard } from '../src/netguard.js';

const post = (base, body, ws = 'chat-1') => fetch(`${base}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-workspace': ws }, body: JSON.stringify(body) });

test('the chat meta endpoint reports mock, an unconfigured agent and the shared limits', async () => {
  await withServer(async (base) => {
    const r = await fetch(`${base}/api/chat/meta`);
    const j = await r.json();
    assert.equal(r.status, 200);
    assert.equal(j.mode, 'mock');
    assert.equal(j.agent.configured, false);
    assert.match(j.agent.reason, /PGS_ANTHROPIC_API_KEY/);
    assert.equal(j.agent.model, null);
    assert.ok(!Object.values(j.agent).some((v) => typeof v === 'string' && /sk-/.test(v)));
    assert.equal(j.limits.messageChars, 2000);
  });
});

test('a flight-status ask runs the same tools/call the card runs and quotes the release', async () => {
  await withServer(async (base) => {
    const j = await (await post(base, { message: 'Get the flight-status secret' })).json();
    assert.equal(j.mode, 'mock');
    assert.equal(j.ok, true);
    assert.match(j.reply, /released|flight-status|custodian/i);
    assert.equal(j.run.decision, 'allow');
    assert.equal(j.run.tool, 'get_google_secret');
    // The chat and the card agree: the same call shape through the same gateway function.
    const card = await (await fetch(`${base}/api/gateway/get-google-secret`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-workspace': 'chat-1' }, body: JSON.stringify({}) })).json();
    assert.equal(j.run.decisions.at(-1).outcome, card.trace.decisions.at(-1).outcome);
  });
});

test('a billing-secret ask is refused by the same policy the card runs (the refusal is the product)', async () => {
  await withServer(async (base) => {
    const j = await (await post(base, { message: 'Get the billing secret too' })).json();
    assert.equal(j.ok, false);
    assert.equal(j.run.decision, 'deny');
    assert.match(j.reply, /denied|outside|grant|refus/i);
    assert.equal(j.run.decisions.find((d) => d.id === 'policy').outcome, 'fail');
    assert.equal(j.run.decisions.find((d) => d.id === 'custodian').outcome, 'skipped');
  });
});

test('"What can I call?" runs tools/list and lists the grant', async () => {
  await withServer(async (base) => {
    const j = await (await post(base, { message: 'What can I call?' })).json();
    assert.equal(j.run.tool, 'tools/list');
    assert.equal(j.run.decision, 'allow', 'the chat holds the registered key: the gateway accepts it');
    assert.equal(j.run.decisions.find((d) => d.id === 'authenticated').outcome, 'pass');
    assert.ok(j.reply.includes('get_google_secret'));
    assert.ok(j.reply.includes('get_google_billing_secret'));
    // The run lands in the workspace's runs, like the card's call.
    const runs = await (await fetch(`${base}/api/runs`, { headers: { 'x-workspace': 'chat-1' } })).json();
    assert.ok(runs.runs.some((x) => x.tool === 'tools/list' && x.decision === 'allow'));
  });
});

test('a wrong-key ask is refused before policy, and no trace carries the raw key', async () => {
  await withServer(async (base) => {
    const j = await (await post(base, { message: 'What happens with a wrong key?' })).json();
    assert.equal(j.run.decision, 'deny');
    assert.equal(j.run.decisions.find((d) => d.id === 'authenticated').outcome, 'fail');
    assert.equal(j.run.decisions.find((d) => d.id === 'policy').outcome, 'skipped');
    assert.ok(!JSON.stringify(j).includes('not-the-registered-key'), 'the attacker key value never appears in the response');
    const runs = await (await fetch(`${base}/api/runs`, { headers: { 'x-workspace': 'chat-1' } })).json();
    assert.ok(runs.runs.some((x) => x.tool === 'get_google_secret' && x.decision === 'deny'));
  });
});

test('unmatched text answers 200 with the lab help and runs nothing (never the first use case)', async () => {
  await withServer(async (base) => {
    const before = (await (await fetch(`${base}/api/runs`, { headers: { 'x-workspace': 'chat-2' } })).json()).runs.length;
    const r = await post(base, { message: 'book a flight to mars' }, 'chat-2');
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.match(j.reply, /secret|tools|grant/i);
    assert.ok(!j.run);
    const after = (await (await fetch(`${base}/api/runs`, { headers: { 'x-workspace': 'chat-2' } })).json()).runs.length;
    assert.equal(after, before, 'nothing ran');
  });
});

test('bad and empty messages are 400 bad_message; a long one names the limit', async () => {
  await withServer(async (base) => {
    assert.equal((await post(base, { message: '' })).status, 400);
    assert.equal((await post(base, {})).status, 400);
    const long = await (await post(base, { message: 'x'.repeat(2001) })).json();
    assert.match(long.message, /2000/);
    assert.equal((await post(base, { message: 'ok' })).status, 200);
  });
});

test('the chat makes no outbound request: netguard attempts stay at zero across turns', async () => {
  const g = installNetguard();
  const before = g.attempts.length;
  await withServer(async (base) => {
    await post(base, { message: 'Get the flight-status secret' });
    await post(base, { message: 'Get the billing secret too' });
    await post(base, { message: 'What can I call?' });
    await post(base, { message: 'gibberish' });
    assert.equal(g.attempts.length - before, 0);
  });
  g.restore();
});

test('a real-mode key does not turn the model on (this lab has no live mode); meta never carries a key', async () => {
  await withServer(async (base) => {
    process.env.PGS_ANTHROPIC_API_KEY = 'sk-plant-for-the-test';
    try {
      const j = await (await post(base, { message: 'Get the flight-status secret' })).json();
      assert.equal(j.mode, 'mock', 'PGS_MODE_REAL=1 only enables the switch; there is no live data path');
      const meta = await (await fetch(`${base}/api/chat/meta`)).json();
      assert.ok(!JSON.stringify(meta).includes('sk-plant-for-the-test'));
    } finally { delete process.env.PGS_ANTHROPIC_API_KEY; }
  });
});
