#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const entryTs = path.join(repoRoot, "src", "ui", "control-deck-app.ts");
const templateHtmlPath = path.join(repoRoot, "src", "ui", "control-deck.html");
const outDir = path.join(repoRoot, "dist", "ui");
const outHtmlPath = path.join(outDir, "control-deck.html");

const result = await build({
  entryPoints: [entryTs],
  bundle: true,
  minify: true,
  format: "esm",
  target: ["es2022"],
  write: false,
});

const jsCode = result.outputFiles[0]?.text;
if (!jsCode) {
  throw new Error("esbuild produced empty output for control-deck-app.ts");
}

const templateHtml = fs.readFileSync(templateHtmlPath, "utf8");
if (!templateHtml.includes("__INLINE_SCRIPT__")) {
  throw new Error(`Missing __INLINE_SCRIPT__ placeholder in ${templateHtmlPath}`);
}

const safeJs = jsCode.replace(/<\/script/gi, "<\\/script");
const finalHtml = templateHtml.replace("__INLINE_SCRIPT__", () => safeJs);
const bytes = Buffer.byteLength(finalHtml, "utf8");
if (bytes > 9 * 1024 * 1024) {
  throw new Error(`Bundled MCP App HTML (${bytes} bytes) approaches the 10 MiB host limit.`);
}

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outHtmlPath, finalHtml, "utf8");
console.log(`Built Control Deck MCP App UI -> ${outHtmlPath} (${(bytes / 1024).toFixed(1)} KiB)`);
