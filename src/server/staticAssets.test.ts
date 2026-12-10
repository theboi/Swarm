import { describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import request from "supertest";

import { createDashboardRouter, staticAssetDirectory } from "./staticAssets.js";

describe("staticAssetDirectory", () => {
  it("serves nested appearance settings HTML before route fragment directories", async () => {
    const directory = await mkdtemp(join(tmpdir(), "swarm-settings-export-"));
    try {
      await mkdir(join(directory, "settings", "appearance"), { recursive: true });
      await writeFile(join(directory, "settings", "appearance.html"), "<h1>Appearance export</h1>");
      await writeFile(join(directory, "settings.html"), "<h1>Settings export</h1>");
      await writeFile(join(directory, "index.html"), "<h1>Root export</h1>");
      await writeFile(join(directory, "404.html"), "<h1>Eden is looking</h1>");
      const app = express().use(createDashboardRouter(directory));
      for (const path of ["/settings/appearance", "/settings/appearance/", "/settings/appearance?theme=light"]) {
        expect((await request(app).get(path).expect(200)).text).toBe("<h1>Appearance export</h1>");
      }
      expect((await request(app).get("/settings").expect(200)).text).toBe("<h1>Settings export</h1>");
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
  it("serves screen HTML before Next's adjacent fragment directories can redirect the URL", async () => {
    const directory = await mkdtemp(join(tmpdir(), "swarm-next-export-"));
    try {
      await mkdir(join(directory, "todos"));
      await writeFile(join(directory, "todos.html"), "<h1>Todos export</h1>");
      await writeFile(join(directory, "index.html"), "<h1>Root export</h1>");
      await writeFile(join(directory, "404.html"), "<h1>Eden is looking</h1>");
      const app = express().use(createDashboardRouter(directory));
      for (const path of ["/todos", "/todos/", "/todos?list=work"]) {
        const response = await request(app).get(path).expect(200);
        expect(response.text).toBe("<h1>Todos export</h1>");
        expect(response.headers.location).toBeUndefined();
      }
      expect((await request(app).get("/").expect(200)).text).toBe("<h1>Root export</h1>");
      const retired = await request(app).get("/queued-tasks").expect(404);
      expect(retired.text).toBe("<h1>Eden is looking</h1>");
      expect(retired.headers.location).toBeUndefined();
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it("finds the dashboard beside a compiled server regardless of process working directory", () => {
    expect(staticAssetDirectory("file:///opt/swarm/dist-server/server/index.js")).toBe("/opt/swarm/client/out");
  });
});
