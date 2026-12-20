import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminLogin, UserLogin } from "../pages/public/AuthPages";
import { api, ApiError } from "../services/api";
import { useAuth } from "../store";
import { admin, user } from "./fixtures";

/** Stand-in for Google Identity Services: renders a button that "returns" an ID token. */
let gsiCallback: ((r: { credential: string }) => void) | null = null;
function installFakeGsi() {
  (window as unknown as { google: unknown }).google = { accounts: { id: {
    initialize: (cfg: { callback: (r: { credential: string }) => void }) => { gsiCallback = cfg.callback; },
    renderButton: (el: HTMLElement) => { const b = document.createElement("button"); b.textContent = "Continue with Google"; b.onclick = () => gsiCallback?.({ credential: "id-token-from-google" }); el.appendChild(b); },
    disableAutoSelect: () => {},
  } } };
}

function page(el: React.ReactNode) {
  render(<MemoryRouter initialEntries={["/login"]}><Routes>
    <Route path="/login" element={el} />
    <Route path="/user/dashboard" element={<div>user dashboard</div>} />
    <Route path="/admin/dashboard" element={<div>admin dashboard</div>} />
  </Routes></MemoryRouter>);
}

beforeEach(() => {
  useAuth.setState({ user: null, checked: true });
  vi.spyOn(api, "authProviders").mockResolvedValue({ google: { enabled: true, client_id: "cid.apps.googleusercontent.com" } });
  vi.spyOn(api, "me").mockImplementation(async () => ({ user: useAuth.getState().user ?? user, mode: "LOCAL", csrf_token: "t" }));
  installFakeGsi();
});
afterEach(() => { vi.restoreAllMocks(); delete (window as unknown as { google?: unknown }).google; gsiCallback = null; });

describe("Google sign-in", () => {
  it("renders Google's button and signs a user in with the verified token", async () => {
    vi.spyOn(api, "googleLogin").mockResolvedValue({ user, redirect: "/user/dashboard", csrf_token: "c" });
    page(<UserLogin />);
    await userEvent.click(await screen.findByRole("button", { name: "Continue with Google" }));
    expect(await screen.findByText("user dashboard")).toBeInTheDocument();
    expect(api.googleLogin).toHaveBeenCalledWith({ credential: "id-token-from-google", portal: "user" });
  });

  it("asks for the existing password once before linking", async () => {
    vi.spyOn(api, "googleLogin").mockRejectedValue(new ApiError(409, "x", { error: { message: {
      code: "link_required", link_token: "LT", email: "pat@gmail.com", message: "exists" } } }));
    const link = vi.spyOn(api, "googleLink").mockResolvedValue({ user, redirect: "/user/dashboard", csrf_token: "c" });
    page(<UserLogin />);
    await userEvent.click(await screen.findByRole("button", { name: "Continue with Google" }));
    expect(await screen.findByText(/pat@gmail.com/)).toBeInTheDocument();
    const pw = screen.getByLabelText("Current password", { selector: "input" });
    await userEvent.type(pw, "UserPass1234");
    await userEvent.click(screen.getByRole("button", { name: "Connect and sign in" }));
    expect(await screen.findByText("user dashboard")).toBeInTheDocument();
    expect(link).toHaveBeenCalledWith({ link_token: "LT", password: "UserPass1234" });
  });

  it("admin page sends portal=admin and shows the refusal for non-admin Google accounts", async () => {
    vi.spyOn(api, "googleLogin").mockRejectedValue(new ApiError(403, "This Google account is not authorized for administrator access."));
    page(<AdminLogin />);
    await userEvent.click(await screen.findByRole("button", { name: "Continue with Google" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This Google account is not authorized for administrator access.");
    expect(api.googleLogin).toHaveBeenCalledWith({ credential: "id-token-from-google", portal: "admin" });
  });

  it("admin Google sign-in goes to the admin dashboard", async () => {
    vi.spyOn(api, "googleLogin").mockResolvedValue({ user: admin, redirect: "/admin/dashboard", csrf_token: "c" });
    page(<AdminLogin />);
    await userEvent.click(await screen.findByRole("button", { name: "Continue with Google" }));
    expect(await screen.findByText("admin dashboard")).toBeInTheDocument();
  });

  it("says so (and shows no fake button) when Google is not configured", async () => {
    vi.mocked(api.authProviders).mockResolvedValue({ google: { enabled: false, client_id: null } });
    const { googleClientId } = await import("../components/auth/GoogleSignIn");
    void googleClientId;
    vi.resetModules();
    const fresh = await import("../pages/public/AuthPages");
    page(<fresh.UserLogin />);
    expect(await screen.findByText(/Google sign-in isn't set up on this server/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continue with Google" })).not.toBeInTheDocument();
  });
});

describe("password field", () => {
  it("toggles visibility and keeps typed text", async () => {
    page(<UserLogin />);
    const pw = screen.getByLabelText("Password", { selector: "input" }) as HTMLInputElement;
    await userEvent.type(pw, "Secret12345");
    expect(pw.type).toBe("password");
    await userEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(pw.type).toBe("text");
    expect(pw.value).toBe("Secret12345");
    await waitFor(() => expect(screen.getByRole("button", { name: "Hide password" })).toBeInTheDocument());
  });
});
