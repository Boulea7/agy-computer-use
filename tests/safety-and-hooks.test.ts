import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { IpcControlServer } from "../src/core/ipc-control.js";
import { persistScreenshot } from "../src/core/screenshots.js";
import {
  redactSensitiveText,
  redactUrlSecrets,
  validateBrowserUrl,
  validateUploadFilePaths,
} from "../src/core/safety.js";

function runHookScript(scriptPath: string, env: NodeJS.ProcessEnv, stdinPayload?: string): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn("bash", [scriptPath], { env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d.toString("utf8"); });
    child.stderr.on("data", (d) => { stderr += d.toString("utf8"); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) reject(new Error(`Hook exited ${code}: ${stderr}`));
      else resolve({ code, stdout });
    });
    if (stdinPayload !== undefined) {
      child.stdin.write(stdinPayload);
    }
    child.stdin.end();
  });
}

test("validateBrowserUrl allows http/https and blocks browser internal & sensitive system schemes", () => {
  assert.equal(validateBrowserUrl("https://github.com/Boulea7").ok, true);
  assert.equal(validateBrowserUrl("http://localhost:3000/test").ok, true);

  for (const blocked of [
    "chrome://settings",
    "chrome-extension://abcdef/popup.html",
    "devtools://devtools/bundled/inspector.html",
    "javascript:alert(1)",
    "file:///System/Library/CoreServices/Finder.app",
  ]) {
    assert.equal(validateBrowserUrl(blocked).ok, false, `Expected blocked: ${blocked}`);
  }
});

test("redactSensitiveText masks bearer tokens and credentials", () => {
  const input = "Authorization: Bearer abcdef1234567890xyz cookie=secret_session_value_123456";
  const redacted = redactSensitiveText(input);
  assert.doesNotMatch(redacted, /abcdef1234567890xyz/);
  assert.doesNotMatch(redacted, /secret_session_value_123456/);
  assert.match(redacted, /\[REDACTED\]/);

  const redactedUrl = redactUrlSecrets("https://api.example.com/v1/ping?token=supersecret&ok=1&api_key=abc");
  assert.doesNotMatch(redactedUrl, /supersecret/);
  assert.doesNotMatch(redactedUrl, /=abc/);
  assert.match(redactedUrl, /ok=1/);
});

test("validateUploadFilePaths permits regular workspace files and blocks credential/OS paths", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cua-upload-test-"));
  const okFile = path.join(tmpDir, "sample.txt");
  fs.writeFileSync(okFile, "hello");

  try {
    const okRes = validateUploadFilePaths([okFile]);
    assert.equal(okRes.ok, true);

    assert.equal(validateUploadFilePaths([]).ok, false);
    assert.equal(validateUploadFilePaths([path.join(tmpDir, "missing.txt")]).ok, false);
    assert.equal(validateUploadFilePaths(["/etc/hosts"]).ok, false);

    const fakeSensitiveDir = path.join(tmpDir, ".ssh");
    fs.mkdirSync(fakeSensitiveDir);
    const fakeKey = path.join(fakeSensitiveDir, "id_ed25519");
    fs.writeFileSync(fakeKey, "dummy");
    assert.equal(validateUploadFilePaths([fakeKey]).ok, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("persistScreenshot writes 0600 JPEG files and prunes older screenshots beyond maxFiles", async () => {
  const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cua-shots-"));
  const prevCache = process.env.AGY_CUA_CACHE_DIR;
  process.env.AGY_CUA_CACHE_DIR = tmpCache;

  try {
    const b64 = Buffer.from("fake-jpeg-data").toString("base64");
    const paths: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      paths.push(persistScreenshot("test", b64, 3));
      await new Promise((r) => setTimeout(r, 8));
    }
    const dir = path.join(tmpCache, "screenshots");
    const remaining = fs.readdirSync(dir).filter((f) => f.endsWith(".jpg"));
    assert.equal(remaining.length, 3);
    assert.equal(fs.statSync(paths[4]).mode & 0o777, 0o600);
  } finally {
    if (prevCache === undefined) delete process.env.AGY_CUA_CACHE_DIR;
    else process.env.AGY_CUA_CACHE_DIR = prevCache;
    fs.rmSync(tmpCache, { recursive: true, force: true });
  }
});

test("plugin.json, hooks.json, and manifest.json conform to strict schema", () => {
  const root = path.resolve(import.meta.dirname, "..", "..");
  const pluginJson = JSON.parse(
    fs.readFileSync(path.join(root, "antigravity-plugin", "plugin.json"), "utf8")
  ) as Record<string, unknown>;

  const allowedKeys = new Set([
    "$schema",
    "name",
    "displayName",
    "description",
    "version",
    "license",
    "author",
    "homepage",
    "repository",
    "keywords",
    "logo",
    "suggestedPrompts",
    "disabled",
  ]);
  for (const key of Object.keys(pluginJson)) {
    assert.ok(allowedKeys.has(key), `Unexpected top-level field in plugin.json: ${key}`);
  }
  assert.equal(typeof pluginJson.repository, "string");
  assert.ok(Array.isArray(pluginJson.suggestedPrompts) && pluginJson.suggestedPrompts.length <= 3);

  const mcpJson = JSON.parse(
    fs.readFileSync(path.join(root, "antigravity-plugin", "mcp_config.json"), "utf8")
  ) as { mcpServers: { agy_cua: { tools?: Record<string, { eager?: boolean }> } } };
  assert.equal(mcpJson.mcpServers.agy_cua.tools?.cua_exec?.eager, true);
  assert.equal(mcpJson.mcpServers.agy_cua.tools?.cua_status?.eager, true);

  const hooksJson = JSON.parse(
    fs.readFileSync(path.join(root, "antigravity-plugin", "hooks.json"), "utf8")
  ) as Record<string, unknown>;
  assert.ok("agy-cua-turn-cleanup" in hooksJson);

  const manifest = JSON.parse(
    fs.readFileSync(path.join(root, "packages", "chrome-extension", "manifest.json"), "utf8")
  ) as { manifest_version: number; permissions: string[] };
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes("debugger"));
});

test("on-stop.sh sends end_turn over Unix IPC socket and returns {}", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cua-hook-test-"));
  const prevConfigDir = process.env.AGY_CUA_CONFIG_DIR;
  process.env.AGY_CUA_CONFIG_DIR = tmpDir;

  let receivedAction = "";
  const ipc = new IpcControlServer(async ({ action }) => {
    receivedAction = action;
    return { ok: true };
  });
  await ipc.start();

  try {
    const root = path.resolve(import.meta.dirname, "..", "..");
    const scriptPath = path.join(root, "antigravity-plugin", "hooks", "on-stop.sh");
    const { stdout } = await runHookScript(
      scriptPath,
      { ...process.env, AGY_CUA_CONFIG_DIR: tmpDir },
      '{"hookEventName":"Stop"}\n'
    );
    assert.equal(stdout.trim(), "{}");
    assert.equal(receivedAction, "end_turn");
  } finally {
    await ipc.stop();
    if (prevConfigDir === undefined) delete process.env.AGY_CUA_CONFIG_DIR;
    else process.env.AGY_CUA_CONFIG_DIR = prevConfigDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
