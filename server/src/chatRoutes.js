// The chat route (rule 31): POST /api/chat + GET /api/chat/meta, mounted inside the api router
// behind withWorkspace (same Host/origin guards and 64 kB body limit as every page route; no
// /api/api duplication). Mock answers from the lab's own offline interpreter (chatMock.js), which
// runs the SAME hubs.js calls the gateway cards run. This lab has no live data path
// (PGS_MODE_REAL=1 only enables the rule-19 switch), so the chat answers from the interpreter in
// every mode, and meta reports the agent as unconfigured-with-how-to without ever carrying a key.
import { mockTurn } from './chatMock.js';
import { AGENT_LIMITS } from './chatAgent.js';
import { consoleForRun } from './consoleData.js';

const ENV_PREFIX = 'PGS';

export function mountChat(api, { withWorkspace, workspaces, now, record = (ws, run) => workspaces.record(ws, run), runCorrelation }) {
  api.get('/chat/meta', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    // No live mode exists here: no key can turn a model on. The how-to names the variable (the
    // honest answer to "why is there no real agent"), never a value.
    res.json({
      mode: 'mock',
      agent: { configured: false, model: null, reason: `This lab has no live mode: ${ENV_PREFIX}_ANTHROPIC_API_KEY has no effect (PGS_MODE_REAL=1 only enables the rule-19 switch, and there is no live data path). Mock chat needs no key.` },
      limits: { messageChars: AGENT_LIMITS.messageChars },
    });
  });

  api.post('/chat', withWorkspace((ws, req, res) => {
    const out = mockTurn({ message: req.body?.message }, {
      ws,
      now,
      record,
      runCorrelation,
    });
    if (out.error) return res.status(out.error.status).json({ error: out.error.code, message: out.error.message });
    if (!out.run) return res.json({ mode: 'mock', reply: out.reply, ok: out.ok, run: null });
    // The public result keeps its existing summary; prepared evidence comes only from the persisted,
    // redacted run (including Real-shaped evidence), never a second raw client-side trace.
    const latest = workspaces.runs(ws).runs.at(-1);
    return res.json({ mode: 'mock', reply: out.reply, ok: out.ok, run: { ...out.run, console: consoleForRun(latest) } });
  }));
}
