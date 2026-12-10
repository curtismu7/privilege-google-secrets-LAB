import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('the files the standalone rules ask for are present', () => {
  for (const f of ['README.md', 'CLAUDE.md', 'LICENSE', 'Dockerfile', 'docker-compose.yml', '.github/workflows/ci.yml', 'docs/talk-track.md', 'docs/safety.md', 'docs/shelf-entry.json', 'customer.config.example.json', 'content-pack.json', 'scripts/doctor.mjs', 'scripts/reset.mjs']) {
    assert.ok(fs.existsSync(path.join(root, f)), f);
  }
});

test('the shelf entry is valid and portable: relative composeFile, loopback url, health path', () => {
  const e = JSON.parse(read('docs/shelf-entry.json')).demos[0];
  assert.equal(e.id, 'privilege-google-secrets');
  assert.equal(e.kind, 'Demo');
  assert.equal(e.healthPath, '/api/health');
  assert.match(e.url, /^http:\/\/localhost:7827$/);
  assert.ok(!path.isAbsolute(e.composeFile), 'composeFile must be relative or a placeholder');
  assert.ok(!/\/Users\//.test(JSON.stringify(e)), 'no absolute home path');
});

test('customer.config.json is git-ignored, and its example only sets the four cast values', () => {
  assert.match(read('.gitignore'), /^customer\.config\.json$/m);
  assert.deepEqual(Object.keys(JSON.parse(read('customer.config.example.json')).cast).sort(), ['agentId', 'brand', 'clientId', 'host']);
});

// `personal-agent` is a legacy identifier, not ordinary English prose about an agent. The mandatory
// shared kit uses "personal agent" descriptively; matching a space would ban unmodified vendor copies.
export const forbiddenCustomerTerms = ['united airlines', 'mileageplus', 'datapower', 'optum', 'unitedhealth', 'uhg', 'member benefit', /personal[-_]agent/];
test('the customer-name screen rejects the legacy identifier without banning ordinary agent language', () => {
  assert.ok(forbiddenCustomerTerms.some((term) => 'the personal_agent id'.match(term)));
  assert.ok(forbiddenCustomerTerms.some((term) => 'the personal-agent id'.match(term)));
  assert.ok(!forbiddenCustomerTerms.some((term) => 'a personal agent answers a person'.match(term)));
});

test('the customer-name screen skips only the exact pinned shared Story dependency', () => {
  const t = read('web/src/story/story.sha256');
  assert.match(t, /^8bd5775fe5f03717eb64dad94b02bdb68c08a769240763fb87a0ab1950ede654  web\/src\/story\/storyPhrases.js$/m);
  assert.equal(forbiddenCustomerTerms.some((term) => 'a personal-agent answer'.match(term)), true);
  assert.equal(t.includes('web/src/story/nonexistent.js'), false);
});

test('no shipped text names a real customer, company or tenant', () => {
  const skip = new Set(['node_modules', 'dist', '.git', 'package-lock.json']);
  const pinned = new Map(read('web/src/story/story.sha256').split('\n').filter(Boolean).map((line) => line.split(/\s+/).reverse()));
  const hits = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      if (skip.has(name)) continue;
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (pinned.has(path.relative(root, p))) {
        // ConsumerViews imports the canonical Story kit even when this Console-only lab does not
        // show Story. Only its exact pinned files are exempt: local variants stay forbidden.
        const hash = createHash('sha256');
        assert.equal(hash.update(fs.readFileSync(p)).digest('hex'), pinned.get(path.relative(root, p)));
      } else if (!['repo.test.mjs', 'story.test.js', 'content-pack.test.mjs'].some((n) => p.endsWith(n))) {
        const t = fs.readFileSync(p, 'utf8').toLowerCase();
        for (const w of forbiddenCustomerTerms) if (t.match(w)) hits.push(`${path.relative(root, p)}: ${w}`);
      }
    }
  };
  walk(root);
  assert.deepEqual(hits, []);
});
