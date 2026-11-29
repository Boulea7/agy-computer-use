import type { RefTarget } from "../types.js";
import { parseCdpKeyChord, parseCdpModifiers } from "./keys.js";

export interface TabAxContext {
  tabId: number;
  getRefs: () => Map<string, RefTarget>;
  sendCdp: <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>;
  tracked: <T>(action: string, target: string | undefined, fn: () => Promise<T>) => Promise<T>;
  assertWritable: () => void;
  resolveDomBoxCenter: (ref: string) => Promise<{ cx: number; cy: number; target: RefTarget }>;
  adaptiveSettle: (explicitMs?: number) => Promise<void>;
  takeAxSnapshot: (opts?: {
    disableDiff?: boolean;
    disableDiffing?: boolean;
    interactiveOnly?: boolean;
    query?: string;
    includeScreenshot?: boolean;
    annotate?: boolean;
  }) => Promise<{
    snapshotId: string;
    title: string;
    url: string;
    text: string;
    isDiff: boolean;
    screenshot?: unknown;
    injectionWarnings?: string[];
  }>;
  captureScreenshot: (opts?: {
    fullPage?: boolean;
    quality?: number;
    annotate?: boolean;
    emit?: boolean;
  }) => Promise<unknown>;
  onEmitText?: (text: string) => void;
}

/**
 * Builds the Codex-aligned `tab.ax.*` interaction and incremental snapshot namespace.
 */
export function createTabAxApi(ctx: TabAxContext) {
  const snapshot = (
    opts: {
      disableDiff?: boolean;
      disableDiffing?: boolean;
      interactiveOnly?: boolean;
      query?: string;
      includeScreenshot?: boolean;
      annotate?: boolean;
    } = {}
  ) => ctx.takeAxSnapshot(opts);

  const click = async (
    ref: string,
    opts: {
      button?: "left" | "right" | "middle";
      clickCount?: number;
      key?: string;
      duration?: number;
      settleMs?: number;
    } = {}
  ) =>
    ctx.tracked("ax.click", ref, async () => {
      ctx.assertWritable();
      const refs = ctx.getRefs();
      const cachedTarget = refs.get(ref);
      let resolvedRef = ref;
      let healedFrom: string | undefined;
      let center: { cx: number; cy: number };

      try {
        const box = await ctx.resolveDomBoxCenter(ref);
        center = { cx: box.cx, cy: box.cy };
      } catch (err) {
        // Single-retry stale-ref self-healing when the DOM node was replaced with matching role + name.
        if (cachedTarget && cachedTarget.name) {
          await ctx.takeAxSnapshot({ disableDiff: true });
          const candidates = [...ctx.getRefs().values()].filter(
            (t) =>
              t.role === cachedTarget.role &&
              t.name === cachedTarget.name &&
              t.backendDOMNodeId !== undefined
          );
          if (candidates.length === 1) {
            resolvedRef = candidates[0].ref;
            healedFrom = ref;
            const box = await ctx.resolveDomBoxCenter(resolvedRef);
            center = { cx: box.cx, cy: box.cy };
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }

      const button = opts.button ?? "left";
      const clickCount = opts.clickCount ?? 1;
      const modifiers = parseCdpModifiers(opts.key);
      const holdMs =
        typeof opts.duration === "number" && opts.duration > 0
          ? Math.min(Math.round(opts.duration * 1000), 30_000)
          : 0;

      await ctx.sendCdp("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: center.cx,
        y: center.cy,
        modifiers,
      });
      for (let i = 1; i <= clickCount; i += 1) {
        await ctx.sendCdp("Input.dispatchMouseEvent", {
          type: "mousePressed",
          x: center.cx,
          y: center.cy,
          button,
          clickCount: i,
          modifiers,
        });
        if (holdMs > 0) {
          await new Promise((r) => setTimeout(r, holdMs));
        }
        await ctx.sendCdp("Input.dispatchMouseEvent", {
          type: "mouseReleased",
          x: center.cx,
          y: center.cy,
          button,
          clickCount: i,
          modifiers,
        });
      }

      await ctx.adaptiveSettle(opts.settleMs);
      return healedFrom
        ? { clicked: resolvedRef, healedFrom, x: Math.round(center.cx), y: Math.round(center.cy) }
        : { clicked: resolvedRef, x: Math.round(center.cx), y: Math.round(center.cy) };
    });

  const setValue = async (ref: string, value: string) =>
    ctx.tracked("ax.setValue", ref, async () => {
      ctx.assertWritable();
      const target = ctx.getRefs().get(ref);
      if (!target?.backendDOMNodeId) {
        throw new Error(`Unknown or non-DOM ref '${ref}'. Call tab.ax.snapshot() first.`);
      }
      await ctx.sendCdp("DOM.focus", { backendNodeId: target.backendDOMNodeId });
      const resolved = (await ctx.sendCdp("DOM.resolveNode", {
        backendNodeId: target.backendDOMNodeId,
      })) as { object?: { objectId?: string } };
      const objectId = resolved.object?.objectId;
      if (!objectId) {
        throw new Error(`Could not resolve DOM node for '${ref}'.`);
      }
      await ctx.sendCdp("Runtime.callFunctionOn", {
        objectId,
        arguments: [{ value }],
        functionDeclaration: `function(val) {
          this.focus();
          if ("value" in this) {
            const proto = Object.getPrototypeOf(this);
            const desc = proto ? Object.getOwnPropertyDescriptor(proto, "value") : null;
            if (desc && desc.set) { desc.set.call(this, val); } else { this.value = val; }
          } else if (this.isContentEditable) {
            this.textContent = val;
          }
          this.dispatchEvent(new Event("input", { bubbles: true }));
          this.dispatchEvent(new Event("change", { bubbles: true }));
        }`,
      });
      return { ref, valueLength: value.length };
    });

  const insertText = async (actionName: "ax.typeText" | "ax.paste", ref: string | null, text: string) =>
    ctx.tracked(actionName, ref ?? undefined, async () => {
      ctx.assertWritable();
      if (ref) {
        const target = ctx.getRefs().get(ref);
        if (!target?.backendDOMNodeId) {
          throw new Error(`Unknown or non-DOM ref '${ref}'. Call tab.ax.snapshot() first.`);
        }
        await ctx.sendCdp("DOM.focus", { backendNodeId: target.backendDOMNodeId });
      }
      await ctx.sendCdp("Input.insertText", { text });
      return { typed: text.length };
    });

  const selectText = async (
    ref: string,
    text: string,
    opts: { prefix?: string; suffix?: string; selectionType?: "select" | "before" | "after" } = {}
  ) =>
    ctx.tracked("ax.selectText", ref, async () => {
      ctx.assertWritable();
      const target = ctx.getRefs().get(ref);
      if (!target?.backendDOMNodeId) {
        throw new Error(`Unknown or non-DOM ref '${ref}'. Call tab.ax.snapshot() first.`);
      }
      await ctx.sendCdp("DOM.focus", { backendNodeId: target.backendDOMNodeId });
      const resolved = (await ctx.sendCdp("DOM.resolveNode", {
        backendNodeId: target.backendDOMNodeId,
      })) as { object?: { objectId?: string } };
      const objectId = resolved.object?.objectId;
      if (!objectId) {
        throw new Error(`Could not resolve DOM node for '${ref}'.`);
      }

      const res = (await ctx.sendCdp("Runtime.callFunctionOn", {
        objectId,
        arguments: [
          {
            value: {
              needle: text,
              prefix: opts.prefix ?? "",
              suffix: opts.suffix ?? "",
              mode: opts.selectionType ?? "select",
            },
          },
        ],
        returnByValue: true,
        functionDeclaration: `function(cfg) {
          this.focus();
          const { needle, prefix, suffix, mode } = cfg;
          const pattern = prefix + needle + suffix;
          const findOffset = (hay) => {
            const idx = hay.indexOf(pattern);
            if (idx < 0) return -1;
            return idx + prefix.length;
          };

          if (typeof this.value === "string" && typeof this.setSelectionRange === "function") {
            const offset = findOffset(this.value);
            if (offset < 0) throw new Error("Text not found in input: " + needle);
            const end = offset + needle.length;
            if (mode === "before") this.setSelectionRange(offset, offset);
            else if (mode === "after") this.setSelectionRange(end, end);
            else this.setSelectionRange(offset, end);
            return { start: offset, end, selectionType: mode };
          }

          const walker = document.createTreeWalker(this, NodeFilter.SHOW_TEXT);
          const nodes = [];
          let full = "";
          let cur = walker.nextNode();
          while (cur) {
            const len = (cur.nodeValue || "").length;
            nodes.push({ node: cur, start: full.length, end: full.length + len });
            full += cur.nodeValue || "";
            cur = walker.nextNode();
          }
          const offset = findOffset(full);
          if (offset < 0) throw new Error("Text not found in element: " + needle);
          const targetEnd = offset + needle.length;
          const locate = (pos) => {
            for (const item of nodes) {
              if (pos <= item.end) return { node: item.node, offset: Math.max(0, pos - item.start) };
            }
            const last = nodes[nodes.length - 1];
            return { node: last.node, offset: (last.node.nodeValue || "").length };
          };
          const s = locate(mode === "after" ? targetEnd : offset);
          const e = locate(mode === "before" ? offset : targetEnd);
          const range = document.createRange();
          range.setStart(s.node, s.offset);
          range.setEnd(e.node, e.offset);
          const sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(range);
          }
          return { start: offset, end: targetEnd, selectionType: mode };
        }`,
      })) as {
        result?: { value?: { start: number; end: number; selectionType: string } };
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      };
      if (res.exceptionDetails) {
        throw new Error(
          res.exceptionDetails.exception?.description ??
            res.exceptionDetails.text ??
            `selectText failed on '${ref}'`
        );
      }
      return res.result?.value;
    });

  const pressKey = async (
    ref: string | null,
    chord: string,
    opts: { duration?: number; settleMs?: number } = {}
  ) =>
    ctx.tracked("ax.pressKey", chord, async () => {
      ctx.assertWritable();
      if (ref) {
        const target = ctx.getRefs().get(ref);
        if (target?.backendDOMNodeId) {
          await ctx.sendCdp("DOM.focus", { backendNodeId: target.backendDOMNodeId });
        }
      }
      const { key, code, keyCode, modifiers } = parseCdpKeyChord(chord);
      const holdMs =
        typeof opts.duration === "number" && opts.duration > 0
          ? Math.min(Math.round(opts.duration * 1000), 30_000)
          : 0;

      await ctx.sendCdp("Input.dispatchKeyEvent", {
        type: "keyDown",
        key,
        code,
        windowsVirtualKeyCode: keyCode,
        nativeVirtualKeyCode: keyCode,
        modifiers,
      });
      if (holdMs > 0) {
        await new Promise((r) => setTimeout(r, holdMs));
      }
      await ctx.sendCdp("Input.dispatchKeyEvent", {
        type: "keyUp",
        key,
        code,
        windowsVirtualKeyCode: keyCode,
        nativeVirtualKeyCode: keyCode,
        modifiers,
      });
      await ctx.adaptiveSettle(opts.settleMs);
      return { pressed: chord };
    });

  const scroll = async (
    target: string | [number, number],
    directionOrDelta: "up" | "down" | "left" | "right" | { deltaX?: number; deltaY?: number },
    amount = 400
  ) => {
    let x = 320;
    let y = 320;
    if (Array.isArray(target)) {
      [x, y] = target;
    } else {
      const box = await ctx.resolveDomBoxCenter(target);
      x = box.cx;
      y = box.cy;
    }

    let deltaX = 0;
    let deltaY = 0;
    if (typeof directionOrDelta === "string") {
      if (directionOrDelta === "down") deltaY = amount;
      if (directionOrDelta === "up") deltaY = -amount;
      if (directionOrDelta === "right") deltaX = amount;
      if (directionOrDelta === "left") deltaX = -amount;
    } else {
      deltaX = directionOrDelta.deltaX ?? 0;
      deltaY = directionOrDelta.deltaY ?? 0;
    }

    await ctx.sendCdp("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x,
      y,
      deltaX,
      deltaY,
    });
    return { x: Math.round(x), y: Math.round(y), deltaX, deltaY };
  };

  return {
    snapshot,
    get: snapshot,
    write: async (
      mode: "state" | "screenshot" | "both" = "state",
      opts: {
        disableDiff?: boolean;
        disableDiffing?: boolean;
        interactiveOnly?: boolean;
        query?: string;
        annotate?: boolean;
      } = {}
    ) => {
      if (mode === "screenshot") {
        const shot = await ctx.captureScreenshot({ annotate: opts.annotate, emit: true });
        return { screenshot: shot };
      }
      const res = await ctx.takeAxSnapshot({
        disableDiff: opts.disableDiff ?? opts.disableDiffing,
        interactiveOnly: opts.interactiveOnly,
        query: opts.query,
        includeScreenshot: mode === "both",
        annotate: opts.annotate,
      });
      if (res.text) {
        ctx.onEmitText?.(res.text);
      }
      return res;
    },
    click,
    setValue,
    typeText: (ref: string | null, text: string) => insertText("ax.typeText", ref, text),
    paste: (ref: string | null, text: string) => insertText("ax.paste", ref, text),
    selectText,
    pressKey,
    scroll,
  };
}
