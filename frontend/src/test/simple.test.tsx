import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { UserLayout } from "../components/layout/Layouts";
import AwsShowcase from "../components/public/AwsShowcase";
import { friendlyName, LevelCounts, RoadInfo, WeatherBox } from "../components/user/simple";
import { api } from "../services/api";
import { useAuth, usePlayback } from "../store";
import type { PlatformStatus } from "../types/api";
import { result, sim, user } from "./fixtures";

beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } } as unknown as typeof IntersectionObserver;
});
afterEach(() => vi.restoreAllMocks());

describe("simple user components", () => {
  it("weather box shows only values the provider returned (missing values are not shown as zero)", () => {
    render(<WeatherBox values={{ temperature_c: 7.1, humidity_pct: 99, weather_code: 45 }} kind="historical" time="2025-12-28T05:00" />);
    expect(screen.getByText("Historical")).toBeInTheDocument();
    expect(screen.getByText("Fog")).toBeInTheDocument();                  // WMO code 45
    expect(screen.getByText("Temperature")).toBeInTheDocument();
    expect(screen.queryByText("Wind")).not.toBeInTheDocument();
    expect(screen.queryByText("Snowfall")).not.toBeInTheDocument();
  });
  it("counts roads per level", () => {
    render(<LevelCounts counts={{ low: 3, moderate: 2, high: 1, critical: 0 }} total={6} />);
    expect(screen.getByText("Lower risk").parentElement).toHaveTextContent("3 roads");
    expect(screen.getByText("High risk").parentElement).toHaveTextContent("1 road");
  });
  it("friendly names hide technical prefixes", () => {
    expect(friendlyName({ ...sim("sim_1"), scenario_name: "Real-world · Shimla", config: { ...sim("sim_1").config, mode: "real" } })).toBe("Shimla");
    expect(friendlyName({ ...sim("sim_1"), scenario_name: "Dense Winter Fog" })).toBe("Practice: Dense Winter Fog");
  });
  it("road information panel gives plain estimates and guidance, without IDs", () => {
    const r = result();
    act(() => { usePlayback.getState().setSteps(r.times_h.length); usePlayback.getState().select("S01", false); });
    const { container } = render(<RoadInfo result={r} summary={null} />);
    expect(screen.getByText("Estimated visibility")).toBeInTheDocument();
    expect(container).not.toHaveTextContent("S01");                       // no segment IDs for users
    expect(container).toHaveTextContent(/model estimates/);
  });
});

describe("user navigation", () => {
  it("has exactly the five simple sections and no advanced tools", async () => {
    useAuth.setState({ user, checked: true, mode: "LOCAL" });
    render(<MemoryRouter initialEntries={["/user/dashboard"]}><UserLayout /></MemoryRouter>);
    const nav = screen.getByRole("navigation", { name: "User portal" });
    const labels = within(nav).getAllByRole("link").map((l) => l.textContent);
    expect(labels).toEqual(["Overview", "Find Safest Route", "My Journeys", "Saved Places", "Profile"]);
    expect(screen.queryByText(/Advanced tools/i)).not.toBeInTheDocument();
  });
});

describe("AWS showcase", () => {
  it("labels local mode honestly and opens node details on click", async () => {
    const st: PlatformStatus = { mode: "LOCAL", checked_at: "2026-12-20T00:00:00Z", services: [
      { id: "api_gateway", name: "Amazon API Gateway", kind: "runtime", status: "CONFIGURED", verified: false, detail: "This server is reached directly." },
      { id: "lambda", name: "AWS Lambda", kind: "runtime", status: "CONFIGURED", verified: false, detail: "Simulation jobs run in a local background thread pool." },
      { id: "sam", name: "AWS SAM", kind: "tooling", status: "CONFIGURED", verified: false, detail: "template" }] };
    vi.spyOn(api, "platform").mockResolvedValue(st);
    render(<MemoryRouter><AwsShowcase /></MemoryRouter>);
    expect(await screen.findByText("Local mode")).toBeInTheDocument();
    expect(screen.queryByText("IMPLEMENTED")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Amazon S3: show details" }));
    expect(await screen.findByText(/S3 stores larger simulation outputs/, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Explore our AWS architecture/ })).toHaveAttribute("href", "/aws");
  });
});
