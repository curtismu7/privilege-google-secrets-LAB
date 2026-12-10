import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import useConsoleRuns, { EMPTY } from "./useConsoleRuns.js";

const propMount = ({ fetcher, mode }) => renderHook(({ currentMode }) => useConsoleRuns({ fetcher, mode: currentMode }), { initialProps: { currentMode: mode } });

const hop = (id, verdict = "ok", basis = "checked") => ({
  id, sid: `${id}-1`, n: 1, kind: "policy-check", from: "agent", to: "gateway",
  title: verdict === "deny" ? "Policy refuses the out-of-scope secret" : "Policy permits the secret",
  verdict, source: "mock", stages: [{ name: "Policy", outcome: verdict === "deny" ? "fail" : "pass", evidence: "Recorded by the mock gateway", basis }],
});
const run = (id, verdict = "ok", ordinal = 7) => ({
  runIds: [id], runOrdinals: [ordinal], hops: [hop(id, verdict), { ...hop(`${id}-skip`, "skip"), n: 2 }],
  trace: [{ source: "mock", runId: id, request: { body: { method: "tools/call", params: { name: verdict === "deny" ? "get_google_billing_secret" : "get_google_secret" } } } }], tokens: [],
});
const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const empty = { runIds: [], hops: [], trace: [], tokens: [] };
const deferred = () => { let resolve, reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej; }); return { promise, resolve, reject }; };
const direct = (result, record) => {
  const operation = result.current.setExternalBusy(true);
  result.current.direct({ run: record, ...operation });
  result.current.setExternalBusy(false);
};
const mount = (fetcher, mode = "mock") => renderHook(() => useConsoleRuns({ fetcher, mode }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); window.sessionStorage.clear(); });
beforeEach(() => { window.sessionStorage.clear(); });

describe("the lab Console run coordinator", () => {
  it("keeps a restored complete run when the initial mode finishes loading", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(reply({ ...empty, runIds: ["restored"], trace: run("restored").trace }))
      .mockResolvedValueOnce(reply(run("restored")));
    const { result, rerender } = propMount({ fetcher, mode: null });
    await waitFor(() => expect(result.current.run.runIds).toEqual(["restored"]));
    expect(result.current.live.shown).toHaveLength(2);
    rerender({ currentMode: "mock" });
    expect(result.current.run.runIds).toEqual(["restored"]);
    expect(result.current.live.shown).toHaveLength(2);
    expect(result.current.decision.outcome).toBe("PERMIT");
    expect(fetcher.mock.calls.every(([, options]) => options?.method !== "POST")).toBe(true);
  });

  it("keeps an empty run undecided and presents a fresh unrun graph after a display-mode change", async () => {
    const fetcher = vi.fn().mockResolvedValue(reply(empty));
    const { result, rerender } = propMount({ fetcher, mode: "mock" });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(result.current.decision).toBeNull();
    // The display switch does not clear or relabel the preserved stored record.
    act(() => { direct(result, run("preserved")); });
    expect(result.current.decision.outcome).toBe("PERMIT");
    rerender({ currentMode: "real" });
    expect(result.current.run).toEqual(EMPTY);
    expect(result.current.live.shown).toEqual([]);
    expect(result.current.decision).toBeNull();
    expect(result.current.selected).toBeNull();
    await waitFor(() => expect(result.current.runs.some((entry) => entry.id === "preserved")).toBe(true));
    expect(fetcher.mock.calls.filter(([path]) => path === "/api/chat")).toHaveLength(0);
  });

  it("keeps an expected `ok:false` refusal as evidence, and help as text with no decision", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(reply(empty))
      .mockResolvedValueOnce(reply({ ok: false, reply: "Refused by policy.", run: { console: run("refusal", "deny") } }))
      .mockResolvedValueOnce(reply({ ok: false, reply: "Try one of the listed prompts.", run: null }));
    const { result } = mount(fetcher);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));

    let answered;
    await act(async () => { answered = await result.current.ask("Get the billing secret too"); });
    expect(answered).toBe(true);
    expect(result.current.run.runIds).toEqual(["refusal"]);
    expect(result.current.decision.outcome).toBe("DENY");
    expect(result.current.run.hops.at(-1).verdict).toBe("skip");
    expect(result.current.error).toBeNull();
    expect(result.current.turns.at(-1).text).toBe("Refused by policy.");

    await act(async () => { answered = await result.current.ask("Tell me something unrelated"); });
    expect(answered).toBe(true);
    expect(result.current.turns.at(-1).text).toBe("Try one of the listed prompts.");
    expect(result.current.turns.at(-1).status).toBe("nomatch");
    expect(result.current.turns.at(-1).call).toBeUndefined();
    expect(result.current.run.runIds).toEqual(["refusal"]);
    expect(fetcher.mock.calls.filter(([path, options]) => path === "/api/chat" && options?.method === "POST")).toHaveLength(2);
  });

  it("sends once while a request is in flight, and lets a stored evidence failure not block a new action", async () => {
    let finish;
    const pending = new Promise((resolve) => { finish = resolve; });
    const fetcher = vi.fn()
      .mockResolvedValueOnce(reply(empty))
      .mockReturnValueOnce(pending);
    const { result } = mount(fetcher);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    act(() => { result.current.setDraft("Get the flight-status secret"); });
    let first;
    await act(async () => { first = result.current.ask(); });
    expect(await result.current.ask("Get the flight-status secret")).toBe(false);
    expect(fetcher.mock.calls.filter(([path]) => path === "/api/chat")).toHaveLength(1);
    await act(async () => { finish(reply({ ok: false, message: "The mock action failed." }, 500)); await first; });
    expect(result.current.error).toContain("mock action failed");
    expect(result.current.draft).toBe("Get the flight-status secret");
    expect(result.current.turns.at(-1).status).toBe("error");

    fetcher.mockResolvedValueOnce(reply({ ok: true, reply: "Released.", run: { console: run("after-error") } }));
    await act(async () => { await result.current.ask(); });
    expect(result.current.run.runIds).toEqual(["after-error"]);
    expect(result.current.error).toBeNull();
  });

  it("selects one complete stored run without flattening history or issuing an action", async () => {
    const all = { ...empty, runIds: ["one", "two"], trace: [run("one").trace[0], run("two", "deny").trace[0]] };
    const fetcher = vi.fn()
      .mockResolvedValueOnce(reply(all))
      .mockResolvedValueOnce(reply(run("two", "deny")))
      .mockResolvedValueOnce(reply(run("one")));
    const { result } = mount(fetcher);
    await waitFor(() => expect(result.current.run.runIds).toEqual(["two"]));
    await act(async () => { expect(await result.current.selectId("one")).toBe(true); });
    expect(result.current.run).toEqual(run("one"));
    expect(result.current.runs.map(({ id }) => id)).toEqual(["one", "two"]);
    expect(fetcher.mock.calls.map(([path]) => path)).toEqual([
      "/api/console-data", "/api/console-data?run_id=two", "/api/console-data?run_id=one",
    ]);
    expect(fetcher.mock.calls.every(([, options]) => options?.method !== "POST")).toBe(true);
  });

  it("accepts a direct action's returned run once and restores a draft without rerunning anything", async () => {
    const fetcher = vi.fn().mockResolvedValue(reply(empty));
    const first = mount(fetcher);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    act(() => {
      first.result.current.setDraft("Get the flight-status secret");
      direct(first.result, run("direct"));
    });
    expect(first.result.current.run.runIds).toEqual(["direct"]);
    expect(first.result.current.live.shown.every((entry) => entry.id.startsWith("direct"))).toBe(true);
    expect(fetcher.mock.calls.filter(([path]) => path === "/api/chat")).toHaveLength(0);
    first.unmount();

    const restored = mount(fetcher);
    expect(restored.result.current.draft).toBe("Get the flight-status secret");
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    expect(fetcher.mock.calls.filter(([path]) => path === "/api/chat")).toHaveLength(0);
  });

  it("recovers from a chat transport error when a whole stored run is selected", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(reply({ ...empty, runIds: ["stored"], trace: run("stored").trace }))
      .mockResolvedValueOnce(reply(run("stored")))
      .mockResolvedValueOnce(reply({ message: "chat unavailable" }, 503))
      .mockResolvedValueOnce(reply(run("stored")));
    const { result } = mount(fetcher);
    await waitFor(() => expect(result.current.run.runIds).toEqual(["stored"]));
    await act(async () => { expect(await result.current.ask("Get the flight-status secret")).toBe(false); });
    expect(result.current.actionError).toContain("chat unavailable");
    await act(async () => { expect(await result.current.selectId("stored")).toBe(true); });
    expect(result.current.error).toBeNull();
    expect(result.current.evidenceError).toBeNull();
    expect(result.current.decision.outcome).toBe("PERMIT");
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(fetcher).toHaveBeenLastCalledWith("/api/console-data?run_id=stored");
  });

  it("retries an initial list failure, then retries the selected target rather than the displayed run", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(reply({ message: "list unavailable" }, 503))
      .mockResolvedValueOnce(reply({ ...empty, runIds: ["old", "wanted"], trace: [run("old").trace[0], run("wanted").trace[0]] }))
      .mockResolvedValueOnce(reply(run("wanted")))
      .mockResolvedValueOnce(reply(run("old")))
      .mockResolvedValueOnce(reply({ message: "wanted unavailable" }, 503))
      .mockResolvedValueOnce(reply(run("wanted")));
    const { result } = mount(fetcher);
    await waitFor(() => expect(result.current.evidenceError).toContain("list unavailable"));
    expect(result.current.retry).toBeTypeOf("function");
    await act(async () => { await result.current.retry(); });
    await waitFor(() => expect(result.current.run.runIds).toEqual(["wanted"]));
    await act(async () => { expect(await result.current.selectId("old")).toBe(true); });
    await act(async () => { expect(await result.current.selectId("wanted")).toBe(false); });
    expect(result.current.run.runIds).toEqual(["old"]);
    expect(result.current.decision).toBeNull();
    await act(async () => { expect(await result.current.retry()).toBe(true); });
    expect(result.current.run.runIds).toEqual(["wanted"]);
    expect(result.current.error).toBeNull();
    expect(fetcher.mock.calls.map(([path]) => path)).toEqual([
      "/api/console-data", "/api/console-data", "/api/console-data?run_id=wanted",
      "/api/console-data?run_id=old", "/api/console-data?run_id=wanted", "/api/console-data?run_id=wanted",
    ]);
  });

  it("does not clear or acknowledge Reset while another action is in flight", async () => {
    let finish;
    const pending = new Promise((resolve) => { finish = resolve; });
    const fetcher = vi.fn()
      .mockResolvedValueOnce(reply(empty))
      .mockReturnValueOnce(pending);
    const { result } = mount(fetcher);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    act(() => { result.current.setDraft("an unfinished draft"); });
    let sent;
    await act(async () => { sent = result.current.ask(); });
    await act(async () => { expect(await result.current.reset()).toBe(false); });
    expect(fetcher.mock.calls.filter(([path]) => path === "/api/reset")).toHaveLength(0);
    expect(result.current.turns.at(-1).you).toBe("an unfinished draft");
    expect(result.current.turns.at(-1).working).toBe(true);
    expect(result.current.error).toContain("nothing was cleared");
    await act(async () => { finish(reply({ ok: true, reply: "done", run: { console: run("finished") } })); await sent; });
    expect(result.current.run.runIds).toEqual(["finished"]);
  });

  it("resets once, clears every client surface, and retains evidence when reset fails", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(reply({ ...empty, runIds: ["old"], trace: run("old").trace }))
      .mockResolvedValueOnce(reply(run("old")))
      .mockResolvedValueOnce(reply({ reset: "ok" }));
    const { result } = mount(fetcher);
    await waitFor(() => expect(result.current.run.runIds).toEqual(["old"]));
    act(() => { result.current.setDraft("unfinished"); });
    await act(async () => { expect(await result.current.reset()).toBe(true); });
    expect(result.current.run.runIds).toEqual([]);
    expect(result.current.runs).toEqual([]);
    expect(result.current.turns).toEqual([]);
    expect(result.current.draft).toBe("");
    expect(fetcher.mock.calls.filter(([path]) => path === "/api/reset")).toHaveLength(1);

    act(() => { direct(result, run("keep")); });
    fetcher.mockResolvedValueOnce(reply({ message: "Reset unavailable" }, 500));
    await act(async () => { expect(await result.current.reset()).toBe(false); });
    expect(result.current.run.runIds).toEqual(["keep"]);
    expect(result.current.error).toContain("The displayed run was not cleared");
  });

  it("releases chat after a mode switch, settles its turn, and retains history without stale presentation", async () => {
    const pending = deferred();
    const fetcher = vi.fn().mockResolvedValueOnce(reply(empty)).mockReturnValueOnce(pending.promise);
    const { result, rerender } = propMount({ fetcher, mode: "mock" });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    let sent;
    act(() => { sent = result.current.ask("Get the flight-status secret"); });
    rerender({ currentMode: "real" });
    await act(async () => { pending.resolve(reply({ reply: "Released.", run: { console: run("old-chat", "ok", 42) } })); expect(await sent).toBe(true); });
    expect(result.current.run.runIds).toEqual([]);
    expect(result.current.turns.at(-1).working).toBe(false);
    expect(result.current.runs).toEqual([{ id: "old-chat", ordinal: 42, label: "Run 42 · In-scope Google secret" }]);
    expect(result.current.busy).toBe(false);
    fetcher.mockResolvedValueOnce(reply(run("old-chat", "ok", 42)));
    await act(async () => { expect(await result.current.selectId("old-chat")).toBe(true); });
    fetcher.mockResolvedValueOnce(reply({ reply: "Help.", run: null }));
    await act(async () => { expect(await result.current.ask("Help")).toBe(true); });
    expect(fetcher.mock.calls.filter(([path]) => path === "/api/chat")).toHaveLength(2);
  });

  it("settles chat failure across a mode switch without overwriting a later draft", async () => {
    const pending = deferred();
    const fetcher = vi.fn().mockResolvedValueOnce(reply(empty)).mockReturnValueOnce(pending.promise);
    const { result, rerender } = propMount({ fetcher, mode: "mock" });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    let sent;
    act(() => { sent = result.current.ask("Original request"); });
    rerender({ currentMode: "real" });
    act(() => { result.current.setDraft("A new draft"); });
    await act(async () => { pending.resolve(reply({ message: "unavailable" }, 503)); expect(await sent).toBe(false); });
    expect(result.current.turns.at(-1).status).toBe("error");
    expect(result.current.turns.at(-1).working).toBe(false);
    expect(result.current.draft).toBe("A new draft");
    expect(result.current.busy).toBe(false);
    await act(async () => { expect(await result.current.reset()).toBe(false); });
    expect(result.current.busy).toBe(false);
  });

  it("keeps successful Reset authoritative across a mode switch and rejects old history", async () => {
    const initial = deferred();
    const resetting = deferred();
    const fetcher = vi.fn().mockReturnValueOnce(initial.promise).mockReturnValueOnce(resetting.promise);
    const { result, rerender } = propMount({ fetcher, mode: "mock" });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    act(() => { result.current.setDraft("unfinished"); });
    let cleared;
    act(() => { cleared = result.current.reset(); });
    rerender({ currentMode: "real" });
    await act(async () => { resetting.resolve(reply({ reset: "ok" })); expect(await cleared).toBe(true); });
    expect(result.current.run.runIds).toEqual([]);
    expect(result.current.runs).toEqual([]);
    expect(result.current.turns).toEqual([]);
    expect(result.current.draft).toBe("");
    expect(result.current.busy).toBe(false);
    await act(async () => { initial.resolve(reply({ ...empty, runIds: ["before-reset"], runOrdinals: [1], trace: run("before-reset").trace })); });
    expect(result.current.runs).toEqual([]);
    fetcher.mockResolvedValueOnce(reply({ reset: "ok" }));
    await act(async () => { expect(await result.current.reset()).toBe(true); });
    expect(fetcher.mock.calls.filter(([path]) => path === "/api/reset")).toHaveLength(2);
  });

  it("keeps an in-flight initial restore when the one Reset fails", async () => {
    const initial = deferred();
    const retrying = deferred();
    const resetting = deferred();
    let listCalls = 0;
    const fetcher = vi.fn().mockImplementation((path) => {
      if (path === "/api/console-data") {
        listCalls += 1;
        return listCalls === 1 ? initial.promise : retrying.promise;
      }
      if (path === "/api/console-data?run_id=persisted") return Promise.resolve(reply(run("persisted", "ok", 7)));
      if (path === "/api/reset") return resetting.promise;
      if (path === "/api/console-data?run_id=persisted") return Promise.resolve(reply(run("persisted", "ok", 7)));
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    });
    const { result } = mount(fetcher);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    let cleared;
    act(() => { cleared = result.current.reset(); });
    await act(async () => { resetting.resolve(reply({ message: "reset unavailable" }, 503)); });
    expect(result.current.actionError).toContain("The displayed run was not cleared");
    await act(async () => {
      initial.resolve(reply({ ...empty, runIds: ["old-abandoned"], runOrdinals: [6], trace: run("old-abandoned").trace }));
      retrying.resolve(reply({ ...empty, runIds: ["persisted"], runOrdinals: [7], trace: run("persisted").trace }));
      expect(await cleared).toBe(false);
    });
    await waitFor(() => expect(result.current.run.runIds).toEqual(["persisted"]));
    expect(result.current.runs).toEqual([{ id: "persisted", ordinal: 7, label: "Run 7 · In-scope Google secret" }]);
    expect(result.current.actionError).toContain("Reset failed: reset unavailable");
    expect(result.current.error).toContain("The displayed run was not cleared");
    expect(result.current.busy).toBe(false);
    expect(fetcher.mock.calls.filter(([path]) => path === "/api/reset")).toHaveLength(1);
  });

  it("reports failed Reset across a mode switch and unlocks a retry", async () => {
    const resetting = deferred();
    const fetcher = vi.fn().mockResolvedValueOnce(reply(empty)).mockReturnValueOnce(resetting.promise);
    const { result, rerender } = propMount({ fetcher, mode: "mock" });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    let cleared;
    act(() => { cleared = result.current.reset(); });
    rerender({ currentMode: "real" });
    await act(async () => { resetting.resolve(reply({ message: "reset unavailable" }, 503)); expect(await cleared).toBe(false); });
    expect(result.current.actionError).toContain("reset unavailable");
    expect(result.current.busy).toBe(false);
    fetcher.mockResolvedValueOnce(reply({ reset: "ok" }));
    await act(async () => { expect(await result.current.reset()).toBe(true); });
    expect(result.current.runs).toEqual([]);
  });

  it("suppresses stale direct presentation but keeps its server-labelled run", async () => {
    const fetcher = vi.fn().mockResolvedValue(reply(empty));
    const { result, rerender } = propMount({ fetcher, mode: "mock" });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    let operation;
    act(() => { operation = result.current.setExternalBusy(true); });
    rerender({ currentMode: "real" });
    act(() => { result.current.direct({ run: run("old-direct", "ok", 9), ...operation }); });
    expect(result.current.run.runIds).toEqual([]);
    expect(result.current.runs.at(-1).label).toBe("Run 9 · In-scope Google secret · direct");
    act(() => { result.current.setExternalBusy(false); });
    expect(result.current.busy).toBe(false);
  });

  it("merges a delayed initial list without replacing selection or duplicating server ordinals", async () => {
    const initial = deferred();
    const action = deferred();
    const fetcher = vi.fn().mockReturnValueOnce(initial.promise).mockReturnValueOnce(action.promise);
    const { result } = mount(fetcher);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    let sent;
    act(() => { sent = result.current.ask("Get the flight-status secret"); });
    await act(async () => { action.resolve(reply({ reply: "Released.", run: { console: run("fresh", "ok", 3) } })); await sent; });
    await act(async () => { initial.resolve(reply({ ...empty, runIds: ["older"], runOrdinals: [2], trace: run("older").trace })); });
    expect(result.current.run.runIds).toEqual(["fresh"]);
    expect(result.current.runs).toEqual([
      { id: "older", ordinal: 2, label: "Run 2 · In-scope Google secret" },
      { id: "fresh", ordinal: 3, label: "Run 3 · In-scope Google secret" },
    ]);
    expect(result.current.busy).toBe(false);
  });

  it("merges a delayed initial list behind a direct action without selecting the old run", async () => {
    const initial = deferred();
    const fetcher = vi.fn().mockReturnValueOnce(initial.promise);
    const { result } = mount(fetcher);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    act(() => { direct(result, run("fresh-direct", "ok", 8)); });
    await act(async () => { initial.resolve(reply({ ...empty, runIds: ["old-direct"], runOrdinals: [7], trace: run("old-direct").trace })); });
    expect(result.current.run.runIds).toEqual(["fresh-direct"]);
    expect(result.current.runs).toEqual([
      { id: "old-direct", ordinal: 7, label: "Run 7 · In-scope Google secret" },
      { id: "fresh-direct", ordinal: 8, label: "Run 8 · In-scope Google secret · direct" },
    ]);
  });

  it("offers only the server's latest 20 mixed actions, each selectable by one GET", async () => {
    const fetcher = vi.fn().mockImplementation(async (path) => {
      const id = new URL(path, "http://local.invalid").searchParams.get("run_id");
      return reply(id ? run(id, "ok", Number(id.split("-").at(-1))) : empty);
    });
    const { result } = mount(fetcher);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    for (let n = 1; n <= 21; n += 1) {
      const id = `retained-${n}`;
      if (n % 2) {
        fetcher.mockResolvedValueOnce(reply({ reply: "Released.", run: { console: run(id, "ok", n) } }));
        await act(async () => { await result.current.ask("Get the flight-status secret"); });
      } else act(() => { direct(result, run(id, "ok", n)); });
    }
    expect(result.current.runs).toHaveLength(20);
    expect(result.current.runs[0].label).toContain("Run 2");
    expect(result.current.runs.at(-1).label).toContain("Run 21");
    const offered = result.current.runs.map(({ id }) => id);
    for (const id of offered) await act(async () => { expect(await result.current.selectId(id)).toBe(true); });
    expect(result.current.run.runIds).toEqual([offered.at(-1)]);
    expect(fetcher.mock.calls.filter(([path]) => path.startsWith("/api/console-data?run_id="))).toHaveLength(20);
  });
});
