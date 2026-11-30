import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";

// The Diagram tab asks the server for the airline pack (AirGuard Airlines is the default vertical), not retail.
afterEach(() => { cleanup(); window.location.hash = ""; });

describe("the Diagram tab's vertical", () => {
  it("requests /api/diagram?vertical=airlines", async () => {
    const asked = [];
    globalThis.fetch = vi.fn(async (url) => {
      asked.push(String(url));
      const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
      if (url === "/api/info") return json({ mode: "mock", source: "mock", simulated: true, realAvailable: false, realHint: null, title: "Privilege Google Secrets Lab", version: "0.1.0" });
      if (url === "/api/scenarios") return json({ title: "t", intro: "i", banner: "b", realBanner: "r", products: [], facts: [], scenarios: [], talkTrack: [] });
      if (url === "/api/why-better") return json({ points: [], staticKeyRisk: "" });
      if (String(url).startsWith("/api/diagram")) return json({ title: "Diagram", intro: "x", nodes: [], steps: [] });
      return json({}, 404);
    });
    render(<App />);
    await userEvent.click(await screen.findByRole("link", { name: "Diagram" }));
    await vi.waitFor(() => expect(asked.some((u) => u.startsWith("/api/diagram"))).toBe(true));
    const d = asked.filter((u) => u.startsWith("/api/diagram"));
    expect(d.every((u) => new URL(u, "http://x").searchParams.get("vertical") === "airlines")).toBe(true);
    expect(d.some((u) => u.includes("vertical=retail"))).toBe(false);
  });
});
