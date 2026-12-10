import { useCallback, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import useConsoleRuns from "./useConsoleRuns.js";
import ConsolePage from "./ConsolePage.jsx";
import { GRAPH, PHONE_GRAPH, PROMPTS } from "./consoleAdapter.js";

const hop = (id, verdict = "ok") => ({
  id, sid: `${id}-1`, n: 1, kind: "policy-check", from: "agent", to: "gateway",
  title: "Policy checks the requested secret", verdict, source: "mock",
  stages: [{ name: "Policy", outcome: verdict === "deny" ? "fail" : "pass", evidence: "Mock policy record", basis: "checked" }],
  request: {}, response: { status: verdict === "deny" ? 403 : 200, body: {} },
});
const run = (id, verdict = "ok", ordinal = 1) => ({ runIds: [id], runOrdinals: [ordinal], hops: [hop(id, verdict)], trace: [{ source: "mock", runId: id }], tokens: [] });
const response = (body) => ({ ok: true, json: async () => body });
const empty = { runIds: [], hops: [], trace: [], tokens: [] };

function Harness({ fetcher }) {
  const chat = useConsoleRuns({ fetcher, mode: "mock" });
  const [extra, setExtra] = useState(null);
  const onViewChange = useCallback((_view, controls) => setExtra(controls), []);
  return <><nav aria-label="External lab controls">{extra?.node}</nav>
    <ConsolePage chat={chat} prompts={PROMPTS} onViewChange={onViewChange} details={<p>Lab-owned controls inside shared Details</p>} /></>;
}
afterEach(() => { cleanup(); window.sessionStorage.clear(); window.localStorage.clear(); });

describe("published Console composition", () => {
  it("uses concise copy and coordinates for the shared two-row phone graph without changing desktop data", () => {
    expect(PHONE_GRAPH.nodes.map(({ id, label, x = 0, y }) => ({ id, label, x, y }))).toEqual([
      { id: "agent", label: "Flight agent", x: 0, y: 0 },
      { id: "gateway", label: "Privilege Hubs", x: 135, y: 0 },
      { id: "custodian", label: "Custodian", x: 0, y: 130 },
      { id: "googlesecretmanager", label: "Secret Manager", x: 135, y: 130 },
    ]);
    expect(PHONE_GRAPH.edges).toEqual(GRAPH.edges);
    expect(GRAPH.nodes.every(({ x, y }) => x == null && y == null)).toBe(true);
    expect(PHONE_GRAPH.nodes.every(({ sub }) => sub.length < 40)).toBe(true);
  });

  it("opens Console first and moves the same controlled agent to all five evidence views without rerunning", async () => {
    const user = userEvent.setup();
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response(empty))
      .mockResolvedValueOnce(response({ ok: true, reply: "Released.", run: { console: run("composed") } }));
    render(<Harness fetcher={fetcher} />);
    expect(await screen.findByTestId("console-view")).toHaveTextContent(PROMPTS[0].text);
    expect(screen.getByTestId("composer-send")).toBeEnabled();

    await user.type(screen.getByTestId("composer-input"), "Get the flight-status secret");
    await user.click(screen.getByTestId("composer-send"));
    expect(await screen.findByText("Released.")).toBeInTheDocument();
    expect(fetcher.mock.calls.filter(([path]) => path === "/api/chat")).toHaveLength(1);
    expect(screen.getByTestId("stored-run-select")).toHaveValue("composed");

    for (const [destination, back] of [["details", "console"], ["console", "details"]]) {
      await user.click(screen.getByRole("button", { name: destination === "details" ? "Show details" : "Console view" }));
      expect(screen.getByTestId("composer-input")).toBeInTheDocument();
      expect(screen.getAllByText("Released.")).not.toHaveLength(0);
      if (destination === "details") {
        expect(screen.getByText("Lab-owned controls inside shared Details")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Sequence" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Movie reel" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Topology" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Flow" })).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Tokens", exact: true }));
        expect(screen.getByTestId("tokens-empty")).toHaveTextContent("No token has been carried yet");
      }
      expect(back).toBeTruthy();
    }
    expect(fetcher.mock.calls.filter(([path]) => path === "/api/chat")).toHaveLength(1);
  });

  it("selects an older whole run across destinations without mixing its hops with the latest reply", async () => {
    const user = userEvent.setup();
    const all = { ...empty, runIds: ["one", "two"], trace: [run("one").trace[0], run("two").trace[0]] };
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response(all))
      .mockResolvedValueOnce(response(run("two")))
      .mockResolvedValueOnce(response(run("one")));
    render(<Harness fetcher={fetcher} />);
    await screen.findByTestId("stored-run-select");
    await user.selectOptions(screen.getByTestId("stored-run-select"), "one");
    expect(fetcher).toHaveBeenLastCalledWith("/api/console-data?run_id=one");
    expect(fetcher.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.getAllByTestId("stored-run-select").some((element) => element.value === "one")).toBe(true);
  });
});
