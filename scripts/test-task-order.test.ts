import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function readTurboTasks(): Record<string, unknown> {
  const text = readFileSync(new URL("../turbo.json", import.meta.url), "utf8");
  const withoutComments = text
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
  const config: unknown = JSON.parse(withoutComments);
  if (typeof config !== "object" || config === null || !("tasks" in config)) {
    throw new Error("turbo.json has no tasks");
  }
  const { tasks } = config;
  if (typeof tasks !== "object" || tasks === null) {
    throw new Error("turbo.json tasks is not an object");
  }
  return { ...tasks };
}

function dependenciesOf(tasks: Record<string, unknown>, name: string): string[] {
  const task = tasks[name];
  if (typeof task !== "object" || task === null || !("dependsOn" in task)) {
    return [];
  }
  const { dependsOn } = task;
  if (!Array.isArray(dependsOn)) {
    return [];
  }
  return dependsOn.filter((entry): entry is string => typeof entry === "string");
}

describe("test task order", () => {
  it("runs the worker tests only after the web tests leave the shared test database", () => {
    const tasks = readTurboTasks();

    const workerDependencies = dependenciesOf(tasks, "@sellbridge/worker#test");

    expect(workerDependencies).toContain("@sellbridge/web#test");
    expect(workerDependencies).toEqual(expect.arrayContaining(dependenciesOf(tasks, "test")));
  });
});
