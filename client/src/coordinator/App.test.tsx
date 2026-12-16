import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { setViewport, snapshot } from "./test/fixtures";
import type { CoordinatorApi } from "./api";

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: TestResizeObserver });

const api: CoordinatorApi = {
  listQueuedTasks: async () => ({ data: [] }),
  listQueuedTaskLists: async () => ({ data: [] }),
  createQueuedTaskList: async (name) => ({ data: { id: "work", name, createdAt: "2026-11-15T10:00:00Z" } }),
  addQueuedTask: async (listId, description) => ({ data: { id: "todo-1", listId, description, createdAt: "2026-11-15T10:00:00Z", status: "todo" } }),
  editQueuedTask: async (id, description) => ({ data: { id, listId: "work", description, createdAt: "2026-11-15T10:00:00Z", status: "todo" } }),
  deleteQueuedTask: async (id) => ({ data: { id } }),
  changeQueuedTask: async (id, input) => ({ data: { id, listId: "work", description: "Description", createdAt: "2026-11-15T10:00:00Z", status: "todo", ...input } }),
  getSession: async () => ({ authenticated: true }),
  getSnapshot: async () => snapshot,
  setAutoPilot: async () => ({ data: { enabled: false } }),
  setLimitResumeEnabled: async (_accountId, _threadId, enabled) => ({ data: { enabled } }),
  makePrimary: async () => ({ data: [] }),
  addAccount: async () => ({ data: { id: "bot1/acc2", macosUser: "bot1", accountNumber: 2, connection: "disconnected", authentication: "unknown", rateLimits: [], activeTurns: 0, lastAssignedAt: null } }),
  startAccountLogin: async () => ({ data: { accountId: "bot1/acc2", method: "device_code", verificationUrl: "https://auth.example.test", userCode: "ABCD-EFGH", expiresAt: 1 } }),
  logoutAccount: async () => ({ data: {} }),
  cancelAccountLogin: async () => ({ data: {} }),
  startLogin: async () => ({ data: { challengeId: "challenge" } }),
  completeLogin: async () => ({ data: { authenticated: true } }),
  previewLaunch: async () => ({ error: { code: "TASK_NOT_READY", message: "Not ready" } }),
  launch: async () => ({ data: { id: "dispatch", clientUserMessageId: "message", taskId: "U1", accountId: "bot3", threadId: "thread", state: "accepted", createdAt: 0, updatedAt: 0, retryAt: null } }),
  connectAccount: async () => ({ data: {} }),
  refreshAllRateLimits: async () => ({ data: {} }),
  listModels: async () => ({ data: [] }),
  listThreads: async () => ({ data: snapshot.threads }),
  openTerminal: async () => ({ data: {} }),
  startThread: async () => ({ data: { id: "thread", accountId: "bot3", name: null, archived: false, updatedAt: 0, capabilities: { canArchive: false, canInterrupt: false, canStartTurn: false, canSteer: false } } }),
  moveThreadToAccount: async () => ({ data: { id: "thread", accountId: "bot3", name: null, archived: false, updatedAt: 0, capabilities: { canArchive: false, canInterrupt: false, canStartTurn: false, canSteer: false } } }),
  renameThread: async () => ({ data: {} }),
  archiveThread: async () => ({ data: {} }),
  startTurn: async () => ({ data: {} }),
  steerTurn: async () => ({ data: {} }),
  interruptTurn: async () => ({ data: {} }),
  readTranscript: async () => ({ data: [] }),
  readRecentTranscript: async () => ({ data: { items: [], hasEarlier: false } }),
  readMarkdown: async () => ({ data: { filename: "readme.md", content: "# Readme" } }),
  decideApproval: async () => ({ data: {} }),
};

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/chats");
});

describe("App", () => {
  it("navigates between Chats and Todos screens by keyboard", async () => {
    setViewport(1440);
    const user = userEvent.setup();
    render(<App api={api} />);

    await screen.findByRole("region", { name: "Chat workspace" });
    screen.getByRole("link", { name: "Todos" }).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("region", { name: "Todos" })).toBeVisible();

    screen.getByRole("link", { name: "Chats" }).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("region", { name: "Chat workspace" })).toBeVisible();
  });

  it("opens Accounts from the Todos account summary and runs its terminal action", async () => {
    const user = userEvent.setup();
    const openTerminal = vi.fn(async () => ({ data: {} }));
    render(<App api={{ ...api, openTerminal }} />);

    await user.click(await screen.findByRole("link", { name: "Todos" }));
    await user.click(await screen.findByRole("button", { name: "View more accounts" }));
    expect(await screen.findByRole("heading", { name: "Accounts" })).toBeVisible();
    expect(screen.getByLabelText("Five-hour remaining: 60%")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open terminal for bot3" }));

    expect(openTerminal).toHaveBeenCalledWith("bot3");
  });

  it("reports a rejected normalized snapshot instead of remaining indefinitely loading", async () => {
    render(<App api={{ ...api, getSnapshot: async () => Promise.reject(new Error("offline")) }} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to load coordinator snapshot.");
  });

  it("uses the current canonical location as its initial page", async () => {
    window.history.replaceState(null, "", "/accounts");
    render(<App api={api} />);

    expect(await screen.findByRole("button", { name: "Open terminal for bot3" })).toBeVisible();
  });

  it("uses canonical primary links for in-app navigation", async () => {
    const user = userEvent.setup();
    render(<App api={api} />);

    const queue = await screen.findByRole("link", { name: "Todos" });
    expect(queue).toHaveAttribute("href", "/todos");
    await user.click(queue);

    expect(screen.getByRole("region", { name: "Todos" })).toBeVisible();
    expect(window.location.pathname).toBe("/todos");
  });

  it("preserves a selected todo list through canonical route initialization", async () => {
    window.history.replaceState(null, "", "/todos?list=work");
    render(<App api={{ ...api, listQueuedTaskLists: async () => ({ data: [{ id: "work", name: "Work", createdAt: "2026-11-15T10:00:00Z" }] }) }} />);
    expect(await screen.findByRole("button", { name: "Add todo" })).toBeVisible();
    expect(window.location.search).toBe("?list=work");
  });

  it("uses popstate to restore a prior canonical page", async () => {
    window.history.replaceState(null, "", "/todos");
    render(<App api={api} />);
    await screen.findByRole("region", { name: "Todos" });

    await act(async () => {
      window.history.replaceState(null, "", "/accounts");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    expect(screen.getByRole("heading", { name: "Accounts" })).toBeVisible();
  });

  it("replaces an unknown location with the canonical Chats path", async () => {
    window.history.replaceState(null, "", "/not-a-dashboard-page");
    render(<App api={api} />);

    expect(await screen.findByRole("region", { name: "Chat workspace" })).toBeVisible();
    expect(window.location.pathname).toBe("/chats");
  });

  it("opens a fresh file-query deep link through the local account", async () => {
    window.history.replaceState(null, "", "/?file=docs%2Frunbook.md");
    const pushState = vi.spyOn(window.history, "pushState");
    const readMarkdown = vi.fn(async () => ({ data: { filename: "runbook.md", content: "# Runbook" } }));
    const localSnapshot = { ...snapshot, accounts: [{ ...snapshot.accounts[0], id: "claudiothe" as const }] };
    render(<App api={{ ...api, getSnapshot: async () => localSnapshot, readMarkdown }} />);

    expect(await screen.findByRole("dialog", { name: "runbook.md" })).toBeVisible();
    expect(readMarkdown).toHaveBeenCalledWith("claudiothe", "docs/runbook.md");
    expect(pushState).not.toHaveBeenCalled();
  });
});
