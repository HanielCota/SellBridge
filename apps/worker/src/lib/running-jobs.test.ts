import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { createRunningJobs } from "./running-jobs.ts";

function fakeWorker(name: string) {
  return Object.assign(new EventEmitter(), { name });
}

describe("createRunningJobs", () => {
  it("lists a job that started and has not ended, with how long it has run", () => {
    let clock = 1_000;
    const runningJobs = createRunningJobs(() => clock);
    const worker = fakeWorker("stock-price-sync");
    runningJobs.track(worker);

    worker.emit("active", { id: "7", name: "sync" });
    clock = 26_000;

    expect(runningJobs.list()).toEqual([
      { queue: "stock-price-sync", job: "sync", jobId: "7", runningMilliseconds: 25_000 },
    ]);
  });

  it("forgets a job once it completes or fails", () => {
    const runningJobs = createRunningJobs(() => 0);
    const worker = fakeWorker("erp-stock");
    runningJobs.track(worker);

    worker.emit("active", { id: "1", name: "post-exits" });
    worker.emit("active", { id: "2", name: "check-supplier" });
    worker.emit("completed", { id: "1", name: "post-exits" });
    worker.emit("failed", { id: "2", name: "check-supplier" });

    expect(runningJobs.list()).toEqual([]);
  });

  it("keeps the same job id apart on different queues", () => {
    const runningJobs = createRunningJobs(() => 0);
    const stock = fakeWorker("stock-price-sync");
    const erp = fakeWorker("erp-stock");
    runningJobs.track(stock);
    runningJobs.track(erp);

    stock.emit("active", { id: "1", name: "sync" });
    erp.emit("active", { id: "1", name: "post-exits" });
    stock.emit("completed", { id: "1", name: "sync" });

    expect(runningJobs.list().map((job) => job.queue)).toEqual(["erp-stock"]);
  });
});
