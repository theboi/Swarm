import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CoordinatorStoreProvider, useCoordinatorStore } from "./coordinatorStore.js";
import type { CoordinatorApi } from "../api.js";
import { setCompletionSoundEnabled } from "./completionSound.js";
import { snapshot } from "../test/fixtures.js";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it("does not reactivate a turn whose completion beat its HTTP acknowledgment", async () => {
  let socket: { onmessage?: (event: { data: string }) => void };
  class FakeSocket {
    onmessage?: (event: { data: string }) => void;
    constructor() { socket = this; }
    close() {}
    send() {}
  }
  vi.stubGlobal("WebSocket", FakeSocket);
  const api = { getSnapshot: async () => snapshot, refreshAllRateLimits: async () => ({ data: {} }) } as unknown as CoordinatorApi;
  function Probe() {
    const { activeTurnKeys, markTurnActive } = useCoordinatorStore();
    return <><button onClick={() => markTurnActive("bot3", "thread-1", "fast")}>Acknowledge</button><output>{JSON.stringify([...activeTurnKeys])}</output></>;
  }
  render(<CoordinatorStoreProvider api={api}><Probe /></CoordinatorStoreProvider>);
  await act(async () => { socket!.onmessage?.({ data: JSON.stringify({ sequence: 1, type: "turn", payload: { accountId: "bot3", threadId: "thread-1", turnId: "fast", state: "completed" } }) }); });
  fireEvent.click(screen.getByRole("button", { name: "Acknowledge" }));
  expect(screen.getByRole("status")).toHaveTextContent("[]");
});

it("batches event bursts by chat and invalidates the final transcript on completion", async () => {
  vi.useFakeTimers();
  let socket: FakeSocket;
  class FakeSocket {
    onmessage?: (event: { data: string }) => void;
    onclose?: () => void;
    onerror?: () => void;
    constructor() { socket = this; }
    close() {}
    send() {}
  }
  vi.stubGlobal("WebSocket", FakeSocket);
  const api = { getSnapshot: vi.fn(async () => snapshot), refreshAllRateLimits: async () => ({ data: {} }) } as unknown as CoordinatorApi;
  function Probe() {
    const { transcriptRevisions } = useCoordinatorStore();
    return <output>{JSON.stringify([...transcriptRevisions])}</output>;
  }
  render(<CoordinatorStoreProvider api={api}><Probe /></CoordinatorStoreProvider>);
  await act(async () => { await Promise.resolve(); });
  let sequence = 0;
  await act(async () => {
    for (let index = 0; index < 50; index++) socket!.onmessage?.({ data: JSON.stringify({ sequence: ++sequence, type: "transcript", payload: { accountId: "bot3", threadId: "thread-1" } }) });
    socket!.onmessage?.({ data: JSON.stringify({ sequence: ++sequence, type: "transcript", payload: { accountId: "bot3", threadId: "thread-2" } }) });
    await vi.advanceTimersByTimeAsync(250);
  });
  expect(JSON.parse(screen.getByRole("status").textContent!)).toEqual([["bot3\u0000thread-1", 1], ["bot3\u0000thread-2", 1]]);
  await act(async () => {
    socket!.onmessage?.({ data: JSON.stringify({ sequence: ++sequence, type: "turn", payload: { accountId: "bot3", threadId: "thread-1", turnId: "turn-1", state: "completed" } }) });
    await vi.advanceTimersByTimeAsync(250);
  });
  expect(JSON.parse(screen.getByRole("status").textContent!)).toEqual([["bot3\u0000thread-1", 2], ["bot3\u0000thread-2", 1]]);
});


it("uses live successful replies to release the queue after a usage-limit resume", async () => {
  let socket: FakeSocket;
  class FakeSocket {
    onmessage?: (event: { data: string }) => void;
    constructor() { socket = this; }
    close() {}
    send() {}
  }
  vi.stubGlobal("WebSocket", FakeSocket);
  const api = { getSnapshot: async () => snapshot, refreshAllRateLimits: async () => ({ data: {} }) } as unknown as CoordinatorApi;
  function Probe() {
    const { replyTurnIds, limitExhaustedTurnKeys } = useCoordinatorStore();
    return <output>{JSON.stringify({ replies: [...replyTurnIds.values()], waiting: limitExhaustedTurnKeys.size })}</output>;
  }
  render(<CoordinatorStoreProvider api={api}><Probe /></CoordinatorStoreProvider>);
  let sequence = 0;
  const event = async (turnId: string, state: string, attributes = {}) => {
    await act(async () => socket!.onmessage?.({ data: JSON.stringify({
      sequence: ++sequence, type: "turn", payload: { accountId: "bot3", threadId: "thread-1", turnId, state, ...attributes },
    }) }));
    return JSON.parse(screen.getByRole("status").textContent!);
  };
  expect(await event("old", "completed", { historical: true, hasReply: true })).toEqual({ replies: [], waiting: 0 });
  expect(await event("empty", "completed")).toEqual({ replies: [], waiting: 0 });
  expect(await event("limited", "limit_exhausted", { hasReply: true })).toEqual({ replies: [], waiting: 1 });
  expect(await event("resume", "started")).toEqual({ replies: [], waiting: 0 });
  expect(await event("resume", "completed", { hasReply: true })).toEqual({ replies: ["resume"], waiting: 0 });
});


it("rings once for a live completion and stays silent for limits, replays, and disabled sound", async () => {
  let socket: FakeSocket;
  class FakeSocket {
    onmessage?: (event: { data: string }) => void;
    constructor() { socket = this; }
    close() {}
    send() {}
  }
  const start = vi.fn();
  vi.stubGlobal("AudioContext", class {
    state = "running";
    destination = {};
    decodeAudioData = async () => ({});
    createBufferSource = () => ({ connect: vi.fn(), start });
  });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) })));
  vi.stubGlobal("WebSocket", FakeSocket);
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  const api = { getSnapshot: async () => snapshot, refreshAllRateLimits: async () => ({ data: {} }) } as unknown as CoordinatorApi;
  function Probe() {
    const { unreadTurnKeys } = useCoordinatorStore();
    return <output>{unreadTurnKeys.size}</output>;
  }
  render(<CoordinatorStoreProvider api={api}><Probe /></CoordinatorStoreProvider>);
  fireEvent.pointerUp(window);
  let sequence = 0;
  const event = async (turnId: string, state: string, historical = false, threadId = "thread-1") => {
    await act(async () => socket!.onmessage?.({ data: JSON.stringify({
      sequence: ++sequence, type: "turn", payload: { accountId: "bot3", threadId, turnId, state, historical },
    }) }));
  };
  await event("limited", "limit_exhausted");
  await event("old", "completed", true);
  expect(start).not.toHaveBeenCalled();
  await event("reply", "completed");
  expect(screen.getByRole("status")).toHaveTextContent("1");
  await event("reply", "completed");
  expect(start).toHaveBeenCalledOnce();
  setCompletionSoundEnabled(false);
  await event("another-reply", "completed", false, "thread-2");
  expect(screen.getByRole("status")).toHaveTextContent("2");
  expect(start).toHaveBeenCalledOnce();
  setCompletionSoundEnabled(true);
});
