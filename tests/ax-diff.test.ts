import assert from "node:assert/strict";
import test from "node:test";
import {
  AXDiffStore,
  normalizeCDPAXTree,
  normalizeMacOSAXTree,
  pruneAXTree,
  type CDPAXNode,
} from "../src/core/ax-diff.js";
import type { RawAXNode } from "../src/types.js";

test("pruneAXTree collapses empty AXGroup wrappers and preserves controls", () => {
  const raw: RawAXNode = {
    nativeId: "n1",
    role: "AXWindow",
    title: "Calculator",
    actions: ["AXRaise"],
    children: [
      {
        nativeId: "n2",
        role: "AXGroup",
        actions: [],
        children: [
          {
            nativeId: "n3",
            role: "AXGroup",
            actions: [],
            children: [],
          },
          {
            nativeId: "n4",
            role: "AXButton",
            title: "7",
            actions: ["AXPress"],
            bounds: { x: 10, y: 20, width: 40, height: 30 },
            children: [],
          },
        ],
      },
    ],
  };

  const normalized = normalizeMacOSAXTree(raw);
  const [pruned] = pruneAXTree(normalized);
  assert.equal(pruned.role, "Window");
  assert.equal(pruned.children.length, 1);
  assert.equal(pruned.children[0].role, "Button");
  assert.equal(pruned.children[0].name, "7");
  assert.equal(pruned.children[0].nativeId, "n4");
});

test("normalizeCDPAXTree handles ignored nodes and maps interactive roles", () => {
  const cdpNodes: CDPAXNode[] = [
    {
      nodeId: "1",
      role: { value: "RootWebArea" },
      name: { value: "Demo Page" },
      childIds: ["2"],
    },
    {
      nodeId: "2",
      ignored: true,
      role: { value: "generic" },
      parentId: "1",
      childIds: ["3", "4"],
    },
    {
      nodeId: "3",
      role: { value: "textbox" },
      name: { value: "Email" },
      value: { value: "user@example.com" },
      backendDOMNodeId: 101,
      parentId: "2",
      childIds: [],
    },
    {
      nodeId: "4",
      role: { value: "button" },
      name: { value: "Submit" },
      backendDOMNodeId: 102,
      parentId: "2",
      childIds: [],
    },
  ];

  const root = normalizeCDPAXTree(cdpNodes);
  const [pruned] = pruneAXTree(root);
  assert.equal(pruned.role, "RootWebArea");
  assert.equal(pruned.children.length, 2);
  assert.equal(pruned.children[0].backendDOMNodeId, 101);
  assert.equal(pruned.children[1].role, "button");
  assert.ok(pruned.children[1].actions.includes("press"));
});

test("AXDiffStore emits incremental diff on minor change and no-change summary when identical", () => {
  const store = new AXDiffStore();

  const makeTree = (statusText: string) =>
    normalizeMacOSAXTree({
      nativeId: "n1",
      role: "AXWindow",
      title: "App",
      actions: [],
      children: Array.from({ length: 10 }, (_, idx) => ({
        nativeId: `n${idx + 2}`,
        role: "AXButton",
        title: idx === 9 ? statusText : `Btn ${idx}`,
        actions: ["AXPress"],
        children: [],
      })),
    });

  const first = store.format({
    targetKey: "window:1",
    snapshotId: "snap_1",
    header: "[Window 1]",
    root: makeTree("Idle"),
  });
  assert.equal(first.isDiff, false);
  assert.equal(first.refs.size, 11);
  assert.match(first.text, /e11 \[Button\] "Idle"/);

  const second = store.format({
    targetKey: "window:1",
    snapshotId: "snap_2",
    header: "[Window 1]",
    root: makeTree("Idle"),
  });
  assert.equal(second.isDiff, true);
  assert.match(second.text, /no AX changes since snap_1/);

  const third = store.format({
    targetKey: "window:1",
    snapshotId: "snap_3",
    header: "[Window 1]",
    root: makeTree("Done"),
  });
  assert.equal(third.isDiff, true);
  assert.match(third.text, /\[diff vs snap_2\]/);
  assert.match(third.text, /- .*Idle/);
  assert.match(third.text, /\+ .*Done/);
  assert.match(third.text, /unchanged lines/);

  const filtered = store.format({
    targetKey: "window:1",
    snapshotId: "snap_4",
    header: "[Window 1]",
    root: makeTree("Done"),
    query: "Done",
  });
  assert.equal(filtered.isDiff, false);
  assert.equal(filtered.refs.size, 2);
});

test("AXDiffStore recycles stable refs when new elements are inserted near the top", () => {
  const store = new AXDiffStore();
  const baseChildren = Array.from({ length: 10 }, (_, idx) => ({
    role: "listitem",
    name: `Item ${idx}`,
    backendDOMNodeId: 200 + idx,
    actions: [] as string[],
    children: [],
  }));

  const first = store.format({
    targetKey: "tab:1",
    snapshotId: "web_1",
    header: "[Tab 1]",
    root: {
      role: "RootWebArea",
      name: "Page",
      backendDOMNodeId: 1,
      actions: [],
      children: [
        { role: "textbox", name: "Input", backendDOMNodeId: 10, actions: [], children: [] },
        ...baseChildren,
      ],
    },
  });
  assert.equal(first.isDiff, false);
  const lastRefBefore = [...first.refs.entries()].find(([, v]) => v.name === "Item 9")?.[0];
  assert.equal(lastRefBefore, "e12");

  // Insert a StaticText node inside the textbox near the top; existing items must keep their refs!
  const second = store.format({
    targetKey: "tab:1",
    snapshotId: "web_2",
    header: "[Tab 1]",
    root: {
      role: "RootWebArea",
      name: "Page",
      backendDOMNodeId: 1,
      actions: [],
      children: [
        {
          role: "textbox",
          name: "Input",
          value: "Hello",
          backendDOMNodeId: 10,
          actions: [],
          children: [{ role: "StaticText", name: "Hello", backendDOMNodeId: 11, actions: [], children: [] }],
        },
        ...baseChildren,
      ],
    },
  });
  assert.equal(second.isDiff, true);
  assert.match(second.text, /\[diff vs web_1\]/);
  const lastRefAfter = [...second.refs.entries()].find(([, v]) => v.name === "Item 9")?.[0];
  assert.equal(lastRefAfter, "e12");
  assert.match(second.text, /\+ .*StaticText.*Hello/);
});
