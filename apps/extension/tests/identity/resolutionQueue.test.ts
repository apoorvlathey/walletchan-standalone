import assert from "node:assert/strict";
import test from "node:test";
import { createIdentityQueue } from "../../src/chrome/identity/resolutionQueue";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
test("identity queue shares surfaces, prioritizes active demand, and drops abandoned work", async () => {
  const queue = createIdentityQueue<string>(1);
  const started: string[] = [];
  const done: string[] = [];
  const releases: Array<() => void> = [];
  let complete!: (value: string) => void;
  const run = (key: string) => async (progress: (value: string) => void) => {
    started.push(key);
    progress(`${key}-name`);
    return new Promise<string>((resolve) => { complete = resolve; });
  };
  const listener = (owner: string) => ({ progress: (v: string) => done.push(`${owner}:${v}`), result: (v: string) => done.push(`${owner}:${v}`), error: () => assert.fail("unexpected failure") });
  queue.subscribe("inactive", 1, run("inactive"), listener("picker"));
  queue.subscribe("active", 0, run("active"), listener("home"));
  const release = queue.subscribe("abandoned", 1, run("abandoned"), listener("closed"));
  release();
  await tick();
  assert.deepEqual(started, ["active"]);
  releases.push(queue.subscribe("active", 0, run("duplicate"), listener("popup")));
  assert.ok(done.includes("popup:active-name"));
  complete("avatar");
  await tick();
  assert.deepEqual(started, ["active", "inactive"]);
  assert.ok(done.includes("home:avatar") && done.includes("popup:avatar"));
  complete("inactive-avatar");
  await tick();
  assert.equal(started.includes("abandoned"), false);
  releases.forEach((release) => release());
});

test("running work can stop avatar follow-ups after the last surface disconnects", async () => {
  const queue = createIdentityQueue<string>();
  let needed!: () => boolean;
  let finish!: (value: string) => void;
  const release = queue.subscribe("one", 0, async (_progress, isNeeded) => {
    needed = isNeeded;
    return new Promise<string>((resolve) => { finish = resolve; });
  }, { result: () => assert.fail("disconnected result"), progress() {}, error() {} });
  await tick();
  assert.equal(needed(), true);
  release();
  assert.equal(needed(), false);
  finish("done");
  await tick();
});
