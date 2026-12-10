# Console-first shared-kit integration

**Status:** agreed · Tier 2 · **Owner:** curtismu7

## Goal
Make the published Console the first screen and make **Show details** open the shared Agent + Evidence views, while retaining this lab's isolated mock gateway, existing header/mode/workspace controls, saved Real hub-state semantics, and redacted run evidence.

## Acceptance criteria
1. Vendor `agent-run`, `evidence`, `top-menu` and `standalone-ui.css` byte-for-byte from AI-DEMO-Standalone `b0ed4c02e67ea81ab16473a3ca375163bbd631d3`, including PingIdentity branding and refreshable manifests. Never lab-edit those copies or build a Console/token layout locally.
2. Normal first load is `ConsoleViews`; `?details=1` and remembered kit view selection open Details. One mounted `AgentColumn` preserves controlled text, conversation, selected run and draft across destinations without rerunning requests. The existing `TopMenu` owns one header and the kit's external-header controls.
3. The lab's prompt categories, chat-generated runs and direct Run actions populate the shared diagram, trace, evidence and explicit empty-token state. The pre-run diagram uses lab actors, never invented hop outcomes. `source: "mock"` and checked bases stay intact.
4. Start over stops reveal/replay, clears server and client conversation/draft/run state, and leaves a visible empty active-run graph with prompt and Send reachable. The Start over control exists and acts only once. Reload restores stored redacted runs/text without API reruns.
5. In Mock, success, expected scope refusal, wrong key, tools/list and direct actions preserve refusal, skipped-hop and correlation data. In Real, the saved hub-state snapshot remains available but no mock trace is relabelled observed-real. **Real: BLOCKED: no live path in this lab.**
6. Test mapping, view continuity, persistence/Reset, mode honesty, redaction and failure states. Full server/web/scripts suites and Vite build pass. Verify actual actor geometry and prompt/Send entirely inside the first viewport, before a run and after Reset, at 1600×1000 and 375×812 in light and dark; exercise Details and both destinations after runs. Inspect screenshots and console; Evidence views remain the unmodified shared implementation.
7. Exact-diff independent review has no unresolved findings; publish one draft PR with evidence. Do not merge, deploy, pin in AI-DEMO-Standalone, call an upstream, alter a tenant, or create credentials without new explicit permission.

## Unhappy paths
- No run: show the known actor graph, no fabricated decision/token and usable chat.
- Loading/error evidence: expose kit pending/error status, never token inference or a successful run; retry asks only for stored data.
- Busy/repeated prompts: in-flight submission is single-flight; Step only reveals recorded hops and never sends.
- Direct/chats mixed in one workspace: explicit selection chooses a whole run; Reset affects only that workspace.
- Wrong key/out-of-scope: show the recorded refusal/skips; mock credentials never become tokens.

## Out of scope
A Real Hubs gateway/model, a new backend credential/door, changes to shared component implementation or external lab content, deployment, merge and shared submodule pinning.
