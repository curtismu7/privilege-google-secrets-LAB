# Console data preparation spec

**Status:** draft **Owner:** curtismu7

## Goal
Give the shared `ConsoleViews` component one lab-owned, run-backed data adapter: real request hops, the existing prompts grouped by purpose, trace evidence, and only tokens actually present in a run. No lab-owned Console or vendored UI change.

## Acceptance criteria
1. `GET /api/console-data` returns an empty, honest data shape before a run, including the existing four What-to-type prompts grouped by purpose and a clear no-tokens state.
2. After a gateway or chat call, the endpoint derives its diagram and trace from the same trace recorded for that call, with stable ids, timestamps, W3C traceparent correlation, and no hop the trace did not report.
3. All gateway and chat traces keep their `mock` source and their computed `checked` decisions in both display modes. This lab has no live gateway: selecting the saved-snapshot Real display never relabels stored mock evidence as `real` or `observed`/`inferred`. Real mode remains the existing saved hub-state snapshot display only; it is not a live execution path. This Claude-review correction overrides the original handoff's mandatory-Real-recording direction for this lab.
4. Chat and direct gateway calls use the same stored records. Per-workspace isolation and Reset remove exactly that workspace's Console data.
5. An empty run, an authentication refusal, and a policy refusal produce no fabricated release or tokens. A MOCK-issued released credential remains explicitly labelled and is not mislabelled as a JWT.

## Unhappy paths
- Empty history: `hops`, `trace`, and `tokens` are empty; no-token wording is present.
- Repeated calls: records are appended, never replaced; every run has a unique UUID and monotonic ordinal, and flattened hops have unique selection numbers even past the 20-run retention cap.
- Credentials are redacted before persistence, including a wrong-key `tools/list`; direct, history, and aggregate responses in both display modes never expose the supplied authorization value.
- Missing/invalid workspace: existing `400 bad_workspace` behavior is unchanged.
- Refusal: preserve the recorded failing/skipped decisions and mark the corresponding hop as refused.
- Invalid trace input to the adapter, including mismatched run/root/request correlation: refuse it rather than inventing a partial, mis-correlated or secret-bearing record.
- A wrong-key denial returns a visible gateway-to-agent refused edge; its initial gateway dispatch and any later custodian step are skipped, with no execution span/time and empty exchanges.
- The exchange timestamp is assigned while the simulated exchange is constructed and preserved by storage; an absent timestamp is never borrowed from a previous run.

## Out of scope
- `ConsoleViews`, Console JSX/CSS, Show details/Classic wiring, vendored kit changes.
- Any live tenant, Google, model, or gateway call; creating/renaming any Privilege object or credential.
- Changing the saved hub-state snapshot, brand, or existing Details presentation.
- Merge, deployment, and submodule pin.

## Protected / must not break
Mock/Real honesty, existing gateway and chat behavior, per-workspace Reset, no outbound calls, trace redaction and `assertTrace`, existing tabs and released-secret display.

## Verification plan
Tests first for the adapter and endpoint, then full server/web/script tests, doctor, build, pins, gitleaks and `check-agent-standard`. Boot a newly built disposable Docker image with no env file and inspect its Mock health/info/page. Run one heavy command at a time because the Air is unreachable. An independent reviewer receives the exact committed diff. The current shared UI standard, `docs/specs/2026-12-08-console-then-details.md`, lands on Console first and opens Agent + Evidence through Show details. Actual Console views and their responsive browser proof wait for the coordinator-published `ConsoleViews` kit: it is the only remaining Console-preparation blocker. Do not hand-build the layout. Browser verification here covers the unchanged current UI.
