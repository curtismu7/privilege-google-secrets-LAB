import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_CAST, DEFAULT_VERTICAL, VERTICALS, loadCast, unfilled, verticalFrom } from '../src/cast.js';
import { buildStory, rawStory } from '../src/story.js';
import { post, withServer } from './helpers.js';
import { AIRLINE, RETIRED_AIRLINE_NAMES, findRetiredNames } from '../src/brand/airlineBrand.js';

// The shared PingAir identity is the default vertical; retail, health and finance stay selectable.
const RETIRED = /Fabrikam|Northwind|Contoso|Harbor|Vellum|Skyline|Meridian|Tessera|SkyHigh|AeroGuard Air|Larkspur|Aurelia|Mock Air/i;
const J = (r) => r.json();

test('the default vertical is airlines with the shared brand and host', () => {
  assert.equal(DEFAULT_VERTICAL, 'airlines');
  assert.equal(DEFAULT_CAST.castBrand, AIRLINE.name);
  assert.equal(DEFAULT_CAST.castHost, AIRLINE.host);
  assert.equal(DEFAULT_CAST.castAgentId, 'passenger-chat-agent');
  assert.equal(DEFAULT_CAST.castClientId, 'passenger-chat-agent');
});

test('there are four packs, and the airline pack fills every token the story uses', () => {
  assert.deepEqual(Object.keys(VERTICALS).sort(), ['airlines', 'finance', 'health', 'retail']);
  assert.deepEqual(unfilled(JSON.stringify(rawStory()), VERTICALS.airlines), []);
  assert.deepEqual(unfilled('a {{castUser}} the airline pack lacks', VERTICALS.airlines), ['castUser'], 'a story token the pack does not define is caught');
});

test('an unknown vertical id falls back to airlines; the three older packs still select', () => {
  assert.equal(verticalFrom('nope'), 'airlines');
  assert.equal(verticalFrom(undefined), 'airlines');
  assert.equal(verticalFrom('__proto__'), 'airlines');
  for (const [id, brand] of [['retail', 'Northwind Retail'], ['health', 'Contoso Health'], ['finance', 'Fabrikam Bank']]) {
    assert.equal(verticalFrom(id), id);
    assert.equal(loadCast(null, id).castBrand, brand);
  }
  assert.equal(loadCast(null, 'airlines').castBrand, AIRLINE.name);
});

test('GET /api/scenarios: no query and an unknown vertical give the shared airline; ?vertical= still selects the older packs', async () => {
  await withServer(async (url) => {
    for (const q of ['', '?vertical=bogus', '?vertical=airlines']) assert.equal((await J(await fetch(`${url}/api/scenarios${q}`))).cast.castBrand, AIRLINE.name, q);
    for (const [id, brand] of [['retail', 'Northwind Retail'], ['health', 'Contoso Health'], ['finance', 'Fabrikam Bank']]) assert.equal((await J(await fetch(`${url}/api/scenarios?vertical=${id}`))).cast.castBrand, brand, id);
  });
});

test("a saved customer.config.json (including a colleague's old brand) still wins, and the example derives from AIRLINE", () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pgs-cast-')), 'customer.config.json');
  fs.writeFileSync(f, JSON.stringify({ cast: { brand: RETIRED_AIRLINE_NAMES[0], host: 'saved' } }));
  const c = loadCast(f, 'airlines');
  assert.equal(c.castBrand, RETIRED_AIRLINE_NAMES[0]); assert.equal(c.castHost, 'saved'); assert.equal(c.castAgentId, 'passenger-chat-agent');
  const ex = JSON.parse(fs.readFileSync(new URL('../../customer.config.example.json', import.meta.url), 'utf8'));
  assert.deepEqual(ex.cast, { brand: AIRLINE.name, agentId: 'passenger-chat-agent', clientId: 'passenger-chat-agent', host: AIRLINE.host });
  assert.deepEqual(loadCast(new URL('../../customer.config.example.json', import.meta.url).pathname), DEFAULT_CAST, 'the example reproduces the default');
});

test('retired-names sweep over the rendered default run: catalog, story, diagram, hub state, why-better, the three gateway calls, talk track and content pack', async () => {
  await withServer(async (url) => {
    const seen = {};
    for (const p of ['/api/info', '/api/catalog', '/api/scenarios', '/api/diagram?name=google-secret-broker', '/api/diagram?vertical=airlines&name=google-secret-broker', '/api/hub-state', '/api/why-better']) seen[p] = await (await fetch(`${url}${p}`)).text();
    for (const f of ['docs/talk-track.md', 'content-pack.json']) seen[f] = fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
    for (const p of ['/api/gateway/tools-list', '/api/gateway/get-google-secret', '/api/gateway/get-billing-secret']) seen[p] = await (await post(url, p, {})).text();
    seen['/api/runs'] = await (await fetch(`${url}/api/runs`)).text();
    for (const [p, text] of Object.entries(seen)) { assert.ok(text.length > 20, p); assert.doesNotMatch(text, RETIRED, p); }
    assert.match(seen['/api/scenarios'], new RegExp(AIRLINE.name));
    assert.deepEqual(findRetiredNames(Object.values(seen).join('\n')), []);
  });
});

// The page renders story.intro and nothing else that names the business, so the brand has to be in the intro itself.
test('the intro on the page names the shared brand by default, the chosen pack or saved brand otherwise', async () => {
  await withServer(async (url) => {
    const intro = async (q) => (await J(await fetch(`${url}/api/scenarios${q}`))).intro;
    assert.match(await intro(''), new RegExp(AIRLINE.name));
    for (const [id, { castBrand }] of Object.entries(VERTICALS)) {
      const text = await intro(`?vertical=${id}`);
      assert.ok(text.includes(castBrand), `${id}: ${text}`);
      assert.deepEqual(unfilled(text, {}), [], id);
      for (const [other, o] of Object.entries(VERTICALS)) if (other !== id) assert.ok(!text.includes(o.castBrand), `${id} also names ${other}`);
    }
  });
  const long = 'The Very Long Named Airline Of Everywhere';
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pgs-cast-')), 'customer.config.json');
  fs.writeFileSync(f, JSON.stringify({ cast: { brand: long } }));
  const cast = loadCast(f);
  assert.ok(buildStory(cast).intro.includes(cast.castBrand), 'a saved brand reaches the intro');
});
