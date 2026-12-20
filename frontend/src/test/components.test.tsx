import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RequireRole } from "../components/layout/Layouts";
import Timeline from "../components/timeline/Timeline";
import { api } from "../services/api";
import { useAuth, usePlayback } from "../store";
import { admin, sim, user } from "./fixtures";

vi.mock("../components/scene3d/RoadScene", () => ({ default: () => <div data-testid="road-scene-mock" /> }));

beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
beforeEach(() => useAuth.setState({ user: null, checked: false, mode: "LOCAL" }));
afterEach(() => vi.restoreAllMocks());

function routes(initial: string, el: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <Routes>
        <Route path="/user/login" element={<div>user login page</div>} />
        <Route path="/admin/login" element={<div>admin login page</div>} />
        <Route path="/user/dashboard" element={<div>user dashboard</div>} />
        <Route path="/admin/dashboard" element={<div>admin dashboard</div>} />
        <Route path="*" element={el} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("role-based routing", () => {
  it("sends anonymous visitors to the matching login page", async () => {
    vi.spyOn(api, "me").mockRejectedValue(new Error("401"));
    routes("/admin/users", <RequireRole role="ADMIN"><div>secret</div></RequireRole>);
    expect(await screen.findByText("admin login page")).toBeInTheDocument();
  });
  it("redirects a USER away from admin routes to their own panel", async () => {
    vi.spyOn(api, "me").mockResolvedValue({ user, mode: "LOCAL", csrf_token: "t" });
    routes("/admin/users", <RequireRole role="ADMIN"><div>secret</div></RequireRole>);
    expect(await screen.findByText("user dashboard")).toBeInTheDocument();
    expect(screen.queryByText("secret")).not.toBeInTheDocument();
  });
  it("redirects an ADMIN away from the user panel", async () => {
    vi.spyOn(api, "me").mockResolvedValue({ user: admin, mode: "LOCAL", csrf_token: "t" });
    routes("/user/history", <RequireRole role="USER"><div>user stuff</div></RequireRole>);
    expect(await screen.findByText("admin dashboard")).toBeInTheDocument();
  });
  it("renders protected content for the right role", async () => {
    vi.spyOn(api, "me").mockResolvedValue({ user: admin, mode: "LOCAL", csrf_token: "t" });
    routes("/admin/users", <RequireRole role="ADMIN"><div>secret</div></RequireRole>);
    expect(await screen.findByText("secret")).toBeInTheDocument();
  });
});

describe("login", () => {
  it("logs a user in and follows the server-provided redirect", async () => {
    const { UserLogin } = await import("../pages/public/AuthPages");
    vi.spyOn(api, "userLogin").mockResolvedValue({ user, redirect: "/user/dashboard" });
    vi.spyOn(api, "me").mockResolvedValue({ user, mode: "LOCAL", csrf_token: "t" });
    routes("/x", <UserLogin />);
    await userEvent.type(screen.getByLabelText("Email"), "u@example.org");
    await userEvent.type(screen.getByLabelText("Password", { selector: "input" }), "Secret12345");
    await userEvent.click(screen.getByRole("button", { name: "Sign in with email" }));
    expect(await screen.findByText("user dashboard")).toBeInTheDocument();
    expect(api.userLogin).toHaveBeenCalledWith({ email: "u@example.org", password: "Secret12345" });
  });
  it("shows the server error when an admin uses the user portal", async () => {
    const { UserLogin } = await import("../pages/public/AuthPages");
    vi.spyOn(api, "userLogin").mockRejectedValue(new Error("administrator accounts must use the Admin login"));
    routes("/x", <UserLogin />);
    await userEvent.type(screen.getByLabelText("Email"), "a@example.org");
    await userEvent.type(screen.getByLabelText("Password", { selector: "input" }), "x");
    await userEvent.click(screen.getByRole("button", { name: "Sign in with email" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Admin login");
  });
});

describe("timeline controls", () => {
  it("drives the shared playback state", async () => {
    usePlayback.getState().setSteps(5);
    render(<Timeline times={[0, 0.5, 1, 1.5, 2]} />);
    await userEvent.click(screen.getByRole("button", { name: "Step forward" }));
    expect(usePlayback.getState().frame).toBe(1);
    await userEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(usePlayback.getState().playing).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(usePlayback.getState().playing).toBe(false);
    await userEvent.click(screen.getByRole("radio", { name: "4×" }));
    expect(usePlayback.getState().speed).toBe(4);
    await userEvent.click(screen.getByRole("button", { name: "Reset to start" }));
    expect(usePlayback.getState().frame).toBe(0);
  });
});

describe("admin panel pages", () => {
  it("user management lists users and deactivates with confirmation", async () => {
    const { AdminUsers } = await import("../pages/admin/AdminCore");
    vi.spyOn(api.admin, "users").mockResolvedValue({ items: [{ ...user, simulation_count: 3 }, { ...admin, simulation_count: 0 }], total: 2, page: 1, page_size: 20 });
    vi.spyOn(api.admin, "user").mockResolvedValue({ user, simulation_stats: { COMPLETED: 3 }, simulations: [], private_scenarios: 1 });
    const setStatus = vi.spyOn(api.admin, "setStatus").mockResolvedValue({ ...user, is_active: false });
    routes("/admin/users", <AdminUsers />);
    expect(await screen.findByText("u@example.org")).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: /Inspect/ })[0]);
    await userEvent.click(await screen.findByRole("button", { name: /Deactivate/ }));
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(setStatus).toHaveBeenCalledWith("usr_1", false);
  });

  it("simulation management shows records across users and supports cancel", async () => {
    const { AdminSimulations } = await import("../pages/admin/AdminCore");
    vi.spyOn(api.admin, "simulations").mockResolvedValue({ items: [sim("sim_q", { status: "QUEUED", user_email: "u@example.org" }), sim("sim_d", { user_email: "x@example.org" })], total: 2, page: 1, page_size: 20 });
    vi.spyOn(api.admin, "users").mockResolvedValue({ items: [], total: 0, page: 1, page_size: 200 });
    vi.spyOn(api.admin, "scenarios").mockResolvedValue({ items: [], private_scenario_count: 0 });
    const cancel = vi.spyOn(api.admin, "cancel").mockResolvedValue(sim("sim_q", { status: "CANCELLED" }));
    routes("/admin/simulations", <AdminSimulations />);
    expect(await screen.findByText("x@example.org")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Cancel/ }));
    expect(cancel).toHaveBeenCalledWith("sim_q");
  });
});
