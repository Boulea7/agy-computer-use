import assert from "node:assert/strict";
import test from "node:test";
import { PersistentRepl } from "../src/core/repl.js";

function createTestRepl() {
  return new PersistentRepl({
    desktop: { ping: async () => "pong" },
    chrome: { ping: async () => "chrome-pong" },
    help: () => "help-text",
  });
}

test("PersistentRepl persists const/let/destructuring/functions and supports redeclaration", async () => {
  const repl = createTestRepl();

  const r1 = await repl.execute(`
    const base = 10;
    let { a, b: renamed } = { a: 5, b: 7 };
    async function compute(extra) {
      const d = await desktop.ping();
      return d + ":" + (base + a + renamed + extra);
    }
    await compute(3)
  `);
  assert.equal(r1.lastValue, "pong:25");

  // Redeclare `base` referencing previous `base` (must not hit TDZ or "already declared").
  const r2 = await repl.execute(`
    const base = base * 2;
    await compute(1)
  `);
  assert.equal(r2.lastValue, "pong:33");
  assert.ok(repl.getBindingsSummary().includes("base"));
  assert.ok(repl.getBindingsSummary().includes("compute"));
});

test("PersistentRepl captures emitText, console.log, and image outputs while stripping raw base64", async () => {
  const repl = createTestRepl();
  const fakeBase64 = "A".repeat(400);

  const res = await repl.execute(`
    console.log("step one");
    emitText("step two");
    emitImage({ base64: "${fakeBase64}", mimeType: "image/jpeg", filepath: "/tmp/test.jpg" });
    ({ ok: true, base64: "${fakeBase64}" })
  `);

  assert.equal(res.images.length, 1);
  assert.equal(res.images[0].base64, fakeBase64);
  assert.match(res.text, /step one/);
  assert.match(res.text, /step two/);
  assert.match(res.text, /<attached image: 400 base64 chars>/);
  assert.doesNotMatch(res.text, /A{100}/);
});

test("PersistentRepl enforces timeout and resets cleanly", async () => {
  const repl = createTestRepl();
  await repl.execute("const keepMe = 123;");
  assert.ok(repl.getBindingsSummary().includes("keepMe"));

  await assert.rejects(
    () => repl.execute("await sleep(5000);", 1000),
    /timed out/
  );

  repl.reset();
  assert.equal(repl.getBindingsSummary().length, 0);
});
