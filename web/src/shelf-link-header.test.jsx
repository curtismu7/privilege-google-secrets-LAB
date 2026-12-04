import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import App from "./App";

// The header's Shelf link back to the Demo Shelf (owner, 2026-12-03): <ShelfLink/> in the TopMenu asks this lab's GET /api/shelf, which answers from SHELF_URL.
function stubFetch(shelfPayload) {
  globalThis.fetch = vi.fn(async (url) => {
    const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (url === "/api/shelf") return json(shelfPayload);
    if (url === "/api/info") return json({ mode: "mock", source: "mock", simulated: true, realAvailable: false, realHint: null, title: "Privilege Google Secrets Lab", version: "0.1.0" });
    if (url === "/api/scenarios") return json({ title: "Privilege Google Secrets Lab", intro: "i", banner: "b", realBanner: "r", products: [], facts: [], scenarios: [], talkTrack: [] });
    if (url === "/api/why-better") return json({ points: [], staticKeyRisk: "" });
    return json({}, 404);
  });
}
beforeEach(() => { window.location.hash = ""; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("Shelf link in the header", () => {
  it("shows exactly one Shelf link, to the URL /api/shelf answers, opening in a new tab", async () => {
    stubFetch({ shelfUrl: "https://shelf.example:8443/demo-shelf" });
    render(<App />);
    const bar = within(await screen.findByTestId("top-menu"));
    const link = await bar.findByRole("link", { name: "Shelf" });
    expect(link).toHaveAttribute("href", "https://shelf.example:8443/demo-shelf");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getAllByRole("link", { name: "Shelf" })).toHaveLength(1);
  });

  it("shows no Shelf link when /api/shelf has no URL (never a broken link)", async () => {
    stubFetch({ shelfUrl: null });
    render(<App />);
    const bar = within(await screen.findByTestId("top-menu"));
    await bar.findByTestId("mode-select");
    await vi.waitFor(() => expect(globalThis.fetch.mock.calls.some(([u]) => u === "/api/shelf")).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("link", { name: "Shelf" })).toBeNull();
  });
});
