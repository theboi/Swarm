import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chatSnapshot } from "../../test/fixtures";
import type { CoordinatorApi } from "../../api";
import {
  enqueueMessage,
  removeMessage,
  retryMessage,
  useMessageQueue,
  useMessageQueueDelivery,
} from "./messageQueue";

beforeEach(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
  });
  let held = false;
  vi.stubGlobal("navigator", {
    locks: {
      request: async (
        _name: string,
        _options: unknown,
        callback: (lock: object | null) => Promise<void>,
      ) => {
        if (held) return callback(null);
        held = true;
        try {
          await callback({});
        } finally {
          held = false;
        }
      },
    },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const idle = { ...chatSnapshot, pendingApprovals: [] };
const settings = { permissionMode: "ask_for_approval" as const };

const key = "bot3\u0000thread-1";
const replies = (id?: string) => new Map(id ? [[key, id]] : []);

it.each([true, false])("delivers one FIFO message per reply with Web Locks available=%s", async (hasLocks) => {
  if (!hasLocks) vi.stubGlobal("navigator", {});
  const startTurn = vi.fn<CoordinatorApi["startTurn"]>(async () => ({ data: { turn: { id: "queued-turn" } } }));
  const markTurnActive = vi.fn();
  const refresh = async () => {};
  type DeliveryEvent = { reply?: string; limited?: boolean; active?: boolean };
  const view = renderHook<ReturnType<typeof useMessageQueue>, DeliveryEvent>(({ reply, limited, active }) => {
    useMessageQueueDelivery({
      snapshot: idle,
      activeTurnKeys: new Set(active ? [key] : []),
      limitExhaustedTurnKeys: new Set(limited ? [key] : []),
      replyTurnIds: replies(reply),
      api: { startTurn },
      markTurnActive,
      refresh,
    });
    return useMessageQueue();
  }, { initialProps: { active: true } });
  let first = "";
  act(() => {
    first = enqueueMessage("bot3", "thread-1", "First", settings);
    enqueueMessage("bot3", "thread-1", "Second", settings);
  });
  view.rerender({ active: false });
  expect(startTurn).not.toHaveBeenCalled();
  view.rerender({ limited: true, reply: "limited" });
  expect(startTurn).not.toHaveBeenCalled();
  view.rerender({ active: true });
  view.rerender({ reply: "resume-reply" });
  await waitFor(() => expect(view.result.current).toHaveLength(1));
  expect(startTurn).toHaveBeenCalledExactlyOnceWith("bot3", "thread-1", "First", settings, first);
  view.rerender({ reply: "resume-reply" });
  view.rerender({});
  expect(startTurn).toHaveBeenCalledTimes(1);
  view.rerender({ reply: "queued-turn" });
  await waitFor(() => expect(startTurn).toHaveBeenCalledTimes(2));
  expect(startTurn.mock.calls[1][2]).toBe("Second");
});

it("restores saved entries that the previous browser lock requirement blocked", () => {
  const id = enqueueMessage("bot3", "thread-1", "Saved follow-up", settings);
  const storageKey = "swarm.chat.queue.v1";
  localStorage.setItem(storageKey, JSON.stringify([{
    id, accountId: "bot3", threadId: "thread-1", text: "Saved follow-up", settings,
    state: "failed", error: "Automatic queue delivery requires HTTPS or localhost and a browser with Web Locks.",
  }]));
  const { result } = renderHook(useMessageQueue);
  expect(result.current[0]).toMatchObject({ id, state: "queued", error: undefined });
});

it("persists exact messages/settings independently of chat selection and supports removal", () => {
  const first = renderHook(() => useMessageQueue());
  let id = "";
  act(() => {
    id = enqueueMessage("bot3", "thread-1", "  Exact\n", settings);
  });
  expect(first.result.current[0]).toMatchObject({
    id,
    accountId: "bot3",
    threadId: "thread-1",
    text: "  Exact\n",
    settings,
  });
  first.unmount();
  const second = renderHook(() => useMessageQueue());
  expect(second.result.current).toHaveLength(1);
  act(() => removeMessage(id));
  expect(second.result.current).toHaveLength(0);
});

it("retains a failed head without retry loops or sending later messages", async () => {
  const startTurn = vi
    .fn()
    .mockResolvedValueOnce({
      error: { code: "OFFLINE", message: "Disconnected" },
    })
    .mockResolvedValue({ data: {} });
  const view = renderHook(({ reply }: { reply?: string }) => {
    useMessageQueueDelivery({
      snapshot: idle,
      activeTurnKeys: new Set(),
      limitExhaustedTurnKeys: new Set(),
      replyTurnIds: replies(reply),
      api: { startTurn },
      markTurnActive: () => {},
      refresh: async () => {},
    });
    return useMessageQueue();
  }, { initialProps: {} });
  let id = "";
  act(() => {
    id = enqueueMessage("bot3", "thread-1", "First", settings);
    enqueueMessage("bot3", "thread-1", "Second", settings);
  });
  view.rerender({ reply: "first-reply" });
  await waitFor(() =>
    expect(view.result.current[0].error).toBe("Disconnected"),
  );
  expect(startTurn).toHaveBeenCalledTimes(1);
  act(() => retryMessage(id));
  await waitFor(() => expect(startTurn).toHaveBeenCalledTimes(2));
  expect(startTurn.mock.calls[1][4]).toBe(id);
});

it("keeps a sending head locked through rerenders and retains later messages until a response cycle", async () => {
  let accept!: (result: { data: unknown }) => void;
  const startTurn = vi.fn<CoordinatorApi["startTurn"]>(
    () =>
      new Promise((resolve) => {
        accept = resolve;
      }),
  );
  const view = renderHook(({ reply }: { reply?: string }) => {
    useMessageQueueDelivery({
      snapshot: idle,
      activeTurnKeys: new Set(),
      limitExhaustedTurnKeys: new Set(),
      replyTurnIds: replies(reply),
      api: { startTurn },
      markTurnActive: () => {},
      refresh: async () => {},
    });
    return useMessageQueue();
  }, { initialProps: {} });
  let id = "";
  act(() => {
    id = enqueueMessage("bot3", "thread-1", "First", settings);
  });
  view.rerender({ reply: "first-reply" });
  await waitFor(() => expect(view.result.current[0].state).toBe("sending"));
  act(() => {
    removeMessage(id);
    enqueueMessage("bot3", "thread-1", "Second", settings);
  });
  view.rerender({ reply: "first-reply" });
  expect(view.result.current.map((entry) => entry.text)).toEqual([
    "First",
    "Second",
  ]);
  expect(startTurn).toHaveBeenCalledTimes(1);
  await act(async () => {
    accept({ data: {} });
  });
  expect(view.result.current.map((entry) => entry.text)).toEqual(["Second"]);
  expect(startTurn).toHaveBeenCalledTimes(1);
});

it("does not mark an acknowledged turn active after its reply has already arrived", async () => {
  let accept!: (result: { data: unknown }) => void;
  const startTurn = vi.fn<CoordinatorApi["startTurn"]>()
    .mockImplementationOnce(() => new Promise((resolve) => { accept = resolve; }))
    .mockResolvedValue({ data: {} });
  const markTurnActive = vi.fn();
  act(() => {
    enqueueMessage("bot3", "thread-1", "First", settings);
    enqueueMessage("bot3", "thread-1", "Second", settings);
  });
  const view = renderHook(({ reply }) => useMessageQueueDelivery({
    snapshot: idle,
    activeTurnKeys: new Set(),
    limitExhaustedTurnKeys: new Set(),
    replyTurnIds: replies(reply),
    api: { startTurn },
    markTurnActive,
    refresh: async () => {},
    isTurnSettled: (_account, _thread, turn) => turn === "fast",
  }), { initialProps: { reply: "first" } });
  await waitFor(() => expect(startTurn).toHaveBeenCalledTimes(1));
  view.rerender({ reply: "fast" });
  await act(async () => { accept({ data: { turn: { id: "fast" } } }); });
  await waitFor(() => expect(startTurn).toHaveBeenCalledTimes(2));
  expect(markTurnActive).not.toHaveBeenCalled();
});

it.each(["approval", "limit", "sign-in", "active snapshot"])(
  "does not submit when blocked by %s",
  async (blocker) => {
    const startTurn = vi.fn(async () => ({ data: {} }));
    const snapshot =
      blocker === "approval"
        ? chatSnapshot
        : blocker === "sign-in"
          ? {
              ...idle,
              accounts: idle.accounts.map((a) => ({
                ...a,
                authentication: "unauthenticated" as const,
              })),
            }
          : blocker === "active snapshot"
              ? {
                  ...idle,
                  threads: idle.threads.map((t) => ({
                    ...t,
                    activity: "active" as const,
                  })),
                }
              : idle;
    enqueueMessage("bot3", "thread-1", "Wait", settings);
    const view = renderHook(() => {
      useMessageQueueDelivery({
        replyTurnIds: replies("completed"),
        snapshot,
        activeTurnKeys: new Set(),
        limitExhaustedTurnKeys: new Set(
          blocker === "limit" ? ["bot3\u0000thread-1"] : [],
        ),
        api: { startTurn },
        markTurnActive: () => {},
        refresh: async () => {},
      });
      return useMessageQueue();
    });
    await act(async () => {});
    expect(view.result.current).toHaveLength(1);
    expect(startTurn).not.toHaveBeenCalled();
  },
);
