import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import App, { MODE_LINES } from "./App";

// The Real-or-mock modal (shared/mode-modal) replaced the simulation banner: it opens on MOCK or REAL with this lab's own line.
function stubFetch(mode) {
  globalThis.fetch = vi.fn(async (url) => {
    const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (url === "/api/info") return json({ mode, source: mode, simulated: true, realAvailable: true, realHint: null, title: "Privilege Google Secrets Lab", version: "0.1.0" });
    if (url === "/api/scenarios") return json({ title: "Privilege Google Secrets Lab", intro: "the intro", banner: "SIMULATION: server banner text", realBanner: "REAL MODE: server banner text", products: [], facts: [], scenarios: [], talkTrack: [] });
    if (url === "/api/why-better") return json({ points: [], staticKeyRisk: "" });
    if (url === "/api/hub-state") return json({ state: null });
    return json({}, 404);
  });
}
beforeEach(() => { window.location.hash = ""; sessionStorage.clear(); });
afterEach(() => { cleanup(); sessionStorage.clear(); });

describe("Real-or-mock modal", () => {
  it("opens on MOCK with the lab's mock line, and Got it closes it for the session", async () => {
    stubFetch("mock");
    const { unmount } = render(<App />);
    const modal = await screen.findByTestId("mode-modal");
    expect(modal).toHaveAttribute("data-mode", "mock");
    expect(modal).toHaveTextContent("MOCK");
    expect(modal).toHaveTextContent(MODE_LINES.mock);
    expect(modal).toHaveTextContent(/no tenant and no outbound network/);
    expect(modal).toHaveTextContent(/MOCK-issued/);
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    expect(screen.queryByTestId("mode-modal")).toBeNull();
    unmount();
    render(<App />);
    await screen.findByTestId("mode-badge");
    expect(screen.queryByTestId("mode-modal")).toBeNull();
  });

  it("opens on REAL when the lab is in Real, and says the broker cards stay a simulation", async () => {
    stubFetch("real");
    render(<App />);
    const modal = await screen.findByTestId("mode-modal");
    expect(modal).toHaveAttribute("data-mode", "real");
    expect(modal).toHaveTextContent("REAL");
    expect(modal).toHaveTextContent(MODE_LINES.real);
    expect(modal).toHaveTextContent(/saved in this lab \(dated on the page\) and not read live/);
    expect(modal).toHaveTextContent(/stay a simulation/);
    expect(modal).toHaveTextContent(/no live Hubs gateway, custodian or Google Secret Manager is contacted/);
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    expect(screen.getByTestId("mode-hint")).toHaveTextContent(/only the hub state is a saved console export, everything else simulated/); // the line under the header agrees with the modal
  });

  it("shows no modal while /api/info is unanswered or failed (it never claims a mode it does not know)", async () => {
    stubFetch("mock");
    const ok = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url) => (url === "/api/info" ? { ok: false, status: 500, json: async () => ({}) } : ok(url)));
    render(<App />);
    await screen.findByTestId("mode-badge").catch(() => null);
    expect(screen.queryByTestId("mode-modal")).toBeNull();
  });

  it("the simulation banner is gone, and the intro paragraph is still on the page", async () => {
    stubFetch("mock");
    render(<App />);
    await screen.findByTestId("mode-modal");
    expect(screen.queryByTestId("sim-banner")).toBeNull();
    expect(screen.queryByTestId("real-banner")).toBeNull();
    expect(screen.queryByTestId("banner")).toBeNull();
    expect(document.querySelector("main .banner")).toBeNull();
    expect(screen.getByTestId("intro")).toHaveTextContent("the intro");
  });
});
