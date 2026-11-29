import { parseCdpKeyChord } from "./keys.js";

export type CdpSendFn = <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>;
export type CaptureClipFn = (rect: {
  x: number;
  y: number;
  width: number;
  height: number;
  scale?: number;
  quality?: number;
  emit?: boolean;
}) => Promise<{ filepath: string; mimeType: string; base64: string }>;

export interface LocatorStep {
  kind: "css" | "role" | "text" | "label" | "placeholder" | "testId" | "filter";
  selector?: string;
  role?: string;
  name?: string;
  text?: string;
  exact?: boolean;
}

export interface LocatorQuery {
  steps: LocatorStep[];
  index?: number;
}

const PAGE_RESOLVER_SCRIPT = `((query) => {
  function collectRoots(node, out) {
    out.push(node);
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT);
    let cur = walker.nextNode();
    while (cur) {
      if (cur.shadowRoot) {
        collectRoots(cur.shadowRoot, out);
      }
      cur = walker.nextNode();
    }
  }

  function queryAllDeep(root, selector) {
    const roots = [];
    collectRoots(root, roots);
    const found = [];
    const seen = new Set();
    for (const r of roots) {
      try {
        for (const el of r.querySelectorAll(selector)) {
          if (!seen.has(el)) {
            seen.add(el);
            found.push(el);
          }
        }
      } catch {}
    }
    return found;
  }

  function norm(s) {
    return (s || "").replace(/\\s+/g, " ").trim();
  }

  function matchesText(actual, target, exact) {
    const a = norm(actual);
    const b = norm(target);
    if (!b) return true;
    return exact ? a === b : a.toLowerCase().includes(b.toLowerCase());
  }

  function getAccessibleName(el) {
    const aria = el.getAttribute && el.getAttribute("aria-label");
    if (aria) return norm(aria);
    const labelledBy = el.getAttribute && el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const parts = labelledBy.split(/\\s+/).map((id) => {
        const ref = document.getElementById(id);
        return ref ? norm(ref.textContent) : "";
      }).filter(Boolean);
      if (parts.length) return parts.join(" ");
    }
    if (el.labels && el.labels.length) {
      return norm(Array.from(el.labels).map((l) => l.textContent).join(" "));
    }
    if (el.tagName === "INPUT" && ["button", "submit", "reset"].includes((el.type || "").toLowerCase())) {
      return norm(el.value || el.title || "");
    }
    if (el.tagName === "IMG") {
      return norm(el.getAttribute("alt") || el.getAttribute("title") || "");
    }
    return norm(el.innerText || el.textContent || el.getAttribute?.("title") || "");
  }

  const ROLE_SELECTORS = {
    button: 'button, [role="button"], input[type="button"], input[type="submit"], input[type="reset"]',
    link: 'a[href], [role="link"]',
    textbox: 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="url"], input[type="password"], input[type="tel"], input[type="number"], [role="textbox"], [contenteditable="true"]',
    checkbox: 'input[type="checkbox"], [role="checkbox"]',
    radio: 'input[type="radio"], [role="radio"]',
    combobox: 'select, [role="combobox"]',
    heading: 'h1, h2, h3, h4, h5, h6, [role="heading"]',
    tab: '[role="tab"]',
    menuitem: '[role="menuitem"]',
    img: 'img, [role="img"]',
    listitem: 'li, [role="listitem"]'
  };

  function isVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function applyStep(roots, step) {
    const out = [];
    const seen = new Set();
    const push = (el) => {
      if (!seen.has(el)) {
        seen.add(el);
        out.push(el);
      }
    };

    for (const root of roots) {
      if (step.kind === "css") {
        for (const el of queryAllDeep(root, step.selector)) push(el);
      } else if (step.kind === "role") {
        const sel = ROLE_SELECTORS[(step.role || "").toLowerCase()] || ('[role="' + step.role + '"]');
        for (const el of queryAllDeep(root, sel)) {
          if (!step.name || matchesText(getAccessibleName(el), step.name, Boolean(step.exact))) {
            push(el);
          }
        }
      } else if (step.kind === "text") {
        const all = queryAllDeep(root, "*");
        const matching = all.filter((el) => {
          if (el.tagName === "SCRIPT" || el.tagName === "STYLE" || el.tagName === "NOSCRIPT") return false;
          const txt = norm(el.innerText || el.textContent || "");
          return txt && matchesText(txt, step.text, Boolean(step.exact));
        });
        // Prefer innermost elements whose children do not themselves match the text.
        const leafish = matching.filter((el) =>
          !matching.some((other) => other !== el && el.contains(other))
        );
        for (const el of (leafish.length ? leafish : matching)) push(el);
      } else if (step.kind === "label") {
        for (const lbl of queryAllDeep(root, "label")) {
          if (!matchesText(lbl.textContent, step.text, Boolean(step.exact))) continue;
          const forId = lbl.getAttribute("for");
          if (forId) {
            const target = document.getElementById(forId);
            if (target) push(target);
          } else {
            const nested = lbl.querySelector("input, textarea, select");
            if (nested) push(nested);
          }
        }
        for (const el of queryAllDeep(root, "input, textarea, select, [aria-label]")) {
          if (matchesText(getAccessibleName(el), step.text, Boolean(step.exact))) {
            push(el);
          }
        }
      } else if (step.kind === "placeholder") {
        for (const el of queryAllDeep(root, "[placeholder]")) {
          if (matchesText(el.getAttribute("placeholder"), step.text, Boolean(step.exact))) {
            push(el);
          }
        }
      } else if (step.kind === "testId") {
        for (const el of queryAllDeep(root, "[data-testid]")) {
          if (el.getAttribute("data-testid") === step.text) push(el);
        }
      } else if (step.kind === "filter") {
        if (root !== document && (!step.text || matchesText(root.innerText || root.textContent || "", step.text, Boolean(step.exact)))) {
          push(root);
        }
      }
    }
    return out;
  }

  let current = [document];
  for (const step of query.steps) {
    current = applyStep(current, step);
  }
  if (typeof query.index === "number") {
    const resolvedIdx = query.index < 0 ? current.length + query.index : query.index;
    current = resolvedIdx >= 0 && current[resolvedIdx] ? [current[resolvedIdx]] : [];
  }
  return { current, isVisible, norm };
})`;

export interface LocatorHooks {
  onBeforeWrite?: (action: string, target: string) => void;
  onAfterWrite?: (action: string, target: string, ok: boolean, elapsedMs: number, detail?: string) => void;
}

export class TabLocator {
  constructor(
    private readonly sendCdp: CdpSendFn,
    private readonly query: LocatorQuery,
    private readonly afterActionSettle: (explicitMs?: number) => Promise<void>,
    private readonly captureClip?: CaptureClipFn,
    private readonly hooks?: LocatorHooks
  ) {}

  private chain(step: LocatorStep): TabLocator {
    return new TabLocator(
      this.sendCdp,
      { steps: [...this.query.steps, step], index: undefined },
      this.afterActionSettle,
      this.captureClip,
      this.hooks
    );
  }

  locator(selector: string): TabLocator {
    return this.chain({ kind: "css", selector });
  }

  getByRole(role: string, opts: { name?: string; exact?: boolean } = {}): TabLocator {
    return this.chain({ kind: "role", role, name: opts.name, exact: opts.exact });
  }

  getByText(text: string, opts: { exact?: boolean } = {}): TabLocator {
    return this.chain({ kind: "text", text, exact: opts.exact });
  }

  getByLabel(text: string, opts: { exact?: boolean } = {}): TabLocator {
    return this.chain({ kind: "label", text, exact: opts.exact });
  }

  getByPlaceholder(text: string, opts: { exact?: boolean } = {}): TabLocator {
    return this.chain({ kind: "placeholder", text, exact: opts.exact });
  }

  getByTestId(id: string): TabLocator {
    return this.chain({ kind: "testId", text: id, exact: true });
  }

  first(): TabLocator {
    return new TabLocator(this.sendCdp, { ...this.query, index: 0 }, this.afterActionSettle, this.captureClip, this.hooks);
  }

  last(): TabLocator {
    return new TabLocator(this.sendCdp, { ...this.query, index: -1 }, this.afterActionSettle, this.captureClip, this.hooks);
  }

  nth(index: number): TabLocator {
    return new TabLocator(this.sendCdp, { ...this.query, index }, this.afterActionSettle, this.captureClip, this.hooks);
  }

  filter(opts: { hasText?: string; exact?: boolean }): TabLocator {
    return this.chain({ kind: "filter", text: opts.hasText, exact: opts.exact });
  }

  private describe(): string {
    const desc = this.query.steps
      .map((s) => `${s.kind}(${s.selector ?? s.role ?? s.text ?? ""}${s.name ? `, name=${s.name}` : ""})`)
      .join(" >> ");
    return this.query.index !== undefined ? `${desc}.nth(${this.query.index})` : desc;
  }

  private async evalOnMatches<T>(fnBody: string): Promise<T> {
    const expression = `(() => {
      const { current, isVisible, norm } = (${PAGE_RESOLVER_SCRIPT})(${JSON.stringify(this.query)});
      return (${fnBody})(current, { isVisible, norm });
    })()`;
    const res = (await this.sendCdp("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })) as {
      result?: { value?: T };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    };
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ??
          res.exceptionDetails.text ??
          `Locator evaluation failed for ${this.describe()}`
      );
    }
    return res.result?.value as T;
  }

  private async resolveSingleObjectId(): Promise<string> {
    const expression = `(() => {
      const { current } = (${PAGE_RESOLVER_SCRIPT})(${JSON.stringify(this.query)});
      if (current.length === 0) {
        throw new Error(${JSON.stringify(`Locator matched 0 elements: ${this.describe()}`)});
      }
      if (current.length > 1) {
        throw new Error(${JSON.stringify(`Strict locator matched `)} + current.length + ${JSON.stringify(` elements for ${this.describe()}. Use .first() or .nth(index).`)});
      }
      return current[0];
    })()`;

    const res = (await this.sendCdp("Runtime.evaluate", {
      expression,
      returnByValue: false,
    })) as {
      result?: { objectId?: string };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    };
    if (res.exceptionDetails || !res.result?.objectId) {
      throw new Error(
        res.exceptionDetails?.exception?.description ??
          res.exceptionDetails?.text ??
          `Could not resolve element for ${this.describe()}`
      );
    }
    return res.result.objectId;
  }

  async count(): Promise<number> {
    return await this.evalOnMatches<number>("(els) => els.length");
  }

  async allTextContents(): Promise<string[]> {
    return await this.evalOnMatches<string[]>(
      "(els, { norm }) => els.map((e) => norm(e.innerText || e.textContent || ''))"
    );
  }

  async textContent(): Promise<string> {
    return await this.evalOnMatches<string>(
      `(els, { norm }) => {
        if (!els.length) throw new Error(${JSON.stringify(`Locator matched 0 elements: ${this.describe()}`)});
        return norm(els[0].innerText || els[0].textContent || "");
      }`
    );
  }

  async innerText(): Promise<string> {
    return await this.evalOnMatches<string>(
      `(els) => {
        if (!els.length) throw new Error(${JSON.stringify(`Locator matched 0 elements: ${this.describe()}`)});
        return String(els[0].innerText ?? els[0].textContent ?? "").trim();
      }`
    );
  }

  async isEnabled(): Promise<boolean> {
    return await this.evalOnMatches<boolean>(
      `(els) => {
        if (!els.length) return false;
        return !els[0].disabled && els[0].getAttribute("aria-disabled") !== "true";
      }`
    );
  }

  async getAttribute(name: string): Promise<string | null> {
    return await this.evalOnMatches<string | null>(
      `(els) => {
        if (!els.length) throw new Error(${JSON.stringify(`Locator matched 0 elements: ${this.describe()}`)});
        return els[0].getAttribute(${JSON.stringify(name)});
      }`
    );
  }

  async isVisible(): Promise<boolean> {
    return await this.evalOnMatches<boolean>(
      "(els, { isVisible }) => els.length > 0 && isVisible(els[0])"
    );
  }

  async boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null> {
    return await this.evalOnMatches<{ x: number; y: number; width: number; height: number } | null>(
      `(els) => {
        if (!els.length) return null;
        const r = els[0].getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      }`
    );
  }

  async waitFor(opts: { state?: "visible" | "hidden"; timeoutMs?: number; pollMs?: number } = {}): Promise<void> {
    const targetState = opts.state ?? "visible";
    const timeoutMs = opts.timeoutMs ?? 10_000;
    const pollMs = opts.pollMs ?? 100;
    const deadline = Date.now() + timeoutMs;

    while (Date.now() <= deadline) {
      const visible = await this.isVisible();
      if (targetState === "visible" && visible) return;
      if (targetState === "hidden" && !visible) return;
      await new Promise((r) => setTimeout(r, pollMs));
    }

    throw new Error(`Timed out after ${timeoutMs}ms waiting for ${this.describe()} to become ${targetState}`);
  }

  private async scrollAndGetCenter(
    objectId: string,
    opts: { checkOcclusion?: boolean; force?: boolean } = {}
  ): Promise<{ cx: number; cy: number }> {
    await this.sendCdp("DOM.scrollIntoViewIfNeeded", { objectId }).catch(() => {});
    const res = (await this.sendCdp("Runtime.callFunctionOn", {
      objectId,
      arguments: [{ value: opts.checkOcclusion !== false }, { value: Boolean(opts.force) }],
      returnByValue: true,
      functionDeclaration: `function(checkOcclusion, force) {
        this.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        const r = this.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) {
          return { zeroBox: true };
        }
        const deepHit = (x, y) => {
          let hit = document.elementFromPoint(x, y);
          while (hit && hit.shadowRoot) {
            const inner = hit.shadowRoot.elementFromPoint(x, y);
            if (!inner || inner === hit) break;
            hit = inner;
          }
          return hit;
        };
        const ownsPoint = (el, hit) => {
          if (!hit) return true;
          let cur = hit;
          while (cur) {
            if (cur === el || el.contains(cur)) return true;
            const root = cur.getRootNode && cur.getRootNode();
            cur = cur.parentElement || (root && root.host) || null;
          }
          return false;
        };
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        if (!checkOcclusion || force) {
          return { cx, cy };
        }
        const centerHit = deepHit(cx, cy);
        if (ownsPoint(this, centerHit)) {
          return { cx, cy };
        }
        const probes = [
          [r.left + r.width * 0.25, r.top + r.height * 0.25],
          [r.left + r.width * 0.75, r.top + r.height * 0.25],
          [r.left + r.width * 0.25, r.top + r.height * 0.75],
          [r.left + r.width * 0.75, r.top + r.height * 0.75],
        ];
        for (const [px, py] of probes) {
          const hit = deepHit(px, py);
          if (ownsPoint(this, hit)) {
            return { cx: px, cy: py };
          }
        }
        const cls = centerHit && typeof centerHit.className === "string" && centerHit.className.trim()
          ? "." + centerHit.className.trim().split(/\\s+/).slice(0, 2).join(".")
          : "";
        const blocker = centerHit
          ? (centerHit.tagName.toLowerCase() + (centerHit.id ? "#" + centerHit.id : "") + cls)
          : "overlay";
        return { blockedBy: blocker };
      }`,
    })) as { result?: { value?: { zeroBox?: boolean; blockedBy?: string; cx?: number; cy?: number } } };

    const info = res.result?.value;
    if (!info || info.zeroBox) {
      throw new Error(`Element ${this.describe()} is not visible (zero bounding box).`);
    }
    if (info.blockedBy) {
      throw new Error(
        `Click blocked: ${this.describe()} is obscured by <${info.blockedBy}>. Dismiss the overlay or pass { force: true }.`
      );
    }
    return {
      cx: info.cx!,
      cy: info.cy!,
    };
  }

  async hover(): Promise<{ x: number; y: number }> {
    await this.waitFor({ state: "visible", timeoutMs: 5_000 }).catch(() => {});
    const objectId = await this.resolveSingleObjectId();
    const { cx, cy } = await this.scrollAndGetCenter(objectId, { checkOcclusion: false });
    await this.sendCdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: cx, y: cy });
    return { x: Math.round(cx), y: Math.round(cy) };
  }

  async screenshot(opts: { quality?: number; emit?: boolean } = {}) {
    if (!this.captureClip) {
      throw new Error("Element screenshot captureClip callback is not configured.");
    }
    await this.waitFor({ state: "visible", timeoutMs: 5_000 }).catch(() => {});
    const objectId = await this.resolveSingleObjectId();
    await this.scrollAndGetCenter(objectId, { checkOcclusion: false });
    const box = await this.boundingBox();
    if (!box || box.width <= 0 || box.height <= 0) {
      throw new Error(`Element ${this.describe()} has no visible bounding box.`);
    }
    const shot = await this.captureClip({
      x: Math.max(0, box.x),
      y: Math.max(0, box.y),
      width: Math.max(4, box.width),
      height: Math.max(4, box.height),
      scale: 2,
      quality: opts.quality ?? 88,
      emit: opts.emit,
    });
    return { ...shot, box };
  }

  async click(opts: { button?: "left" | "right" | "middle"; clickCount?: number; settleMs?: number; force?: boolean } = {}) {
    const target = this.describe();
    const start = Date.now();
    this.hooks?.onBeforeWrite?.("locator.click", target);
    try {
      await this.waitFor({ state: "visible", timeoutMs: 5_000 }).catch(() => {});
      const objectId = await this.resolveSingleObjectId();
      const { cx, cy } = await this.scrollAndGetCenter(objectId, {
        checkOcclusion: true,
        force: opts.force,
      });
      const button = opts.button ?? "left";
      const clickCount = opts.clickCount ?? 1;

      await this.sendCdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: cx, y: cy });
      for (let i = 1; i <= clickCount; i += 1) {
        await this.sendCdp("Input.dispatchMouseEvent", {
          type: "mousePressed",
          x: cx,
          y: cy,
          button,
          clickCount: i,
        });
        await this.sendCdp("Input.dispatchMouseEvent", {
          type: "mouseReleased",
          x: cx,
          y: cy,
          button,
          clickCount: i,
        });
      }
      await this.afterActionSettle(opts.settleMs);
      this.hooks?.onAfterWrite?.("locator.click", target, true, Date.now() - start);
      return { clicked: target, x: Math.round(cx), y: Math.round(cy) };
    } catch (err) {
      this.hooks?.onAfterWrite?.("locator.click", target, false, Date.now() - start, (err as Error).message);
      throw err;
    }
  }

  async fill(value: string): Promise<{ filled: string; length: number }> {
    const target = this.describe();
    const start = Date.now();
    this.hooks?.onBeforeWrite?.("locator.fill", target);
    try {
      await this.waitFor({ state: "visible", timeoutMs: 5_000 }).catch(() => {});
      const objectId = await this.resolveSingleObjectId();
      await this.sendCdp("DOM.scrollIntoViewIfNeeded", { objectId }).catch(() => {});
      await this.sendCdp("Runtime.callFunctionOn", {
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
      this.hooks?.onAfterWrite?.("locator.fill", target, true, Date.now() - start);
      return { filled: target, length: value.length };
    } catch (err) {
      this.hooks?.onAfterWrite?.("locator.fill", target, false, Date.now() - start, (err as Error).message);
      throw err;
    }
  }

  async check(): Promise<void> {
    const checked = await this.evalOnMatches<boolean>(
      "(els) => Boolean(els[0] && (els[0].checked || els[0].getAttribute('aria-checked') === 'true'))"
    );
    if (!checked) {
      await this.click();
    }
  }

  async uncheck(): Promise<void> {
    const checked = await this.evalOnMatches<boolean>(
      "(els) => Boolean(els[0] && (els[0].checked || els[0].getAttribute('aria-checked') === 'true'))"
    );
    if (checked) {
      await this.click();
    }
  }

  async setChecked(checked: boolean): Promise<void> {
    if (checked) {
      await this.check();
    } else {
      await this.uncheck();
    }
  }

  async dblclick(opts: { button?: "left" | "right" | "middle"; settleMs?: number; force?: boolean } = {}) {
    return await this.click({ ...opts, clickCount: 2 });
  }

  async press(chord: string, opts: { settleMs?: number } = {}): Promise<{ pressed: string }> {
    const target = this.describe();
    const start = Date.now();
    this.hooks?.onBeforeWrite?.("locator.press", target);
    try {
      await this.waitFor({ state: "visible", timeoutMs: 5_000 }).catch(() => {});
      const objectId = await this.resolveSingleObjectId();
      await this.sendCdp("DOM.focus", { objectId }).catch(() => {});
      const { key, code, keyCode, modifiers } = parseCdpKeyChord(chord);
      await this.sendCdp("Input.dispatchKeyEvent", {
        type: "keyDown",
        key,
        code,
        windowsVirtualKeyCode: keyCode,
        nativeVirtualKeyCode: keyCode,
        modifiers,
      });
      await this.sendCdp("Input.dispatchKeyEvent", {
        type: "keyUp",
        key,
        code,
        windowsVirtualKeyCode: keyCode,
        nativeVirtualKeyCode: keyCode,
        modifiers,
      });
      await this.afterActionSettle(opts.settleMs);
      this.hooks?.onAfterWrite?.("locator.press", target, true, Date.now() - start);
      return { pressed: chord };
    } catch (err) {
      this.hooks?.onAfterWrite?.("locator.press", target, false, Date.now() - start, (err as Error).message);
      throw err;
    }
  }

  async selectOption(valueOrLabel: string, opts: { settleMs?: number } = {}) {
    const target = this.describe();
    const start = Date.now();
    this.hooks?.onBeforeWrite?.("locator.selectOption", target);
    try {
      await this.waitFor({ state: "visible", timeoutMs: 5_000 }).catch(() => {});
      const objectId = await this.resolveSingleObjectId();
      const res = (await this.sendCdp("Runtime.callFunctionOn", {
        objectId,
        arguments: [{ value: valueOrLabel }],
        returnByValue: true,
        functionDeclaration: `function(targetVal) {
          const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
          const options = Array.from(this.options || []);
          const match = options.find((o) => o.value === targetVal)
            || options.find((o) => norm(o.textContent) === norm(targetVal))
            || options.find((o) => norm(o.textContent).toLowerCase().includes(norm(targetVal).toLowerCase()));
          if (!match) {
            throw new Error("Option not found: " + targetVal);
          }
          this.value = match.value;
          match.selected = true;
          this.dispatchEvent(new Event("input", { bubbles: true }));
          this.dispatchEvent(new Event("change", { bubbles: true }));
          return { value: match.value, text: norm(match.textContent) };
        }`,
      })) as {
        result?: { value?: { value: string; text: string } };
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      };
      if (res.exceptionDetails) {
        throw new Error(
          res.exceptionDetails.exception?.description ??
            res.exceptionDetails.text ??
            `selectOption failed on ${target}`
        );
      }
      await this.afterActionSettle(opts.settleMs);
      this.hooks?.onAfterWrite?.("locator.selectOption", target, true, Date.now() - start);
      return res.result?.value;
    } catch (err) {
      this.hooks?.onAfterWrite?.("locator.selectOption", target, false, Date.now() - start, (err as Error).message);
      throw err;
    }
  }
}
