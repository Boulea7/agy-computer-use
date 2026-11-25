export const WEB_SOM_INJECT_SCRIPT = `(() => {
  const existing = document.getElementById("__agy_som_overlay__");
  if (existing) existing.remove();

  const overlay = document.createElement("div");
  overlay.id = "__agy_som_overlay__";
  overlay.setAttribute("data-agy-som-overlay", "true");
  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    pointerEvents: "none",
    zIndex: "2147483647",
    margin: "0",
    padding: "0",
  });

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const selectors = 'a[href], button, input:not([type="hidden"]), textarea, select, [role="button"], [role="link"], [role="textbox"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"]';
  const candidates = Array.from(document.querySelectorAll(selectors));
  const annotations = [];
  let idx = 0;

  for (const el of candidates) {
    if (idx >= 80) break;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue;
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) continue;
    if (r.bottom < 0 || r.right < 0 || r.top > vh || r.left > vw) continue;

    idx += 1;
    const ref = "w" + idx;

    const box = document.createElement("div");
    Object.assign(box.style, {
      position: "fixed",
      left: Math.max(0, r.left) + "px",
      top: Math.max(0, r.top) + "px",
      width: Math.min(vw - Math.max(0, r.left), r.width) + "px",
      height: Math.min(vh - Math.max(0, r.top), r.height) + "px",
      border: "1.5px solid #ea580c",
      boxSizing: "border-box",
      pointerEvents: "none",
    });

    const badge = document.createElement("span");
    badge.textContent = ref;
    Object.assign(badge.style, {
      position: "absolute",
      left: "0",
      top: "-14px",
      background: "#ea580c",
      color: "#ffffff",
      fontFamily: "ui-monospace, Menlo, monospace",
      fontSize: "10px",
      fontWeight: "700",
      lineHeight: "12px",
      padding: "1px 4px",
      borderRadius: "3px",
      whiteSpace: "nowrap",
    });
    if (r.top < 16) badge.style.top = "0px";

    box.appendChild(badge);
    overlay.appendChild(box);

    annotations.push({
      ref,
      role: el.getAttribute("role") || el.tagName.toLowerCase(),
      text: (el.getAttribute("aria-label") || el.innerText || el.value || el.getAttribute("placeholder") || "").replace(/\\s+/g, " ").trim().slice(0, 80),
      rect: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
    });
  }

  (document.documentElement || document.body).appendChild(overlay);
  return annotations;
})()`;

export const WEB_SOM_CLEANUP_SCRIPT = `(() => {
  const existing = document.getElementById("__agy_som_overlay__");
  if (existing) existing.remove();
  return true;
})()`;

export const READABLE_CONTENT_SCRIPT = `((maxChars) => {
  const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
  const isHiddenEl = (el) => {
    if (!el || el.nodeType !== 1) return true;
    if (el.getAttribute && el.getAttribute("aria-hidden") === "true") return true;
    if (el.closest && el.closest('[aria-hidden="true"]')) return true;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity || "1") === 0) return true;
    if (parseFloat(style.fontSize || "12") === 0) return true;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return true;
    if (rect.right < -500 || rect.left > 20000 || rect.bottom < -500 || rect.top > 20000) return true;
    return false;
  };
  const root = document.querySelector("main, article, [role='main']") || document.body;
  const lines = ["# " + norm(document.title || "Untitled"), "URL: " + location.href, ""];
  const seen = new Set();

  if (root) {
    const els = root.querySelectorAll("h1, h2, h3, h4, p, li, blockquote, pre, td, th, a[href]");
    for (const el of els) {
      if (el.closest("nav, footer, script, style, noscript")) continue;
      if (isHiddenEl(el)) continue;
      const tag = el.tagName.toLowerCase();
      if (tag === "a" && el.closest("p, li, h1, h2, h3, h4")) continue;
      const txt = norm(el.innerText || el.textContent || "");
      if (!txt || seen.has(txt)) continue;
      seen.add(txt);

      if (tag === "h1") lines.push("# " + txt);
      else if (tag === "h2") lines.push("## " + txt);
      else if (tag === "h3" || tag === "h4") lines.push("### " + txt);
      else if (tag === "li") lines.push("- " + txt);
      else if (tag === "a") lines.push("[" + txt + "](" + el.href + ")");
      else lines.push(txt);
    }
  }

  let out = lines.join("\\n");
  if (out.length > maxChars) {
    out = out.slice(0, maxChars) + "\\n... [truncated]";
  }
  return out;
})`;

/**
 * Resolve once one animation frame and `quietMs` without DOM mutations pass,
 * avoiding fixed 120ms sleeps on already-idle pages.
 */
export function buildAdaptiveSettleScript(quietMs = 25, maxWaitMs = 150): string {
  return `new Promise((resolve) => {
    const root = document.body || document.documentElement;
    if (!root) {
      setTimeout(resolve, ${quietMs});
      return;
    }
    let done = false;
    let quietTimer = null;
    let maxTimer = null;
    let observer = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (quietTimer) clearTimeout(quietTimer);
      if (maxTimer) clearTimeout(maxTimer);
      if (observer) observer.disconnect();
      resolve(true);
    };
    const bump = () => {
      if (quietTimer) clearTimeout(quietTimer);
      quietTimer = setTimeout(finish, ${quietMs});
    };
    observer = new MutationObserver(bump);
    observer.observe(root, { childList: true, subtree: true, attributes: true, characterData: true });
    maxTimer = setTimeout(finish, ${maxWaitMs});
    requestAnimationFrame(() => bump());
  })`;
}

/**
 * Event-driven in-page wait using MutationObserver for sub-millisecond DOM reaction
 * rather than 100ms polling round-trips.
 */
export function buildWaitForScript(
  cond: { text?: string; selector?: string; url?: string },
  chunkMs: number
): string {
  return `new Promise((resolve) => {
    const cond = ${JSON.stringify(cond)};
    const matches = () => {
      if (cond.url && !location.href.includes(cond.url)) return false;
      if (cond.selector && !document.querySelector(cond.selector)) return false;
      if (cond.text) {
        const bodyText = (document.body?.innerText || "").replace(/\\s+/g, " ");
        if (!bodyText.includes(cond.text)) return false;
      }
      return true;
    };

    if (matches()) {
      resolve(true);
      return;
    }

    const root = document.documentElement || document.body;
    let done = false;
    let observer = null;
    let timer = null;
    const finish = (ok) => {
      if (done) return;
      done = true;
      if (observer) observer.disconnect();
      if (timer) clearTimeout(timer);
      resolve(ok);
    };
    if (root) {
      observer = new MutationObserver(() => {
        if (matches()) finish(true);
      });
      observer.observe(root, { childList: true, subtree: true, attributes: true, characterData: true });
    }
    timer = setTimeout(() => finish(matches()), ${chunkMs});
  })`;
}

/**
 * Extract structured page data (headings, tables, forms, links) for deterministic
 * reading and extraction without parsing raw HTML or oversized AX dumps.
 */
export const STRUCTURED_EXTRACT_SCRIPT = `((opts = {}) => {
  const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
  const isHiddenEl = (el) => {
    if (!el || el.nodeType !== 1) return true;
    if (el.getAttribute && el.getAttribute("aria-hidden") === "true") return true;
    if (el.closest && el.closest('[aria-hidden="true"]')) return true;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity || "1") === 0) return true;
    if (parseFloat(style.fontSize || "12") === 0) return true;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return true;
    if (rect.right < -500 || rect.left > 20000 || rect.bottom < -500 || rect.top > 20000) return true;
    return false;
  };
  const maxTables = opts.maxTables || 10;
  const maxRows = opts.maxRows || 40;
  const maxLinks = opts.maxLinks || 40;

  const headings = Array.from(document.querySelectorAll("h1, h2, h3")).filter((h) => !isHiddenEl(h)).slice(0, 30).map((h) => ({
    level: Number(h.tagName.slice(1)),
    text: norm(h.innerText || h.textContent),
  })).filter((h) => h.text);

  const tables = Array.from(document.querySelectorAll("table")).filter((tbl) => !isHiddenEl(tbl)).slice(0, maxTables).map((tbl) => {
    const headerCells = Array.from(tbl.querySelectorAll("thead th, tr:first-child th"));
    const headers = headerCells.map((th) => norm(th.innerText || th.textContent));
    const explicitBody = Array.from(tbl.querySelectorAll("tbody tr"));
    const bodyRows = explicitBody.length > 0
      ? explicitBody.slice(0, maxRows)
      : Array.from(tbl.querySelectorAll("tr")).slice(headerCells.length ? 1 : 0, maxRows + 1);
    const rows = bodyRows.map((tr) =>
      Array.from(tr.querySelectorAll("td, th")).map((c) => norm(c.innerText || c.textContent))
    ).filter((r) => r.length > 0);
    return { headers, rows };
  });

  const extractField = (el) => {
    const id = el.id || "";
    const lbl = id ? document.querySelector('label[for="' + CSS.escape(id) + '"]') : el.closest("label");
    const label = norm(lbl?.textContent || el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.name || "");
    const base = {
      tag: el.tagName.toLowerCase(),
      id: id || undefined,
      type: el.type || el.tagName.toLowerCase(),
      name: el.name || undefined,
      label: label || undefined,
      required: Boolean(el.required),
      value: el.type === "password" ? "[REDACTED]" : (el.value || ""),
    };
    if (el.tagName === "SELECT") {
      base.options = Array.from(el.options).slice(0, 25).map((o) => ({ value: o.value, text: norm(o.textContent), selected: o.selected }));
    }
    return base;
  };

  const forms = Array.from(document.querySelectorAll("form")).slice(0, 10).map((form) => ({
    id: form.id || undefined,
    action: form.getAttribute("action") || undefined,
    method: (form.getAttribute("method") || "get").toLowerCase(),
    fields: Array.from(form.querySelectorAll("input, textarea, select")).filter((el) => !isHiddenEl(el)).slice(0, 30).map(extractField),
  }));

  const fields = Array.from(document.querySelectorAll("input, textarea, select")).filter((el) => !isHiddenEl(el)).slice(0, 50).map(extractField);

  const links = Array.from(document.querySelectorAll("a[href]")).filter((a) => !isHiddenEl(a)).slice(0, maxLinks).map((a) => ({
    text: norm(a.innerText || a.textContent),
    href: a.href,
  })).filter((l) => l.text || l.href);

  return { title: document.title, url: location.href, headings, tables, forms, fields, links };
})`;

export const WEBMCP_DISCOVER_SCRIPT = `(() => {
  const mc = navigator.modelContext;
  if (!mc) return { supported: false, tools: [] };
  const rawTools = Array.isArray(mc.tools) ? mc.tools : typeof mc.getTools === "function" ? mc.getTools() : [];
  const tools = Array.from(rawTools || []).map((t) => ({
    name: String(t.name || ""),
    description: t.description ? String(t.description) : undefined,
    inputSchema: t.inputSchema || undefined,
  })).filter((t) => t.name);
  return { supported: true, tools };
})()`;

export function buildWebMcpCallScript(name: string, input: unknown): string {
  return `(async () => {
    const mc = navigator.modelContext;
    if (!mc) throw new Error("Page does not expose navigator.modelContext (WebMCP).");
    const tools = Array.isArray(mc.tools) ? mc.tools : typeof mc.getTools === "function" ? mc.getTools() : [];
    const target = Array.from(tools || []).find((t) => t && t.name === ${JSON.stringify(name)});
    if (!target || typeof target.execute !== "function") {
      throw new Error("WebMCP tool not found: " + ${JSON.stringify(name)});
    }
    return await target.execute(${JSON.stringify(input ?? {})});
  })()`;
}

/**
 * Semantic in-page finder (similar to Claude in Chrome's `find` tool) supporting
 * Shadow DOM traversal, interactive filtering, relevance scoring, and hit-test occlusion status.
 */
export function buildSemanticFindScript(
  query: string,
  opts: { interactiveOnly?: boolean; limit?: number } = {}
): string {
  return `(() => {
    const rawQuery = ${JSON.stringify(query)};
    const q = (rawQuery || "").replace(/\\s+/g, " ").trim().toLowerCase();
    const interactiveOnly = ${Boolean(opts.interactiveOnly)};
    const limit = ${Math.max(1, Math.min(opts.limit ?? 15, 50))};
    if (!q) return [];

    const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
    const isInteractiveTag = (el) => {
      const tag = el.tagName.toLowerCase();
      if (["button", "a", "input", "textarea", "select", "option", "summary"].includes(tag)) return true;
      const role = (el.getAttribute("role") || "").toLowerCase();
      if (["button", "link", "textbox", "searchbox", "checkbox", "radio", "combobox", "tab", "menuitem", "switch"].includes(role)) return true;
      const ti = el.getAttribute("tabindex");
      return ti !== null && ti !== "-1";
    };

    const getName = (el) => {
      const aria = el.getAttribute("aria-label");
      if (aria) return norm(aria);
      if (el.labels && el.labels.length) {
        return norm(Array.from(el.labels).map((l) => l.textContent).join(" "));
      }
      if (el.id) {
        try {
          const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
          if (lbl) return norm(lbl.textContent);
        } catch {}
      }
      return norm(el.getAttribute("placeholder") || el.getAttribute("title") || el.value || el.innerText || el.textContent || "");
    };

    const deepHit = (x, y) => {
      let hit = document.elementFromPoint(x, y);
      while (hit && hit.shadowRoot) {
        const inner = hit.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === hit) break;
        hit = inner;
      }
      return hit;
    };

    const ownsHit = (el, hit) => {
      let cur = hit;
      while (cur) {
        if (cur === el || el.contains(cur)) return true;
        const root = cur.getRootNode && cur.getRootNode();
        cur = cur.parentElement || (root && root.host) || null;
      }
      return false;
    };

    const buildSelector = (el) => {
      if (el.id) return "#" + CSS.escape(el.id);
      const tid = el.getAttribute("data-testid");
      if (tid) return '[data-testid="' + tid.replace(/"/g, '\\\\"') + '"]';
      const aria = el.getAttribute("aria-label");
      const tag = el.tagName.toLowerCase();
      if (aria) return tag + '[aria-label="' + aria.replace(/"/g, '\\\\"') + '"]';
      const nameAttr = el.getAttribute("name");
      if (nameAttr) return tag + '[name="' + nameAttr.replace(/"/g, '\\\\"') + '"]';
      return tag;
    };

    const all = [];
    const collect = (root) => {
      const tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      let node = tw.nextNode();
      while (node) {
        all.push(node);
        if (node.shadowRoot) collect(node.shadowRoot);
        node = tw.nextNode();
      }
    };
    collect(document.body || document.documentElement);

    const qTokens = q.split(/\\s+/).filter(Boolean);
    const scored = [];
    for (const el of all) {
      const tag = el.tagName.toLowerCase();
      if (tag === "script" || tag === "style" || tag === "noscript" || tag === "svg" || tag === "path") continue;
      if (interactiveOnly && !isInteractiveTag(el)) continue;

      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity || "1") === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;

      const name = getName(el);
      const role = (el.getAttribute("role") || tag).toLowerCase();
      const testId = el.getAttribute("data-testid") || "";
      const hay = [name, role, testId, el.id || "", el.getAttribute("placeholder") || ""].join(" ").toLowerCase();

      let score = 0;
      const nameLower = name.toLowerCase();
      if (nameLower === q) score = 100;
      else if (nameLower.startsWith(q)) score = 80;
      else if (nameLower.includes(q)) score = 65;
      else if (hay.includes(q)) score = 50;
      else if (qTokens.length > 1 && qTokens.every((t) => hay.includes(t))) score = 40;
      if (score === 0) continue;
      if (isInteractiveTag(el)) score += 10;

      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const inViewport = cx >= 0 && cy >= 0 && cx <= window.innerWidth && cy <= window.innerHeight;
      const obscured = inViewport ? !ownsHit(el, deepHit(cx, cy)) : false;

      scored.push({
        score,
        tag,
        role,
        name: name.slice(0, 120),
        selector: buildSelector(el),
        visible: true,
        obscured,
        rect: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
      });
    }

    scored.sort((a, b) => b.score - a.score || (a.obscured ? 1 : 0) - (b.obscured ? 1 : 0));
    return scored.slice(0, limit);
  })()`;
}
