import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { closeDb, initDb, projectStmts } from "../db/index.ts";
import { ProjectService } from "../services/ProjectService.ts";
import { ThreadService } from "../services/ThreadService.ts";
import { createHandlers, type ServerControl } from "./handlers.ts";

vi.mock("../services/GlobalConfigService.ts", () => ({
  globalConfig: { getPat: () => null },
}));

const broadcast = () => undefined;

test("a project can override a Linear team default with all teams and restore inheritance", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "agentforge-settings-"));
  try {
    initDb(dataDir);
    projectStmts.insert.run({
      id: "project",
      name: "Example",
      baseBranch: "main",
      localPath: dataDir,
      repoUrl: "",
      createdAt: 0,
    });
    const handlers = createHandlers({
      projects: new ProjectService(broadcast),
      threads: new ThreadService(broadcast, "/nonexistent/system"),
      // Nothing here reaches the server's own methods.
      server: {} as ServerControl,
    });

    handlers["integrations.saveConfig"]("linear", { teamId: "app-team" }, null);
    expect(handlers["integrations.getConfig"]("linear", "project")).toMatchObject({
      teamId: "app-team",
      overrides: [],
    });

    handlers["integrations.saveConfig"]("linear", { teamId: "" }, "project");
    expect(handlers["integrations.getConfig"]("linear", "project")).toMatchObject({
      teamId: "",
      overrides: ["teamId"],
    });
    expect(handlers["integrations.getConfig"]("linear", null)).toMatchObject({
      teamId: "app-team",
    });

    handlers["integrations.deleteConfig"]("linear", "project");
    expect(handlers["integrations.getConfig"]("linear", "project")).toMatchObject({
      teamId: "app-team",
      overrides: [],
    });
  } finally {
    closeDb();
    rmSync(dataDir, { force: true, recursive: true });
  }
});
