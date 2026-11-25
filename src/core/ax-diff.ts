import type {
  FormattedAXTree,
  NormalizedAXNode,
  RawAXNode,
  RefTarget,
} from "../types.js";

export interface CDPAXValue {
  type?: string;
  value?: unknown;
}

export interface CDPAXProperty {
  name: string;
  value?: CDPAXValue;
}

export interface CDPAXNode {
  nodeId: string;
  ignored?: boolean;
  role?: CDPAXValue;
  name?: CDPAXValue;
  description?: CDPAXValue;
  value?: CDPAXValue;
  properties?: CDPAXProperty[];
  parentId?: string;
  childIds?: string[];
  backendDOMNodeId?: number;
}

const TRANSPARENT_CONTAINERS = new Set([
  "axgroup",
  "axgeneric",
  "axscrollarea",
  "axsplitgroup",
  "axlayoutarea",
  "axlayoutitem",
  "generic",
  "none",
  "ignored",
  "div",
  "section",
  "region",
  "presentation",
  "inlineTextBox".toLowerCase(),
]);

const KEEP_SINGLE_CHILD_ROLES = new Set([
  "axwindow",
  "axsheet",
  "axdialog",
  "axwebarea",
  "rootwebarea",
  "webarea",
  "dialog",
  "alertdialog",
  "navigation",
  "main",
  "form",
]);

function cleanRole(role: string): string {
  return role.replace(/^AX/, "");
}

function truncateText(value: string | undefined | null, max = 140): string | undefined {
  if (!value) return undefined;
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return undefined;
  return normalized.length > max ? `${normalized.slice(0, max - 3)}...` : normalized;
}

export function normalizeMacOSAXTree(raw: RawAXNode): NormalizedAXNode {
  const name = truncateText(raw.title ?? raw.description);
  const value = truncateText(raw.value);
  const description = raw.title && raw.description && raw.title !== raw.description
    ? truncateText(raw.description)
    : undefined;

  return {
    role: cleanRole(raw.role || "Unknown"),
    name,
    value,
    description,
    identifier: raw.identifier ?? undefined,
    enabled: raw.enabled ?? undefined,
    focused: raw.focused ?? undefined,
    selected: raw.selected ?? undefined,
    expanded: raw.expanded ?? undefined,
    actions: raw.actions ?? [],
    bounds: raw.bounds ?? undefined,
    nativeId: raw.nativeId,
    children: (raw.children ?? []).map(normalizeMacOSAXTree),
  };
}

export function normalizeCDPAXTree(nodes: CDPAXNode[]): NormalizedAXNode {
  if (!nodes.length) {
    return { role: "RootWebArea", actions: [], children: [] };
  }

  const byId = new Map<string, CDPAXNode>();
  for (const node of nodes) {
    byId.set(node.nodeId, node);
  }

  const rootRaw = nodes.find((n) => !n.parentId || !byId.has(n.parentId)) ?? nodes[0];
  const visited = new Set<string>();

  const convert = (node: CDPAXNode): NormalizedAXNode | null => {
    if (visited.has(node.nodeId)) return null;
    visited.add(node.nodeId);

    const children: NormalizedAXNode[] = [];
    for (const cid of node.childIds ?? []) {
      const child = byId.get(cid);
      if (!child) continue;
      const converted = convert(child);
      if (converted) children.push(converted);
    }

    if (node.ignored) {
      if (children.length === 0) return null;
      if (children.length === 1) return children[0];
      return {
        role: "generic",
        actions: [],
        children,
      };
    }

    const props = new Map<string, unknown>();
    for (const p of node.properties ?? []) {
      props.set(p.name, p.value?.value);
    }

    const role = String(node.role?.value ?? "generic");
    const name = truncateText(node.name?.value != null ? String(node.name.value) : undefined);
    const value = truncateText(node.value?.value != null ? String(node.value.value) : undefined);
    const description = truncateText(
      node.description?.value != null ? String(node.description.value) : undefined
    );

    const actions: string[] = [];
    if (
      [
        "button",
        "link",
        "menuitem",
        "menuitemcheckbox",
        "menuitemradio",
        "checkbox",
        "radio",
        "tab",
        "switch",
        "combobox",
        "option",
      ].includes(role.toLowerCase())
    ) {
      actions.push("press");
    }

    return {
      role,
      name,
      value,
      description,
      enabled: props.get("disabled") === true ? false : undefined,
      focused: props.get("focused") === true ? true : undefined,
      selected: props.get("selected") === true ? true : undefined,
      expanded: typeof props.get("expanded") === "boolean" ? (props.get("expanded") as boolean) : undefined,
      actions,
      backendDOMNodeId: node.backendDOMNodeId,
      children,
    };
  };

  return convert(rootRaw) ?? { role: "RootWebArea", actions: [], children: [] };
}

function isMeaningfulNode(node: NormalizedAXNode): boolean {
  if (node.name || node.value || node.description) return true;
  if (node.focused || node.selected || node.expanded !== undefined) return true;
  if (node.actions.length > 0) return true;
  const lower = node.role.toLowerCase();
  if (KEEP_SINGLE_CHILD_ROLES.has(lower) || KEEP_SINGLE_CHILD_ROLES.has(`ax${lower}`)) return true;
  return !TRANSPARENT_CONTAINERS.has(lower) && !TRANSPARENT_CONTAINERS.has(`ax${lower}`);
}

export function pruneAXTree(node: NormalizedAXNode, depth = 0): NormalizedAXNode[] {
  const prunedChildren = node.children.flatMap((child) => pruneAXTree(child, depth + 1));

  if (depth === 0) {
    return [{ ...node, children: prunedChildren }];
  }

  const lower = node.role.toLowerCase();
  const meaningful = isMeaningfulNode(node);

  if (!meaningful && prunedChildren.length === 0) {
    return [];
  }

  if (
    !node.name &&
    !node.value &&
    node.actions.length === 0 &&
    !node.focused &&
    !node.selected &&
    !KEEP_SINGLE_CHILD_ROLES.has(lower) &&
    !KEEP_SINGLE_CHILD_ROLES.has(`ax${lower}`) &&
    (TRANSPARENT_CONTAINERS.has(lower) || TRANSPARENT_CONTAINERS.has(`ax${lower}`))
  ) {
    return prunedChildren;
  }

  return [{ ...node, children: prunedChildren }];
}

const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "textarea",
  "textfield",
  "searchfield",
  "checkbox",
  "radio",
  "radiobutton",
  "combobox",
  "listbox",
  "option",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "tab",
  "switch",
  "slider",
  "spinbutton",
  "popupbutton",
  "incrementor",
]);

function pruneInteractiveOnly(node: NormalizedAXNode, depth = 0): NormalizedAXNode | null {
  const keptChildren = node.children
    .map((c) => pruneInteractiveOnly(c, depth + 1))
    .filter((c): c is NormalizedAXNode => c !== null);

  const roleLower = node.role.toLowerCase();
  const isInteractive =
    INTERACTIVE_ROLES.has(roleLower) ||
    node.actions.length > 0 ||
    Boolean(node.focused);

  if (depth === 0 || isInteractive || keptChildren.length > 0) {
    return { ...node, children: keptChildren };
  }
  return null;
}

function filterTreeByQuery(node: NormalizedAXNode, queryLower: string): NormalizedAXNode | null {
  const hay = [node.role, node.name ?? "", node.value ?? "", node.description ?? "", node.identifier ?? ""]
    .join(" ")
    .toLowerCase();
  const selfMatches = hay.includes(queryLower);

  const matchingChildren = node.children
    .map((c) => filterTreeByQuery(c, queryLower))
    .filter((c): c is NormalizedAXNode => c !== null);

  if (selfMatches || matchingChildren.length > 0) {
    return {
      ...node,
      children: selfMatches ? node.children : matchingChildren,
    };
  }
  return null;
}

function formatNodeLine(ref: string, node: NormalizedAXNode, depth: number): string {
  const indent = "  ".repeat(Math.min(depth, 10));
  const parts: string[] = [`${indent}${ref} [${node.role}]`];
  if (node.name) parts.push(JSON.stringify(node.name));
  if (node.value !== undefined) parts.push(`val=${JSON.stringify(node.value)}`);
  if (node.description && node.description !== node.name) {
    parts.push(`desc=${JSON.stringify(node.description)}`);
  }

  const states: string[] = [];
  if (node.focused) states.push("focused");
  if (node.selected) states.push("selected");
  if (node.expanded === true) states.push("expanded");
  if (node.expanded === false) states.push("collapsed");
  if (node.enabled === false) states.push("disabled");
  if (states.length > 0) parts.push(`(${states.join(",")})`);

  if (node.bounds) {
    const b = node.bounds;
    parts.push(`@${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.width)}x${Math.round(b.height)}`);
  }

  if (node.actions.length > 0) {
    const cleanActions = node.actions
      .map((a) => a.replace(/^AX/, "").toLowerCase())
      .filter((a) => a !== "showmenu")
      .slice(0, 4);
    if (cleanActions.length > 0) {
      parts.push(`{${cleanActions.join(",")}}`);
    }
  }

  return parts.join(" ");
}

interface PreviousSnapshot {
  snapshotId: string;
  lines: string[];
  keyToRef: Map<string, string>;
  nextRefNum: number;
}

export class AXDiffStore {
  private readonly history = new Map<string, PreviousSnapshot>();

  format(options: {
    targetKey: string;
    snapshotId: string;
    header: string;
    root: NormalizedAXNode;
    disableDiff?: boolean;
    query?: string;
    interactiveOnly?: boolean;
  }): FormattedAXTree {
    const prunedRoot = pruneAXTree(options.root, 0)[0] ?? options.root;
    const interactiveRoot = options.interactiveOnly
      ? pruneInteractiveOnly(prunedRoot, 0) ?? { ...prunedRoot, children: [] }
      : prunedRoot;
    const isQuery = Boolean(options.query?.trim());
    const effectiveRoot = isQuery
      ? filterTreeByQuery(interactiveRoot, options.query!.trim().toLowerCase()) ?? {
          ...interactiveRoot,
          children: [],
        }
      : interactiveRoot;

    const historyKey = options.interactiveOnly ? `${options.targetKey}:i` : options.targetKey;
    const prev = this.history.get(historyKey);
    const canRecycleRefs = Boolean(prev && !options.disableDiff && !isQuery && prev.nextRefNum <= 5000);

    const refs = new Map<string, RefTarget>();
    const lines: string[] = [];
    const nextKeyToRef = new Map<string, string>();
    const usedRefs = new Set<string>();
    const domOccurrences = new Map<string, number>();
    let nextRefNum = canRecycleRefs && prev ? prev.nextRefNum : 1;
    let totalNodes = 0;

    const allocateRef = (nodeKey: string): string => {
      if (canRecycleRefs && prev) {
        const existing = prev.keyToRef.get(nodeKey);
        if (existing && !usedRefs.has(existing)) {
          usedRefs.add(existing);
          return existing;
        }
      }
      while (usedRefs.has(`e${nextRefNum}`)) {
        nextRefNum += 1;
      }
      const allocated = `e${nextRefNum}`;
      nextRefNum += 1;
      usedRefs.add(allocated);
      return allocated;
    };

    const walk = (node: NormalizedAXNode, depth: number, parentKey: string) => {
      totalNodes += 1;
      let baseKey: string;
      if (node.backendDOMNodeId !== undefined) {
        baseKey = `dom:${node.backendDOMNodeId}:${node.role}`;
      } else {
        const labelPart = node.identifier ?? node.name ?? "";
        baseKey = `${parentKey}/${node.role}:${labelPart}`;
      }
      const occ = (domOccurrences.get(baseKey) ?? 0) + 1;
      domOccurrences.set(baseKey, occ);
      const nodeKey = `${baseKey}#${occ}`;

      const ref = allocateRef(nodeKey);
      nextKeyToRef.set(nodeKey, ref);

      refs.set(ref, {
        ref,
        role: node.role,
        name: node.name,
        nativeId: node.nativeId,
        backendDOMNodeId: node.backendDOMNodeId,
        bounds: node.bounds,
        actions: node.actions,
      });
      lines.push(formatNodeLine(ref, node, depth));
      for (const child of node.children) {
        walk(child, depth + 1, nodeKey);
      }
    };

    walk(effectiveRoot, 0, "root");

    const shouldDiff = Boolean(prev && !options.disableDiff && !isQuery);

    if (!isQuery) {
      this.history.set(historyKey, {
        snapshotId: options.snapshotId,
        lines,
        keyToRef: nextKeyToRef,
        nextRefNum,
      });
    }

    if (shouldDiff && prev) {
      if (lines.length === prev.lines.length && lines.every((l, i) => l === prev.lines[i])) {
        return {
          snapshotId: options.snapshotId,
          text: `${options.header}\n(no AX changes since ${prev.snapshotId}; previous refs remain valid)`,
          isDiff: true,
          totalNodes,
          refs,
          lines,
        };
      }

      const deltaLines = computeSafeDiffLines(prev.lines, lines);
      if (deltaLines && deltaLines.length < Math.max(8, Math.floor(lines.length * 0.6))) {
        return {
          snapshotId: options.snapshotId,
          text: `${options.header} [diff vs ${prev.snapshotId}]\n${deltaLines.join("\n")}`,
          isDiff: true,
          totalNodes,
          refs,
          lines,
        };
      }
    }

    return {
      snapshotId: options.snapshotId,
      text: `${options.header}\n${lines.join("\n")}`,
      isDiff: false,
      totalNodes,
      refs,
      lines,
    };
  }

  clear(targetKey?: string): void {
    if (targetKey) {
      this.history.delete(targetKey);
      this.history.delete(`${targetKey}:i`);
    } else {
      this.history.clear();
    }
  }
}

function computeSafeDiffLines(prevLines: string[], nextLines: string[]): string[] | null {
  const prevSet = new Set(prevLines);
  const nextSet = new Set(nextLines);
  const out: string[] = [];

  // Emit removed lines first for clarity.
  for (const oldLine of prevLines) {
    if (!nextSet.has(oldLine)) {
      out.push(`- ${oldLine}`);
    }
  }

  let unchangedRun = 0;
  for (const newLine of nextLines) {
    if (prevSet.has(newLine)) {
      unchangedRun += 1;
    } else {
      if (unchangedRun > 0) {
        out.push(`  ... (${unchangedRun} unchanged lines)`);
        unchangedRun = 0;
      }
      out.push(`+ ${newLine}`);
    }
  }
  if (unchangedRun > 0) {
    out.push(`  ... (${unchangedRun} unchanged lines)`);
  }

  return out;
}
