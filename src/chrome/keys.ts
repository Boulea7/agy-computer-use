const KEY_CODE_MAP: Record<string, { key: string; code: string; keyCode: number }> = {
  return: { key: "Enter", code: "Enter", keyCode: 13 },
  enter: { key: "Enter", code: "Enter", keyCode: 13 },
  tab: { key: "Tab", code: "Tab", keyCode: 9 },
  escape: { key: "Escape", code: "Escape", keyCode: 27 },
  esc: { key: "Escape", code: "Escape", keyCode: 27 },
  backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  delete: { key: "Delete", code: "Delete", keyCode: 46 },
  space: { key: " ", code: "Space", keyCode: 32 },
  up: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  down: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  left: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  right: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  home: { key: "Home", code: "Home", keyCode: 36 },
  end: { key: "End", code: "End", keyCode: 35 },
  page_up: { key: "PageUp", code: "PageUp", keyCode: 33 },
  page_down: { key: "PageDown", code: "PageDown", keyCode: 34 },
};

export function parseCdpModifiers(chord?: string): number {
  if (!chord) return 0;
  let mask = 0;
  for (const part of chord.split("+").map((s) => s.trim().toLowerCase())) {
    if (part === "alt" || part === "option") mask |= 1;
    if (part === "ctrl" || part === "control") mask |= 2;
    if (part === "meta" || part === "cmd" || part === "command" || part === "super") mask |= 4;
    if (part === "shift") mask |= 8;
  }
  return mask;
}

export function parseCdpKeyChord(chord: string): { key: string; code: string; keyCode: number; modifiers: number } {
  const parts = chord
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  let modifiers = 0;
  let primary = "";
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "alt" || lower === "option") modifiers |= 1;
    else if (lower === "ctrl" || lower === "control") modifiers |= 2;
    else if (lower === "meta" || lower === "cmd" || lower === "command" || lower === "super") modifiers |= 4;
    else if (lower === "shift") modifiers |= 8;
    else primary = part;
  }

  const lowerPrimary = primary.toLowerCase();
  if (KEY_CODE_MAP[lowerPrimary]) {
    return { ...KEY_CODE_MAP[lowerPrimary], modifiers };
  }
  if (primary.length === 1) {
    const upper = primary.toUpperCase();
    const charCode = upper.charCodeAt(0);
    const code = /[A-Z]/.test(upper) ? `Key${upper}` : /[0-9]/.test(upper) ? `Digit${upper}` : primary;
    return { key: primary, code, keyCode: charCode, modifiers };
  }
  return { key: primary, code: primary, keyCode: 0, modifiers };
}
