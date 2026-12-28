import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ProjectThread } from "@agentforge/common/types";
import { initBroadcast, resetBroadcast } from "../api/broadcast.ts";
import { closeDb, initDb, projectStmts, threadStmts } from "../db/index.ts";
import { fileArtifacts, threadArtifacts } from "./fileArtifacts.ts";
import { ThreadService } from "./ThreadService.ts";

vi.mock("./GitWatcher.ts", () => ({
  gitWatcher: { unwatchThread: () => undefined, watchThread: () => undefined },
}));

const service = new ThreadService(() => undefined, "/nonexistent/system");
const input = {
  agentType: "codex",
  mode: "local",
  planMode: false,
  projectId: "example",
  prompt: "",
} as const;
let dir: string;
let cwd: string;
let thread: ProjectThread;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "af-artifact-"));
  cwd = join(dir, "example");
  initDb(dir);
  await Promise.all(
    ["example", "other"].map(async (id) => {
      const localPath = join(dir, id);
      await mkdir(localPath);
      projectStmts.insert.run({
        id,
        localPath,
        name: id,
        repoUrl: "",
        baseBranch: "main",
        createdAt: 1,
      });
    }),
  );
  thread = await service.create({ ...input, title: "Research" });
});

afterEach(async () => {
  resetBroadcast();
  closeDb();
  await rm(dir, { force: true, recursive: true });
});

test("publishes stable per-author file revisions, retains original bytes and scopes them to the project", async () => {
  const sink = vi.fn();
  initBroadcast(sink);
  await mkdir(join(cwd, "reports"));
  const path = "reports/test results.md";
  const source = join(cwd, path);
  await writeFile(source, "# First\n");
  const first = await fileArtifacts.publish(thread.id, path);
  expect(first).toMatchObject({
    kind: "file",
    path,
    author: "Research",
    title: "test results.md",
    mimeType: "text/markdown",
    size: 8,
    revision: 1,
  });
  expect(sink).toHaveBeenCalledExactlyOnceWith({ type: "artifact-updated", artifact: first });
  expect(await fileArtifacts.publish(thread.id, "./" + path)).toEqual(first);
  expect(sink).toHaveBeenCalledTimes(1);
  await writeFile(source, "# Second\n");
  const [next, duplicate] = await Promise.all([
    fileArtifacts.publish(thread.id, path),
    fileArtifacts.publish(thread.id, path),
  ]);
  expect(next).toMatchObject({ id: first.id, revision: 2 });
  expect(duplicate).toEqual(next);
  expect(sink).toHaveBeenCalledTimes(2);
  expect(threadArtifacts(thread.id)).toEqual([next]);
  const another = await service.create(input);
  const independent = await fileArtifacts.publish(another.id, path);
  expect(independent.id).not.toBe(first.id);
  expect(independent.revision).toBe(1);
  await rm(source);
  await service.archive(thread.id);
  await expect(fileArtifacts.publish(thread.id, path)).rejects.toThrow("live project thread");
  await service.delete(thread.id);
  closeDb();
  initDb(dir);
  expect(fileArtifacts.list("example")).toEqual(expect.arrayContaining([next, independent]));
  expect(fileArtifacts.list("other")).toEqual([]);
  const read = (revision?: number) =>
    Buffer.from(fileArtifacts.read("example", first.id, revision).bytes).toString();
  expect(read(1)).toBe("# First\n");
  expect(read()).toBe("# Second\n");
  expect(() => read(0)).toThrow("Invalid revision");
  expect(() => read(3)).toThrow("not found");
  expect(() => fileArtifacts.read("other", first.id)).toThrow("not found");
  projectStmts.delete.run("example");
  expect(() => read()).toThrow("not found");
});

test("limits publication to regular files within a live writable checkout", async () => {
  await writeFile(join(dir, "secret"), "outside");
  await symlink(join(dir, "secret"), join(cwd, "link"));
  await symlink(dir, join(cwd, "directory"), "dir");
  await mkdir(join(cwd, "folder"));
  await writeFile(join(cwd, "large"), "");
  await truncate(join(cwd, "large"), 25 * 1024 * 1024 + 1);
  const rejected = [
    "",
    join(dir, "secret"),
    "../secret",
    "..\\secret",
    "folder/../../secret",
    "C:\\secret",
    ".git/config",
    ".agentforge/servers",
    "link",
    "directory/secret",
    "folder",
    "large",
  ];
  await Promise.all(
    rejected.map((path) => expect(fileArtifacts.publish(thread.id, path)).rejects.toThrow()),
  );
  await writeFile(join(cwd, "text"), "hello");
  const plan = await service.create({ ...input, planMode: true, agentType: "claude-code" });
  await expect(fileArtifacts.publish(plan.id, "text")).rejects.toThrow("Plan mode");
  expect(threadStmts.get(thread.id)?.status).toBe("idle");
  expect(fileArtifacts.list("example")).toEqual([]);
});

test("uses content for raster previews and handles binary, empty and active source without executing it", async () => {
  const cases = [
    ["photo", Buffer.from("89504e470d0a1a0a", "hex"), "image/png"],
    ["bytes.png", Buffer.from([0, 1, 255]), "application/octet-stream"],
    ["misleading.jpg", Buffer.from("hello"), "text/plain"],
    ["empty.txt", Buffer.alloc(0), "text/plain"],
    ["page.html", Buffer.from("<script>throw 1</script>"), "text/plain"],
    ["icon.svg", Buffer.from("<svg onload='alert(1)'/>"), "text/plain"],
  ] as const;
  await Promise.all(
    cases.map(async ([path, bytes, mimeType]) => {
      await writeFile(join(cwd, path), bytes);
      const file = await fileArtifacts.publish(thread.id, path);
      expect(file.mimeType).toBe(mimeType);
      expect(Buffer.from(fileArtifacts.read("example", file.id).bytes)).toEqual(bytes);
    }),
  );
});
