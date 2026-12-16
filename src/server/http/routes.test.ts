import express from "express";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { QueuedTasks } from "../tasks/queuedTasks.js";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import { createPasswordHash } from "../auth/password.js";
import { LoginThrottle, SessionStore } from "../auth/sessionStore.js";
import { createTotpVerifier, totpAt } from "../auth/totp.js";
import type { AccountSnapshot, CoordinatorSnapshot, HealthSnapshot, ProfileLoginChallenge, TranscriptItem } from "../../shared/contracts.js";
import { createApiRouter, type CoordinatorRouteServices } from "./routes.js";

const health: HealthSnapshot = {
  server: { state: "ok" }, stateStore: { state: "ok" }, readiness: { state: "ok" }, outbox: { state: "ok" }, scheduler: { state: "ok" }, accounts: { state: "ok" },
};
const snapshot: CoordinatorSnapshot = { generatedAt: 1, autoPilot: { enabled: false }, accounts: [], tasks: [], dispatches: [], threads: [], pendingApprovals: [], health };

async function fixture(queuePath?: string) {
  const passwordHash = await createPasswordHash("correct password", "route-test-salt");
  const sessionStore = new SessionStore("session-secret");
  const openTerminal = vi.fn(async () => undefined);
  const origins = new Set(["http://127.0.0.1:4310", "http://localhost:4310"]);
  const services: CoordinatorRouteServices = {
    queuedTasks: new QueuedTasks(queuePath ?? join(await mkdtemp(join(tmpdir(), "swarm-route-")), "tasks.json")),
    config: { loginEmail: "claudio@example.test", loginPasswordHash: passwordHash, trustManagedProxy: false, host: "127.0.0.1", port: 4310, terminalPort: 4311 },
    sessions: sessionStore,
    throttle: new LoginThrottle(),
    verifyTotp: createTotpVerifier("JBSWY3DPEHPK3PXP"),
    snapshot: async () => snapshot,
    health: async () => health,
    setAutoPilot: vi.fn(async (enabled: boolean) => ({ enabled })),
    setLimitResumeEnabled: vi.fn(async (_accountId, _threadId, enabled: boolean) => ({ enabled })),
    resolveAccountId: (value) => value === "claudiothe" || value === "bot1" || value === "bot2" || value === "bot1/acc2" ? value : undefined,
    makePrimary: vi.fn(async (): Promise<AccountSnapshot[]> => [{ id: "bot1/acc2", macosUser: "bot1", accountNumber: 2, workspaceRoot: "/Users/bot1/Dev/EdenMind-acc2", isPrimary: true, connection: "disconnected", authentication: "unknown", rateLimits: [], activeTurns: 0, lastAssignedAt: null }]),
    addAccount: vi.fn(async (): Promise<AccountSnapshot> => ({ id: "bot1/acc2", macosUser: "bot1", accountNumber: 2, workspaceRoot: "/Users/bot1/Dev/EdenMind-acc2", connection: "disconnected", authentication: "unknown", rateLimits: [], activeTurns: 0, lastAssignedAt: null })),
    startAccountLogin: vi.fn(async (accountId: ProfileLoginChallenge["accountId"]): Promise<ProfileLoginChallenge> => ({ accountId, loginId: "private-login-id", method: "device_code", verificationUrl: "https://auth.example.test", userCode: "ABCD-EFGH", expiresAt: 1000 })),
    cancelAccountLogin: vi.fn(async () => undefined),
    connectAccount: vi.fn(async () => ({ id: "bot1" })),
    logoutAccount: vi.fn(async () => undefined),
    disconnectAccount: vi.fn(async () => undefined),
    openTerminal,
    refreshRateLimits: vi.fn(async () => []),
    refreshAllRateLimits: vi.fn(async () => []),
    listModels: vi.fn(async () => []),
    previewLaunch: vi.fn(async () => ({ task: { id: "T1" }, accountId: "bot1", prompt: "prompt", dependencies: [], concurrencyImpact: "1 / 3" })),
    launch: vi.fn(async () => ({ id: "dispatch-1" })),
    listThreads: vi.fn(async () => []),
    readTranscript: vi.fn(async () => []),
    startThread: vi.fn(async () => ({ id: "thread-1", accountId: "bot1", name: null, archived: false, updatedAt: 1, capabilities: { canArchive: true, canInterrupt: false, canStartTurn: true, canSteer: false } })),
    renameThread: vi.fn(async () => undefined),
    moveThreadToAccount: vi.fn(async () => ({ id: "thread-2", accountId: "bot2", name: null, archived: false, updatedAt: 1, capabilities: { canArchive: false, canInterrupt: true, canStartTurn: false, canSteer: true } })),
    archiveThread: vi.fn(async () => undefined),
    startTurn: vi.fn(async () => ({ turnId: "turn-1" })),
    steerTurn: vi.fn(async () => undefined),
    interruptTurn: vi.fn(async () => undefined),
    readMarkdown: vi.fn(async () => ({ filename: "notes.md", content: "# Notes" })),
    decideApproval: vi.fn(async () => undefined),
    allowedOrigins: () => origins,
  };
  const app = express();
  app.use("/api/v1", createApiRouter(services));
  return { app, services, openTerminal, origins };
}

describe("coordinator HTTP routes", () => {
  it("returns a safe JSON error when queued task storage cannot be read", async () => {
    const path = join(await mkdtemp(join(tmpdir(), "swarm-route-")), "tasks.json");
    await writeFile(path, '{"schemaVersion":1}');
    const { app, services } = await fixture(path);
    const session = await services.sessions.createSession("claudio@example.test");
    const result = await request(app).get("/api/v1/queued-task-lists").set("Cookie", `swarm_session=${session}`).expect(500);
    expect(result.body).toEqual({ error: { code: "OPERATION_FAILED", message: "Unable to access queued tasks. Try again." } });
  });
  it("never accepts autonomous dispatch provenance from the browser", async () => {
    const { app, services } = await fixture();
    const session = await services.sessions.createSession("claudio@example.test");
    await request(app).post("/api/v1/tasks/T0/launch")
      .set("origin", "http://127.0.0.1:4310").set("Cookie", `swarm_session=${session}`)
      .send({ accountId: "bot1", origin: "auto_pilot" }).expect(404);
    expect(services.launch).not.toHaveBeenCalled();
  });
  it("authenticates lists and preserves scoped description-only todos", async () => {
    const { app, services } = await fixture();
    const origin = "http://127.0.0.1:4310";
    const session = await services.sessions.createSession("claudio@example.test");
    const cookie = `swarm_session=${session}`;
    await request(app).get("/api/v1/queued-task-lists").expect(401);
    await request(app).post("/api/v1/queued-task-lists").set("origin", origin).send({ name: "Work" }).expect(401);
    await request(app).post("/api/v1/queued-task-lists").set("Cookie", cookie).set("origin", "https://wrong.test").send({ name: "Work" }).expect(403);
    const list = (await request(app).post("/api/v1/queued-task-lists").set("Cookie", cookie).set("origin", origin).send({ name: "Work" }).expect(200)).body.data;
    const other = (await request(app).post("/api/v1/queued-task-lists").set("Cookie", cookie).set("origin", origin).send({ name: "Other" }).expect(200)).body.data;
    const description = "  Exact description.\n";
    const task = (await request(app).post("/api/v1/queued-tasks").set("Cookie", cookie).set("origin", origin).send({ listId: list.id, description }).expect(200)).body.data;
    expect(task).toEqual({ id: expect.any(String), listId: list.id, description, createdAt: expect.any(String), status: "todo" });
    const path = `/api/v1/queued-tasks/${task.id}`;
    await request(app).get("/api/v1/queued-tasks").set("Cookie", cookie).expect(400);
    await request(app).get("/api/v1/queued-tasks?listId=missing").set("Cookie", cookie).expect(404);
    for (const body of [{ title: "No", prompt: "No" }, { listId: list.id, description: " " }, { listId: list.id, description, title: "No" }]) {
      const invalid = await request(app).post("/api/v1/queued-tasks").set("Cookie", cookie).set("origin", origin).send(body).expect(400);
      expect(invalid.body).toMatchObject({ error: { code: "INVALID_REQUEST", message: expect.any(String) } });
    }
    await request(app).put(path).set("origin", origin).send({ description: "Edited" }).expect(401);
    await request(app).delete(path).set("Cookie", cookie).set("origin", "https://wrong.test").send({}).expect(403);
    await request(app).patch(path).set("Cookie", cookie).set("origin", origin).send({ status: "bogus" }).expect(400);
    await request(app).patch(path).set("Cookie", cookie).set("origin", origin).send({ listId: "missing" }).expect(404);
    await request(app).put(path).set("Cookie", cookie).set("origin", origin).send({ description: " Edited\n" }).expect(200);
    await request(app).patch(path).set("Cookie", cookie).set("origin", origin).send({ status: "priority" }).expect(200);
    await request(app).patch(path).set("Cookie", cookie).set("origin", origin).send({ listId: other.id }).expect(200);
    expect((await request(app).get(`/api/v1/queued-tasks?listId=${list.id}`).set("Cookie", cookie)).body.data).toEqual([]);
    expect((await request(app).get(`/api/v1/queued-tasks?listId=${other.id}`).set("Cookie", cookie)).body.data).toEqual([{ ...task, description: " Edited\n", listId: other.id, status: "priority" }]);
    await request(app).delete(path).set("Cookie", cookie).set("origin", origin).send({}).expect(200, { data: { id: task.id } });
    await request(app).delete(path).set("Cookie", cookie).set("origin", origin).send({}).expect(404);
    await request(app).put(path).set("Cookie", cookie).set("origin", origin).send({ description: "Edited" }).expect(404);
  });

  it("uses a generic two-step login and a strict session cookie", async () => {
    const { app } = await fixture();
    const agent = request.agent(app);

    const challenge = await agent.post("/api/v1/auth/challenge").set("origin", "http://127.0.0.1:4310").send({ email: "claudio@example.test", password: "correct password" }).expect(200);
    expect(challenge.body).toEqual({ data: { challengeId: expect.any(String) } });
    const complete = await agent.post("/api/v1/auth/complete").set("origin", "http://127.0.0.1:4310").send({ challengeId: challenge.body.data.challengeId, code: totpAt("JBSWY3DPEHPK3PXP", Date.now()) }).expect(200);

    expect(complete.body).toEqual({ data: { authenticated: true } });
    expect(complete.headers["set-cookie"][0]).toContain("HttpOnly");
    expect(complete.headers["set-cookie"][0]).toContain("SameSite=Strict");
    expect(complete.headers["set-cookie"][0]).toContain("Max-Age=2592000");
    await agent.get("/api/v1/snapshot").expect(200, { data: snapshot });
  });

  it("rejects unauthenticated reads and wrong-origin mutations using an error envelope", async () => {
    const { app } = await fixture();
    await request(app).get("/api/v1/snapshot").expect(401, { error: { code: "AUTH_INVALID", message: "Authentication required" } });
    const result = await request(app).post("/api/v1/auth/challenge").set("origin", "https://attacker.example").send({ email: "claudio@example.test", password: "correct password" }).expect(403);
    expect(result.body.error).toMatchObject({ code: "AUTH_INVALID" });
  });

  it("retires automatic assignment and graph launch endpoints", async () => {
    const { app } = await fixture();
    await request(app).post("/api/v1/auto-pilot").send({ enabled: true }).expect(404);
    await request(app).post("/api/v1/tasks/T1/launch").send({}).expect(404);
  });

  it("sets automatic resume only for an authenticated boolean request", async () => {
    const { app, services } = await fixture();
    const session = await services.sessions.createSession("claudio@example.test");
    const origin = "http://127.0.0.1:4310";
    const authenticated = request(app)
      .post("/api/v1/accounts/bot1/threads/thread-1/limit-resume")
      .set("origin", origin)
      .set("Cookie", `swarm_session=${session}`);

    await authenticated.send({ enabled: true }).expect(200, { data: { enabled: true } });
    await request(app)
      .post("/api/v1/accounts/bot1/threads/thread-1/limit-resume")
      .set("origin", origin)
      .set("Cookie", `swarm_session=${session}`)
      .send({ enabled: "true" })
      .expect(400, { error: { code: "INVALID_REQUEST", message: "Automatic resume enabled must be a boolean" } });
    await request(app)
      .post("/api/v1/accounts/bot1/threads/thread-1/limit-resume")
      .set("origin", origin)
      .send({ enabled: true })
      .expect(401, { error: { code: "AUTH_INVALID", message: "Authentication required" } });

    expect(services.setLimitResumeEnabled).toHaveBeenCalledOnce();
    expect(services.setLimitResumeEnabled).toHaveBeenCalledWith("bot1", "thread-1", true);
  });

  it("passes authenticated request metadata into the interrupt audit", async () => {
    const { app, services } = await fixture();
    const session = await services.sessions.createSession("claudio@example.test");

    await request(app).post("/api/v1/accounts/bot1/threads/thread-1/interrupt")
      .set("origin", "http://127.0.0.1:4310")
      .set("user-agent", "audit-test-browser")
      .set("Cookie", `swarm_session=${session}`)
      .send({ turnId: "turn-1" })
      .expect(200);

    expect(services.interruptTurn).toHaveBeenCalledWith("bot1", "thread-1", {
      turnId: "turn-1",
      audit: expect.objectContaining({
        requestId: expect.any(String),
        actorEmail: "claudio@example.test",
        sourceAddress: expect.any(String),
        origin: "http://127.0.0.1:4310",
        userAgent: "audit-test-browser",
      }),
    });
  });

  it("manages registry-backed profile accounts without exposing login IDs", async () => {
    const { app, services } = await fixture();
    const agent = request.agent(app);
    const origin = "http://127.0.0.1:4310";
    const challenge = await agent.post("/api/v1/auth/challenge").set("origin", origin).send({ email: "claudio@example.test", password: "correct password" });
    await agent.post("/api/v1/auth/complete").set("origin", origin).send({ challengeId: challenge.body.data.challengeId, code: totpAt("JBSWY3DPEHPK3PXP", Date.now()) });

    await agent.post("/api/v1/accounts/bot1%2Facc2/primary").set("origin", origin).send({}).expect(200);
    await agent.post("/api/v1/bots/bot1/accounts").set("origin", origin).send({}).expect(200);
    const login = await agent.post("/api/v1/accounts/bot1%2Facc2/login").set("origin", origin).send({ method: "device_code" }).expect(200);
    await agent.post("/api/v1/accounts/bot1%2Facc2/login/cancel").set("origin", origin).send({}).expect(200, { data: {} });

    expect(services.makePrimary).toHaveBeenCalledWith("bot1/acc2");
    expect(services.addAccount).toHaveBeenCalledWith("bot1");
    expect(services.startAccountLogin).toHaveBeenCalledWith("bot1/acc2", "device_code");
    expect(login.body).toEqual({ data: { accountId: "bot1/acc2", method: "device_code", verificationUrl: "https://auth.example.test", userCode: "ABCD-EFGH", expiresAt: 1000 } });
    expect(JSON.stringify(login.body)).not.toContain("private-login-id");
  });

  it("rejects unknown profiles and browser OAuth from a non-loopback dashboard", async () => {
    const { app, services, origins } = await fixture();
    const agent = request.agent(app);
    const localOrigin = "http://127.0.0.1:4310";
    const challenge = await agent.post("/api/v1/auth/challenge").set("origin", localOrigin).send({ email: "claudio@example.test", password: "correct password" });
    await agent.post("/api/v1/auth/complete").set("origin", localOrigin).send({ challengeId: challenge.body.data.challengeId, code: totpAt("JBSWY3DPEHPK3PXP", Date.now()) });
    await agent.post("/api/v1/accounts/bot9%2Facc2/login").set("origin", localOrigin).send({ method: "device_code" }).expect(400, { error: { code: "INVALID_REQUEST", message: "A known profile account and supported login method are required" } });
    origins.add("https://swarm.example.test");
    const localLogin = await agent.post("/api/v1/accounts/claudiothe/login").set("host", "swarm.example.test").set("origin", "https://swarm.example.test").send({ method: "device_code" }).expect(200);
    expect(localLogin.body.data).toEqual({ accountId: "claudiothe", method: "device_code", verificationUrl: "https://auth.example.test", userCode: "ABCD-EFGH", expiresAt: 1000 });
    await agent.post("/api/v1/accounts/claudiothe/login/cancel").set("host", "swarm.example.test").set("origin", "https://swarm.example.test").send({}).expect(200);
    expect(services.cancelAccountLogin).toHaveBeenCalledWith("claudiothe");
    await agent.post("/api/v1/accounts/claudiothe/logout").set("host", "swarm.example.test").set("origin", "https://swarm.example.test").send({}).expect(200, { data: {} });
    expect(services.logoutAccount).toHaveBeenCalledWith("claudiothe");
    await agent.post("/api/v1/accounts/bot1%2Facc2/login").set("host", "swarm.example.test").set("origin", "https://swarm.example.test").send({ method: "same_mac_browser" }).expect(403, { error: { code: "AUTH_INVALID", message: "Browser login must be started from the local Swarm dashboard" } });
    expect(services.startAccountLogin).not.toHaveBeenCalledWith("bot1/acc2", "same_mac_browser");
  });

  it("requires a session, an allowed JSON mutation origin, and preserves profile conflict codes", async () => {
    const { app, services } = await fixture();
    const origin = "http://127.0.0.1:4310";
    await request(app).post("/api/v1/accounts/bot1%2Facc2/primary").set("origin", origin).send({}).expect(401);

    const agent = request.agent(app);
    const challenge = await agent.post("/api/v1/auth/challenge").set("origin", origin).send({ email: "claudio@example.test", password: "correct password" });
    await agent.post("/api/v1/auth/complete").set("origin", origin).send({ challengeId: challenge.body.data.challengeId, code: totpAt("JBSWY3DPEHPK3PXP", Date.now()) });
    await agent.post("/api/v1/accounts/bot1%2Facc2/primary").set("origin", origin).expect(415, { error: { code: "INVALID_REQUEST", message: "Expected application/json request body" } });
    (services.makePrimary as ReturnType<typeof vi.fn>).mockRejectedValueOnce(Object.assign(new Error("Desktop is running"), { code: "DESKTOP_APP_RUNNING" }));
    await agent.post("/api/v1/accounts/bot1%2Facc2/primary").set("origin", origin).send({}).expect(409, { error: { code: "DESKTOP_APP_RUNNING", message: "Desktop is running" } });
  });

  it("accepts a same-host Tailscale origin even when its address was not in the startup allowlist", async () => {
    const { app } = await fixture();
    const origin = "http://100.87.251.123:4310";

    await request(app)
      .post("/api/v1/auth/challenge")
      .set("host", "100.87.251.123:4310")
      .set("origin", origin)
      .send({ email: "claudio@example.test", password: "correct password" })
      .expect(200);
  });

  it("does not expose terminal launch through the externally served API", async () => {
    const { app, openTerminal, origins } = await fixture();
    const agent = request.agent(app);
    const localOrigin = "http://127.0.0.1:4310";
    const challenge = await agent.post("/api/v1/auth/challenge").set("origin", localOrigin).send({ email: "claudio@example.test", password: "correct password" }).expect(200);
    await agent.post("/api/v1/auth/complete").set("origin", localOrigin).send({ challengeId: challenge.body.data.challengeId, code: totpAt("JBSWY3DPEHPK3PXP", Date.now()) }).expect(200);
    origins.add("https://swarm.example.test");

    const result = await agent.post("/api/v1/accounts/bot1/terminal").set("origin", "https://swarm.example.test").send({}).expect(404);

    expect(result.body).toEqual({ error: { code: "NOT_FOUND", message: "API route not found" } });
    expect(openTerminal).not.toHaveBeenCalled();
  });

  it("refreshes every connected account's usage", async () => {
    const { app, services } = await fixture();
    const agent = request.agent(app);
    const origin = "http://127.0.0.1:4310";
    const challenge = await agent.post("/api/v1/auth/challenge").set("origin", origin).send({ email: "claudio@example.test", password: "correct password" });
    await agent.post("/api/v1/auth/complete").set("origin", origin).send({ challengeId: challenge.body.data.challengeId, code: totpAt("JBSWY3DPEHPK3PXP", Date.now()) });

    await agent.post("/api/v1/accounts/rate-limits/refresh").set("origin", origin).send({}).expect(200);
    expect(services.refreshAllRateLimits).toHaveBeenCalledOnce();
  });

  it("forwards only valid explicit chat execution settings", async () => {
    const { app, services } = await fixture();
    const agent = request.agent(app);
    const origin = "http://127.0.0.1:4310";
    const challenge = await agent.post("/api/v1/auth/challenge").set("origin", origin).send({ email: "claudio@example.test", password: "correct password" });
    await agent.post("/api/v1/auth/complete").set("origin", origin).send({ challengeId: challenge.body.data.challengeId, code: totpAt("JBSWY3DPEHPK3PXP", Date.now()) });
    const settings = { model: "gpt-5.3-codex", effort: "high", serviceTier: "priority", permissionMode: "full_access" };

    await agent.post("/api/v1/accounts/bot1/threads/thread-1/turns").set("origin", origin).send({ text: "Run the release checks.", settings }).expect(200);
    await agent.post("/api/v1/accounts/bot1/threads/thread-1/turns").set("origin", origin).send({ text: "Run this.", settings: { permissionMode: "unsafe" } }).expect(400, { error: { code: "INVALID_REQUEST", message: "Invalid chat execution settings" } });

    expect(services.startTurn).toHaveBeenCalledWith("bot1", "thread-1", { text: "Run the release checks.", clientUserMessageId: undefined, settings });
  });

  it("explains an active Codex turn without falling back to a generic coordinator error", async () => {
    const { app, services } = await fixture();
    const agent = request.agent(app);
    const origin = "http://127.0.0.1:4310";
    const challenge = await agent.post("/api/v1/auth/challenge").set("origin", origin).send({ email: "claudio@example.test", password: "correct password" });
    await agent.post("/api/v1/auth/complete").set("origin", origin).send({ challengeId: challenge.body.data.challengeId, code: totpAt("JBSWY3DPEHPK3PXP", Date.now()) });
    (services.startTurn as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("Codex app-server RPC turn/start failed: a turn is already in progress"));

    await agent.post("/api/v1/accounts/bot1/threads/thread-1/turns").set("origin", origin).send({ text: "Continue." }).expect(409, {
      error: { code: "TURN_ACTIVE", message: "This chat is already working. Use Steer to guide it." },
    });

    (services.startTurn as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("Codex app-server RPC thread/resume failed: thread thread-1 already has an active writer"));
    await agent.post("/api/v1/accounts/bot1/threads/thread-1/turns").set("origin", origin).send({ text: "Follow up." }).expect(409, {
      error: { code: "TURN_ACTIVE", message: "This chat is already working. Use Steer to guide it." },
    });
  });

  it("returns recent chat history without cutting the first included turn", async () => {
    const { app, services } = await fixture();
    const items: TranscriptItem[] = Array.from({ length: 50 }, (_, index) => ({
      id: `item-${index}`, accountId: "bot1", threadId: "thread-1",
      turnId: `turn-${Math.floor(index / 4)}`, type: "agentMessage", status: "completed",
      createdAt: null, payload: { text: "Message" },
    }));
    vi.mocked(services.readTranscript).mockResolvedValue(items);
    const session = await services.sessions.createSession("claudio@example.test");
    const path = "/api/v1/accounts/bot1/threads/thread-1";
    const cookie = `swarm_session=${session}`;
    await request(app).get(`${path}?view=recent`).expect(401);
    await request(app).get(`${path}?view=recent`).set("Cookie", cookie).expect(200, {
      data: { items: items.slice(8), hasEarlier: true },
    });
    await request(app).get(path).set("Cookie", cookie).expect(200, { data: items });
  });

  it("validates and forwards a cross-account chat continuation", async () => {
    const { app, services } = await fixture();
    const agent = request.agent(app);
    const origin = "http://127.0.0.1:4310";
    const challenge = await agent.post("/api/v1/auth/challenge").set("origin", origin).send({ email: "claudio@example.test", password: "correct password" });
    await agent.post("/api/v1/auth/complete").set("origin", origin).send({ challengeId: challenge.body.data.challengeId, code: totpAt("JBSWY3DPEHPK3PXP", Date.now()) });

    const settings = { model: "gpt-5.6-terra", effort: "xhigh", serviceTier: "standard", permissionMode: "full_access" };
    await agent.post("/api/v1/accounts/bot1/threads/thread-1/move").set("origin", origin).send({ targetAccountId: "bot2", settings }).expect(200);
    await agent.post("/api/v1/accounts/bot1/threads/thread-1/move").set("origin", origin).send({ targetAccountId: "bot1" }).expect(400, { error: { code: "INVALID_REQUEST", message: "Choose a different known account" } });

    expect(services.moveThreadToAccount).toHaveBeenCalledWith("bot1", "thread-1", "bot2", settings);
  });

  it("validates and forwards a chat rename", async () => {
    const { app, services } = await fixture();
    const agent = request.agent(app);
    const origin = "http://127.0.0.1:4310";
    const challenge = await agent.post("/api/v1/auth/challenge").set("origin", origin).send({ email: "claudio@example.test", password: "correct password" });
    await agent.post("/api/v1/auth/complete").set("origin", origin).send({ challengeId: challenge.body.data.challengeId, code: totpAt("JBSWY3DPEHPK3PXP", Date.now()) });

    await agent.post("/api/v1/accounts/bot1/threads/thread-1/name").set("origin", origin).send({ name: "Graph plan review" }).expect(200);

    expect(services.renameThread).toHaveBeenCalledWith("bot1", "thread-1", "Graph plan review");
  });

  it("keeps health in the shared shape without operational secrets", async () => {
    const { app } = await fixture();
    const agent = request.agent(app);
    const challenge = await agent.post("/api/v1/auth/challenge").set("origin", "http://127.0.0.1:4310").send({ email: "claudio@example.test", password: "correct password" });
    await agent.post("/api/v1/auth/complete").set("origin", "http://127.0.0.1:4310").send({ challengeId: challenge.body.data.challengeId, code: totpAt("JBSWY3DPEHPK3PXP", Date.now()) });
    const result = await agent.get("/api/v1/health").expect(200);
    expect(result.body).toEqual({ data: health });
    expect(JSON.stringify(result.body)).not.toMatch(/secret|password|token|transcript/i);
  });

  it("consumes a challenge after any TOTP attempt and revokes a logged-out session", async () => {
    const { app } = await fixture();
    const agent = request.agent(app);
    const origin = "http://127.0.0.1:4310";
    const first = await agent.post("/api/v1/auth/challenge").set("origin", origin).send({ email: "claudio@example.test", password: "correct password" }).expect(200);

    await agent.post("/api/v1/auth/complete").set("origin", origin).send({ challengeId: first.body.data.challengeId, code: "000000" }).expect(401);
    await agent.post("/api/v1/auth/complete").set("origin", origin).send({ challengeId: first.body.data.challengeId, code: totpAt("JBSWY3DPEHPK3PXP", Date.now()) }).expect(401);

    const second = await agent.post("/api/v1/auth/challenge").set("origin", origin).send({ email: "claudio@example.test", password: "correct password" }).expect(200);
    const complete = await agent.post("/api/v1/auth/complete").set("origin", origin).send({ challengeId: second.body.data.challengeId, code: totpAt("JBSWY3DPEHPK3PXP", Date.now()) }).expect(200);
    const priorCookie = complete.headers["set-cookie"][0].split(";")[0];

    await agent.post("/api/v1/auth/logout").set("origin", origin).send({}).expect(200);
    await request(app).get("/api/v1/snapshot").set("cookie", priorCookie).expect(401);
  });

  it("reports a throttle after the fifth failed authentication code", async () => {
    const { app } = await fixture();
    const agent = request.agent(app);
    const origin = "http://127.0.0.1:4310";

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const challenge = await agent.post("/api/v1/auth/challenge").set("origin", origin).send({ email: "claudio@example.test", password: "correct password" }).expect(200);
      await agent.post("/api/v1/auth/complete").set("origin", origin).send({ challengeId: challenge.body.data.challengeId, code: "invalid" }).expect(401, { error: { code: "AUTH_INVALID", message: "Unable to sign in" } });
    }

    const challenge = await agent.post("/api/v1/auth/challenge").set("origin", origin).send({ email: "claudio@example.test", password: "correct password" }).expect(200);
    await agent.post("/api/v1/auth/complete").set("origin", origin).send({ challengeId: challenge.body.data.challengeId, code: "invalid" }).expect(429, { error: { code: "AUTH_THROTTLED", message: "Too many sign-in attempts" } });
  });

});
