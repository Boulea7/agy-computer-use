import vm from "node:vm";
import * as acorn from "acorn";
import type { ImageOutput, ReplExecutionResult } from "../types.js";
import { getDocTopic, listDocTopics } from "./docs-catalog.js";
import { redactSensitiveText } from "./safety.js";

const MAX_OUTPUT_CHARS = 60_000;
const TRANSFORM_CACHE_LIMIT = 64;
const transformCache = new Map<string, string>();

function collectPatternNames(pattern: acorn.Pattern | acorn.AssignmentPattern | acorn.RestElement, out: string[]): void {
  switch (pattern.type) {
    case "Identifier":
      out.push(pattern.name);
      break;
    case "ObjectPattern":
      for (const prop of pattern.properties) {
        if (prop.type === "RestElement") {
          collectPatternNames(prop.argument, out);
        } else {
          collectPatternNames(prop.value as acorn.Pattern, out);
        }
      }
      break;
    case "ArrayPattern":
      for (const el of pattern.elements) {
        if (el) collectPatternNames(el, out);
      }
      break;
    case "AssignmentPattern":
      collectPatternNames(pattern.left, out);
      break;
    case "RestElement":
      collectPatternNames(pattern.argument, out);
      break;
  }
}

export function transformReplCode(code: string): string {
  const cached = transformCache.get(code);
  if (cached !== undefined) {
    // Refresh insertion order for LRU eviction.
    transformCache.delete(code);
    transformCache.set(code, cached);
    return cached;
  }

  const ast = acorn.parse(code, {
    ecmaVersion: "latest",
    sourceType: "script",
    allowAwaitOutsideFunction: true,
    allowReturnOutsideFunction: true,
  }) as acorn.Program;

  const chunks: string[] = [];
  let cursor = 0;
  const body = ast.body;

  for (let i = 0; i < body.length; i += 1) {
    const stmt = body[i];
    const isLast = i === body.length - 1;
    chunks.push(code.slice(cursor, stmt.start));

    if (stmt.type === "VariableDeclaration") {
      const transformedParts: string[] = [];
      for (let dIdx = 0; dIdx < stmt.declarations.length; dIdx += 1) {
        const decl = stmt.declarations[dIdx];
        const names: string[] = [];
        collectPatternNames(decl.id, names);
        const patternSrc = code.slice(decl.id.start, decl.id.end);
        const initSrc = decl.init ? code.slice(decl.init.start, decl.init.end) : "undefined";
        const tmpName = `__agy_init_${stmt.start}_${dIdx}`;
        const assigns = names.map((n) => `${n}`).join(", ");
        transformedParts.push(
          `const ${tmpName} = (${initSrc}); { const ${patternSrc} = ${tmpName}; Object.assign(globalThis, { ${assigns} }); }`
        );
      }
      chunks.push(transformedParts.join("\n"));
    } else if (stmt.type === "FunctionDeclaration" && stmt.id) {
      const fnSrc = code.slice(stmt.start, stmt.end);
      chunks.push(`${fnSrc}\nglobalThis.${stmt.id.name} = ${stmt.id.name};`);
    } else if (stmt.type === "ClassDeclaration" && stmt.id) {
      const clsSrc = code.slice(stmt.start, stmt.end);
      chunks.push(`${clsSrc}\nglobalThis.${stmt.id.name} = ${stmt.id.name};`);
    } else if (isLast && stmt.type === "ExpressionStatement") {
      const exprSrc = code.slice(stmt.expression.start, stmt.expression.end);
      chunks.push(`return (${exprSrc});`);
    } else {
      chunks.push(code.slice(stmt.start, stmt.end));
    }
    cursor = stmt.end;
  }

  chunks.push(code.slice(cursor));
  const wrapped = `(async () => {\n${chunks.join("")}\n})()`;
  if (transformCache.size >= TRANSFORM_CACHE_LIMIT) {
    const oldest = transformCache.keys().next().value;
    if (oldest !== undefined) transformCache.delete(oldest);
  }
  transformCache.set(code, wrapped);
  return wrapped;
}

function formatReplValue(val: unknown): string {
  if (val === undefined) return "";
  if (typeof val === "string") return val;
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}

export interface ReplBuiltins {
  desktop: unknown;
  chrome: unknown;
  trace?: unknown;
  docs?: {
    list: () => string[];
    get: (topic?: string) => string;
  };
  help: (topic?: string) => string;
}

export class PersistentRepl {
  private context: vm.Context;
  private textBuffer: string[] = [];
  private imageBuffer: ImageOutput[] = [];
  private readonly builtins: ReplBuiltins;

  constructor(builtins: ReplBuiltins) {
    this.builtins = builtins;
    this.context = this.createFreshContext();
  }

  /** Append sanitized diagnostic or auto-emitted AX output to the current turn buffer. */
  emitText(chunk: string): void {
    const clean = redactSensitiveText(chunk);
    this.textBuffer.push(clean);
  }

  private createFreshContext(): vm.Context {
    const appendText = (chunk: string) => this.emitText(chunk);

    const appendImage = (img: ImageOutput | { base64: string; mimeType?: string; filepath?: string; label?: string }) => {
      if (!img || typeof img.base64 !== "string" || img.base64.length === 0) {
        throw new Error("emitImage requires an object with non-empty base64 string");
      }
      this.imageBuffer.push({
        base64: img.base64,
        mimeType: img.mimeType ?? "image/jpeg",
        filepath: img.filepath,
        label: img.label,
      });
    };

    const docsApi = this.builtins.docs ?? {
      list: listDocTopics,
      get: getDocTopic,
    };

    const sandbox: Record<string, unknown> = {
      desktop: this.builtins.desktop,
      chrome: this.builtins.chrome,
      trace: this.builtins.trace,
      docs: docsApi,
      help: this.builtins.help,
      sleep: (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.min(ms, 30_000)))),
      emitText: (value: unknown) => {
        appendText(typeof value === "string" ? value : formatReplValue(value));
      },
      emitImage: appendImage,
      display: appendImage,
      console: {
        log: (...args: unknown[]) => appendText(args.map(formatReplValue).join(" ")),
        info: (...args: unknown[]) => appendText(args.map(formatReplValue).join(" ")),
        warn: (...args: unknown[]) => appendText(`[warn] ${args.map(formatReplValue).join(" ")}`),
        error: (...args: unknown[]) => appendText(`[error] ${args.map(formatReplValue).join(" ")}`),
      },
      setTimeout,
      clearTimeout,
      URL,
      URLSearchParams,
      TextEncoder,
      TextDecoder,
    };

    return vm.createContext(sandbox);
  }

  reset(): void {
    this.textBuffer = [];
    this.imageBuffer = [];
    this.context = this.createFreshContext();
  }

  getBindingsSummary(): string[] {
    const reserved = new Set([
      "desktop",
      "chrome",
      "trace",
      "docs",
      "help",
      "sleep",
      "emitText",
      "emitImage",
      "display",
      "console",
      "setTimeout",
      "clearTimeout",
      "URL",
      "URLSearchParams",
      "TextEncoder",
      "TextDecoder",
    ]);
    return Object.keys(this.context).filter((k) => !reserved.has(k) && !k.startsWith("__agy_"));
  }

  async execute(code: string, timeoutMs = 30_000, autoEmitLastScreenshot = true): Promise<ReplExecutionResult> {
    const started = Date.now();
    this.textBuffer = [];
    this.imageBuffer = [];

    const clampedTimeout = Math.max(1_000, Math.min(timeoutMs, 120_000));
    const wrapped = transformReplCode(code);

    const execPromise = vm.runInContext(wrapped, this.context, {
      filename: "agy-cua-repl.js",
      timeout: Math.min(clampedTimeout, 15_000),
    }) as Promise<unknown>;

    let timer: NodeJS.Timeout | undefined;
    let lastValue: unknown;
    try {
      lastValue = await Promise.race([
        execPromise,
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`REPL execution timed out after ${clampedTimeout}ms`));
          }, clampedTimeout);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }

    if (
      autoEmitLastScreenshot &&
      this.imageBuffer.length === 0 &&
      lastValue &&
      typeof lastValue === "object" &&
      "base64" in lastValue &&
      typeof (lastValue as { base64?: unknown }).base64 === "string"
    ) {
      const imgObj = lastValue as { base64: string; mimeType?: string; filepath?: string };
      this.imageBuffer.push({
        base64: imgObj.base64,
        mimeType: imgObj.mimeType ?? "image/jpeg",
        filepath: imgObj.filepath,
      });
    }

    // Strip huge base64 strings from textual JSON serialization when already attached as an image block.
    const sanitizedReturn = stripBase64ForText(lastValue);
    const formattedReturn = formatReplValue(sanitizedReturn);
    if (formattedReturn) {
      this.textBuffer.push(`=> ${redactSensitiveText(formattedReturn)}`);
    }

    let combined = this.textBuffer.join("\n");
    if (combined.length > MAX_OUTPUT_CHARS) {
      combined = `${combined.slice(0, MAX_OUTPUT_CHARS)}\n... [truncated ${combined.length - MAX_OUTPUT_CHARS} chars]`;
    }

    return {
      text: combined || "(ok)",
      images: [...this.imageBuffer],
      lastValue: sanitizedReturn,
      elapsedMs: Date.now() - started,
    };
  }
}

function stripBase64ForText(value: unknown, depth = 0): unknown {
  if (depth > 6 || value == null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripBase64ForText(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === "base64" && typeof v === "string" && v.length > 200) {
      out[k] = `<attached image: ${v.length} base64 chars>`;
    } else {
      out[k] = stripBase64ForText(v, depth + 1);
    }
  }
  return out;
}
