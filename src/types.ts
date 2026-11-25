export interface RectInfo {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowInfo {
  id: number;
  title: string;
  ownerPid: number;
  ownerName: string;
  bundleId?: string | null;
  active: boolean;
  bounds: RectInfo;
}

export interface AppInfo {
  pid: number;
  name: string;
  bundleId?: string | null;
  active: boolean;
  windows: WindowInfo[];
}

export interface PermissionStatus {
  axTrusted: boolean;
  screenRecording: boolean;
  executablePath: string;
  osVersion: string;
  aborted?: boolean;
  guardTakeover?: boolean;
}

export interface RawAXNode {
  nativeId: string;
  role: string;
  subrole?: string | null;
  title?: string | null;
  description?: string | null;
  value?: string | null;
  identifier?: string | null;
  enabled?: boolean | null;
  focused?: boolean | null;
  selected?: boolean | null;
  expanded?: boolean | null;
  actions: string[];
  bounds?: RectInfo | null;
  children: RawAXNode[];
}

export interface AXSnapshotResult {
  snapshotId: string;
  window: WindowInfo;
  nodeCount: number;
  truncated: boolean;
  root: RawAXNode;
}

export interface CaptureResult {
  filepath: string;
  width: number;
  height: number;
  logicalWidth: number;
  logicalHeight: number;
  mimeType: string;
  base64: string;
}

export interface NormalizedAXNode {
  role: string;
  name?: string;
  value?: string;
  description?: string;
  identifier?: string;
  enabled?: boolean;
  focused?: boolean;
  selected?: boolean;
  expanded?: boolean;
  actions: string[];
  bounds?: RectInfo;
  nativeId?: string;
  backendDOMNodeId?: number;
  children: NormalizedAXNode[];
}

export interface RefTarget {
  ref: string;
  role: string;
  name?: string;
  nativeId?: string;
  backendDOMNodeId?: number;
  bounds?: RectInfo;
  actions: string[];
}

export interface FormattedAXTree {
  snapshotId: string;
  text: string;
  isDiff: boolean;
  totalNodes: number;
  refs: Map<string, RefTarget>;
  lines: string[];
}

export interface ChromeTabInfo {
  tabId: number;
  windowId: number;
  title: string;
  url: string;
  active: boolean;
  groupId?: number;
  claimed?: boolean;
}

export interface ImageOutput {
  base64: string;
  mimeType: string;
  filepath?: string;
  label?: string;
}

export interface ReplExecutionResult {
  text: string;
  images: ImageOutput[];
  lastValue: unknown;
  elapsedMs: number;
}
