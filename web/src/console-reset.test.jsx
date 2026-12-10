import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App.jsx";

const respond = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const empty = { runIds: [], hops: [], trace: [], tokens: [] };
const checkedRun = (id = "chat-run") => ({ runIds: [id], runOrdinals: [1], hops: [{ id: `${id}-hop`, sid: `${id}-span`, n: 1, source: "mock", stages: [{ basis: "checked", outcome: "pass" }] }], trace: [{ source: "mock", runId: id }], tokens: [] });
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.sessionStorage.clear(); });

describe("the external shell and shared Start over bridge", () => {
  const install = (fetcher) => {
    globalThis.fetch = vi.fn(async (url, options = {}) => {
      if (fetcher && !["/api/info", "/api/scenarios", "/api/why-better", "/api/catalog"].includes(url)) {
        const custom = await fetcher(url, options);
        if (custom) return custom;
      }
      if (url === "/api/shelf") return respond({ shelfUrl: null });
      if (url === "/api/info") return respond({ mode: "mock", source: "mock", simulated: true, realAvailable: false, realHint: null, version: "0.1.0" });
      if (url === "/api/scenarios") return respond({ intro: "i", facts: [], scenarios: [], talkTrack: [] });
      if (url === "/api/why-better") return respond({ points: [], staticKeyRisk: "" });
      if (url === "/api/console-data") return respond(empty);
      if (url === "/api/reset") return respond({ reset: "ok" });
      if (url.startsWith("/api/console-data")) return respond(empty);
      if (url === "/api/catalog") return respond({ gatewayUrl: "mock", agent: { id: "agent", label: "Agent", accessKey: "mock-key", keyLabel: "Mock" }, tools: [], knownSecrets: [] });
      if (url === "/api/hub-state") return respond({ source: "mock", snapshot: {} });
      if (url === "/api/gateway/get-google-secret") return respond({ status: "ok", body: { result: { content: [] } }, trace: { decisions: [], request: { method: "POST", url: "/tools/call", headers: {}, body: {} }, response: { status: 200, headers: {}, body: {} } }, run: { runIds: ["direct"], runOrdinals: [1], hops: [], trace: [{ source: "mock", runId: "direct" }], tokens: [] } });
      throw new Error(`Unexpected request: ${options.method || "GET"} ${url}`);
      if (fetcher) return fetcher(url, options);
      return respond(empty);
    });
  };
  it("Reset uses the mounted agent once, returns to Console and leaves a usable empty composer", async () => {
    const user = userEvent.setup();
    install();
    render(<App />);
    const input = await screen.findByTestId("composer-input");
    await user.type(input, "An unfinished request");
    await user.click(screen.getByTestId("reset"));
    expect(await screen.findByTestId("composer-input")).toHaveValue("");
    expect(screen.getByTestId("composer-send")).toBeInTheDocument();
    expect(screen.getByTestId("console-view")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => {});
    await waitFor(() => expect(globalThis.fetch.mock.calls.filter(([url]) => url === "/api/reset")).toHaveLength(1));
    await waitFor(() => expect(screen.getByTestId("start-over-announce")).toHaveTextContent("Started over"));
  });

  it("keeps the empty graph undecided and returns the Gateway shortcut to Details", async () => {
    const user = userEvent.setup();
    install();
    const { rerender } = render(<App />);
    await screen.findByTestId("composer-input");
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    await user.click(screen.getByTestId("nav-gateway"));
    await user.click(screen.getByTestId("open-direct"));
    expect(await screen.findByTestId("gateway-cards")).toBeVisible();
    expect(screen.getByTestId("agent-run")).toHaveAttribute("data-flow", "details");
    rerender(<App />);
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
  });

  it("reports a failed Reset in Console and preserves its draft and run without announcing success", async () => {
    const user = userEvent.setup();
    install(async (url) => {
      if (url === "/api/reset") return respond({ message: "Reset unavailable" }, 503);
      if (url === "/api/chat") return respond({ reply: "Released.", run: { console: checkedRun() } });
      return undefined;
    });
    render(<App />);
    const input = await screen.findByTestId("composer-input");
    await user.type(input, "Get the flight-status secret");
    await user.click(screen.getByTestId("composer-send"));
    expect(await screen.findByText("Released.")).toBeInTheDocument();
    await user.type(input, "Keep this failed-request draft");
    await user.click(screen.getByTestId("reset"));
    expect(await screen.findByTestId("console-action-error")).toHaveTextContent("Reset failed");
    expect(screen.getByTestId("console-action-error")).toHaveTextContent("The displayed run was not cleared");
    expect(screen.getByTestId("start-over-announce")).toBeEmptyDOMElement();
    expect(screen.getByTestId("composer-input")).toHaveValue("Keep this failed-request draft");
    expect(screen.getByTestId("stored-run-select")).toHaveValue("chat-run");
    expect(screen.getByText("Released.")).toBeInTheDocument();
    expect(globalThis.fetch.mock.calls.filter(([url]) => url === "/api/reset")).toHaveLength(1);
  });

  it("does not announce Reset or clear direct evidence when the one server reset fails", async () => {
    const user = userEvent.setup();
    install(async (url, options) => {
      if (url === "/api/reset") return respond({ message: "Reset unavailable" }, 503);
      if (url === "/api/chat") return respond({ reply: "Released.", run: { console: checkedRun() } });
      return undefined;
    });
    render(<App />);
    const input = await screen.findByTestId("composer-input");
    await user.type(input, "Keep this failed-request draft");
    expect(screen.queryByTestId("console-action-error")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show details" }));
    await screen.findByTestId("call-in-scope");
    await user.click(screen.getByTestId("call-in-scope"));
    for (const selector of await screen.findAllByTestId("stored-run-select")) expect(selector).toHaveValue("direct");
    await user.click(screen.getByTestId("reset"));
    const notices = await screen.findAllByTestId("console-action-error", { hidden: true });
    expect(notices).toHaveLength(2);
    expect(notices.filter((notice) => !notice.hidden)).toHaveLength(1);
    expect(notices.find((notice) => !notice.hidden)).toHaveTextContent("Reset failed");
    expect(notices.find((notice) => !notice.hidden)).toHaveTextContent("The displayed run was not cleared");
    expect(screen.getByTestId("start-over-announce")).toBeEmptyDOMElement();
    expect(screen.getByTestId("composer-input")).toHaveValue("Keep this failed-request draft");
    expect(screen.getByTestId("gateway-cards")).toHaveTextContent("Gateway check: tools/call get_google_secret");
    expect(globalThis.fetch.mock.calls.filter(([url]) => url === "/api/reset")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Console view" }));
    const consoleNotices = screen.getAllByTestId("console-action-error", { hidden: true });
    expect(consoleNotices.filter((notice) => !notice.hidden)).toHaveLength(1);
    expect(consoleNotices.find((notice) => !notice.hidden)).toBeVisible();
  });
});
