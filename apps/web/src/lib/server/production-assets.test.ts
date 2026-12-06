import { mkdtemp, mkdir, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { productionStaticFiles, retainAssets } from "./production-assets";

const renameRefusals = vi.hoisted(() => ({ remaining: 0 }));
vi.mock(import("node:fs/promises"), async (importOriginal) => {
  const original = await importOriginal();
  async function rename(...args: Parameters<typeof original.rename>): Promise<void> {
    if (renameRefusals.remaining > 0) {
      renameRefusals.remaining -= 1;
      throw Object.assign(
        new Error(`EPERM: operation not permitted, rename '${String(args[0])}'`),
        {
          code: "EPERM",
        },
      );
    }
    await original.rename(...args);
  }
  return { ...original, rename };
});

const directories: string[] = [];
afterEach(async () => {
  renameRefusals.remaining = 0;
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function release(files: Record<string, string>): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "sellbridge-assets-"));
  directories.push(directory);
  await mkdir(join(directory, "assets"));
  for (const [name, contents] of Object.entries(files))
    await writeFile(join(directory, "assets", name), contents);
  return directory;
}

describe("production assets across rolling deploys", () => {
  it("serves modules from the previous release after its container is removed", async () => {
    const previous = await release({
      "old-111.js": 'import "./shared-111.js";',
      "shared-111.js": "export const value = 1;",
    });
    const current = await release({ "new-222.js": "export const value = 2;" });
    const archive = await release({});
    await retainAssets(previous, archive);
    await rm(previous, { recursive: true });
    await retainAssets(current, archive);
    const middleware = productionStaticFiles(current, archive);
    const next = vi.fn<() => Response>(() => new Response("SSR HTML"));
    for (const filename of ["old-111.js", "shared-111.js", "new-222.js"]) {
      const response = await middleware(
        new Request(`https://app.example/assets/${filename}`),
        next,
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
      expect(response.headers.get("cache-control")).toContain("immutable");
      expect(await response.text()).toMatch(/import|export/);
    }
    expect(next).not.toHaveBeenCalled();
  });

  it("publishes atomically and preserves existing files when two containers start together", async () => {
    const current = await release({ "same-111.js": "complete module" });
    const archive = await release({ "same-111.js": "existing immutable module" });
    await Promise.all([retainAssets(current, archive), retainAssets(current, archive)]);
    expect(await readFile(join(archive, "assets", "same-111.js"), "utf8")).toBe(
      "existing immutable module",
    );
    expect(await readdir(join(archive, "assets"))).toEqual(["same-111.js"]);
  });

  it("records the release when Windows briefly refuses the rename onto a file another container is replacing", async () => {
    const current = await release({ "same-111.js": "complete module" });
    const archive = await release({});
    renameRefusals.remaining = 2;

    await retainAssets(current, archive);

    expect(renameRefusals.remaining).toBe(0);
    const manifests = await readdir(join(archive, "releases"));
    expect(manifests.filter((name) => name.endsWith(".json"))).toHaveLength(1);
    expect(manifests.filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("never returns an SSR page for a missing asset or exposes unrelated archived files", async () => {
    const current = await release({});
    const archive = await release({});
    await writeFile(join(archive, "private.txt"), "not public");
    const middleware = productionStaticFiles(current, archive);
    const next = vi.fn<() => Response>(() => new Response("SSR HTML"));
    const missing = await middleware(new Request("https://app.example/assets/missing.js"), next);
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).toBe("no-store");
    expect(await missing.text()).toBe("Asset not found");
    expect(next).not.toHaveBeenCalled();
    const unrelated = await middleware(new Request("https://app.example/private.txt"), next);
    expect(await unrelated.text()).toBe("SSR HTML");
  });
});

const DAY_IN_MS = 24 * 60 * 60 * 1000;

async function deploy(archive: string, files: string[], at: Date): Promise<void> {
  const build = await release(Object.fromEntries(files.map((name) => [name, name])));
  await retainAssets(build, archive, at);
}

async function archived(archive: string): Promise<string[]> {
  return (await readdir(join(archive, "assets"))).toSorted();
}

// Real disk I/O across several deploys is slow on a busy Windows machine.
describe("cleanup of old archived assets", { timeout: 30_000 }, () => {
  const start = Date.now();
  const day = (offset: number) => new Date(start + offset * DAY_IN_MS);

  it("never deletes the current and previous release, and drops releases retired over a week ago", async () => {
    const archive = await release({});
    await deploy(archive, ["shared-1.js", "first-1.js"], day(0));
    await deploy(archive, ["shared-1.js", "second-2.js"], day(10));
    await deploy(archive, ["shared-1.js", "third-3.js"], day(40));

    expect(await archived(archive)).toEqual(["second-2.js", "shared-1.js", "third-3.js"]);
  });

  it("keeps every release that was still live during the last seven days", async () => {
    const archive = await release({});
    await deploy(archive, ["a-1.js"], day(0));
    await deploy(archive, ["b-2.js"], day(20));
    await deploy(archive, ["c-3.js"], day(25));
    await deploy(archive, ["d-4.js"], day(28));

    expect(await archived(archive)).toEqual(["b-2.js", "c-3.js", "d-4.js"]);
  });

  it("deletes nothing until a full week of releases has been recorded", async () => {
    const archive = await release({ "legacy-0.js": "from before the cleanup existed" });
    await utimes(join(archive, "assets", "legacy-0.js"), day(-30), day(-30));
    await deploy(archive, ["a-1.js"], day(0));
    await deploy(archive, ["b-2.js"], day(3));

    expect(await archived(archive)).toEqual(["a-1.js", "b-2.js", "legacy-0.js"]);

    await deploy(archive, ["c-3.js"], day(8));

    expect(await archived(archive)).toEqual(["a-1.js", "b-2.js", "c-3.js"]);
  });

  it("keeps an archived file written within the last week even if no release lists it", async () => {
    const archive = await release({});
    await deploy(archive, ["a-1.js"], day(0));
    await deploy(archive, ["b-2.js"], day(9));
    await writeFile(join(archive, "assets", "fresh-9.js"), "written moments ago");
    await utimes(join(archive, "assets", "fresh-9.js"), day(20), day(20));
    await deploy(archive, ["c-3.js"], day(20));

    expect(await archived(archive)).toEqual(["b-2.js", "c-3.js", "fresh-9.js"]);
  });

  it("deletes nothing and still starts when a release record is unreadable", async () => {
    const archive = await release({});
    await deploy(archive, ["a-1.js"], day(0));
    await deploy(archive, ["b-2.js"], day(10));
    await writeFile(join(archive, "releases", "broken.json"), "{ not json");
    await deploy(archive, ["c-3.js"], day(40));

    expect(await archived(archive)).toEqual(["a-1.js", "b-2.js", "c-3.js"]);
  });
});
