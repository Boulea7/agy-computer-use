import AppKit
import Carbon.HIToolbox
import CoreGraphics
import Foundation

enum InputEngine {
    static func toGlobalPoint(windowId: Int?, x: Double, y: Double) throws -> CGPoint {
        if let wid = windowId {
            let win = try WindowManager.getWindow(windowId: wid)
            return CGPoint(x: win.bounds.x + x, y: win.bounds.y + y)
        }
        return CGPoint(x: x, y: y)
    }

    static func click(
        windowId: Int?,
        x: Double,
        y: Double,
        button: String = "left",
        count: Int = 1,
        key: String? = nil,
        restoreCursor: Bool = false
    ) throws {
        try Permissions.requireAccessibility()
        try AbortState.shared.check()
        let savedCursor = restoreCursor ? CGEvent(source: nil)?.location : nil
        if let wid = windowId {
            _ = try WindowManager.activateWindow(windowId: wid)
            usleep(60_000)
        }
        let pt = try toGlobalPoint(windowId: windowId, x: x, y: y)
        let flags = parseModifierFlags(key)

        let (downType, upType, cgButton): (CGEventType, CGEventType, CGMouseButton) = {
            switch button.lowercased() {
            case "right":
                return (.rightMouseDown, .rightMouseUp, .right)
            case "middle":
                return (.otherMouseDown, .otherMouseUp, .center)
            default:
                return (.leftMouseDown, .leftMouseUp, .left)
            }
        }()

        if let move = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: cgButton) {
            move.flags = flags
            move.post(tap: .cghidEventTap)
            AbortState.shared.recordAgentPointer(pt)
            usleep(20_000)
        }

        Task { @MainActor in
            HUDManager.shared.showClickRipple(at: pt)
        }

        let clicks = max(1, min(count, 3))
        for i in 1...clicks {
            guard let down = CGEvent(mouseEventSource: nil, mouseType: downType, mouseCursorPosition: pt, mouseButton: cgButton),
                  let up = CGEvent(mouseEventSource: nil, mouseType: upType, mouseCursorPosition: pt, mouseButton: cgButton) else {
                throw BridgeError(code: "EVENT_CREATE_FAILED", message: "Failed to construct CGEvent mouse click.")
            }
            down.setIntegerValueField(.mouseEventClickState, value: Int64(i))
            up.setIntegerValueField(.mouseEventClickState, value: Int64(i))
            down.flags = flags
            up.flags = flags
            down.post(tap: .cghidEventTap)
            usleep(25_000)
            up.post(tap: .cghidEventTap)
            usleep(30_000)
        }

        if let saved = savedCursor, !AbortState.shared.isAborted() {
            if let backMove = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: saved, mouseButton: .left) {
                backMove.post(tap: .cghidEventTap)
                AbortState.shared.recordAgentPointer(saved)
            }
        }
    }

    static func move(windowId: Int?, x: Double, y: Double) throws {
        try Permissions.requireAccessibility()
        try AbortState.shared.check()
        let pt = try toGlobalPoint(windowId: windowId, x: x, y: y)
        guard let ev = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left) else {
            throw BridgeError(code: "EVENT_CREATE_FAILED", message: "Failed to construct CGEvent mouse move.")
        }
        ev.post(tap: .cghidEventTap)
        AbortState.shared.recordAgentPointer(pt)
    }

    static func drag(windowId: Int?, fromX: Double, fromY: Double, toX: Double, toY: Double, steps: Int = 12) throws {
        try Permissions.requireAccessibility()
        try AbortState.shared.check()
        if let wid = windowId {
            _ = try WindowManager.activateWindow(windowId: wid)
            usleep(60_000)
        }
        let start = try toGlobalPoint(windowId: windowId, x: fromX, y: fromY)
        let end = try toGlobalPoint(windowId: windowId, x: toX, y: toY)

        if let move = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: start, mouseButton: .left) {
            move.post(tap: .cghidEventTap)
            usleep(20_000)
        }
        guard let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: start, mouseButton: .left) else {
            throw BridgeError(code: "EVENT_CREATE_FAILED", message: "Failed to create drag start event.")
        }
        down.post(tap: .cghidEventTap)
        usleep(30_000)

        let totalSteps = max(2, min(steps, 60))
        for step in 1...totalSteps {
            if AbortState.shared.isAborted() {
                if let cancelUp = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: end, mouseButton: .left) {
                    cancelUp.post(tap: .cghidEventTap)
                }
                throw BridgeError(code: "USER_ABORTED", message: "Cancelled via Escape key.")
            }
            let t = Double(step) / Double(totalSteps)
            let p = CGPoint(x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t)
            if let dragEv = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: p, mouseButton: .left) {
                dragEv.post(tap: .cghidEventTap)
            }
            usleep(10_000)
        }

        guard let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: end, mouseButton: .left) else {
            throw BridgeError(code: "EVENT_CREATE_FAILED", message: "Failed to create drag end event.")
        }
        up.post(tap: .cghidEventTap)
    }

    static func scroll(windowId: Int?, x: Double, y: Double, deltaX: Int, deltaY: Int, restoreCursor: Bool = false) throws {
        try Permissions.requireAccessibility()
        try AbortState.shared.check()
        let savedCursor = restoreCursor ? CGEvent(source: nil)?.location : nil
        if let wid = windowId {
            _ = try WindowManager.activateWindow(windowId: wid)
            usleep(40_000)
        }
        let pt = try toGlobalPoint(windowId: windowId, x: x, y: y)
        if let move = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left) {
            move.post(tap: .cghidEventTap)
            AbortState.shared.recordAgentPointer(pt)
            usleep(15_000)
        }
        guard let ev = CGEvent(
            scrollWheelEvent2Source: nil,
            units: .pixel,
            wheelCount: 2,
            wheel1: Int32(-deltaY),
            wheel2: Int32(-deltaX),
            wheel3: 0
        ) else {
            throw BridgeError(code: "EVENT_CREATE_FAILED", message: "Failed to create scroll wheel event.")
        }
        ev.post(tap: .cghidEventTap)

        if let saved = savedCursor, !AbortState.shared.isAborted() {
            usleep(15_000)
            if let backMove = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: saved, mouseButton: .left) {
                backMove.post(tap: .cghidEventTap)
                AbortState.shared.recordAgentPointer(saved)
            }
        }
    }

    static func typeText(windowId: Int?, text: String) throws {
        try Permissions.requireAccessibility()
        try AbortState.shared.check()
        if let wid = windowId {
            _ = try WindowManager.activateWindow(windowId: wid)
            usleep(60_000)
        }
        let utf16 = Array(text.utf16)
        let chunkSize = 16
        var idx = 0
        while idx < utf16.count {
            try AbortState.shared.check()
            let end = min(idx + chunkSize, utf16.count)
            var slice = Array(utf16[idx..<end])
            guard let down = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true),
                  let up = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: false) else {
                throw BridgeError(code: "EVENT_CREATE_FAILED", message: "Failed to create Unicode keyboard event.")
            }
            down.keyboardSetUnicodeString(stringLength: slice.count, unicodeString: &slice)
            up.keyboardSetUnicodeString(stringLength: slice.count, unicodeString: &slice)
            down.post(tap: .cghidEventTap)
            up.post(tap: .cghidEventTap)
            usleep(12_000)
            idx = end
        }
    }

    static func pressKey(windowId: Int?, chord: String, background: Bool = false) throws {
        try Permissions.requireAccessibility()
        try AbortState.shared.check()
        var targetPid: pid_t?
        if let wid = windowId {
            if background {
                let win = try WindowManager.getWindow(windowId: wid)
                targetPid = pid_t(win.ownerPid)
            } else {
                _ = try WindowManager.activateWindow(windowId: wid)
                usleep(60_000)
            }
        }
        let parts = chord
            .split(separator: "+")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        guard !parts.isEmpty else {
            throw BridgeError(code: "INVALID_KEY", message: "Empty key chord.")
        }

        var flags: CGEventFlags = []
        var keyName: String?
        for token in parts {
            switch token.lowercased() {
            case "cmd", "command", "super", "super_l", "super_r", "meta":
                flags.insert(.maskCommand)
            case "ctrl", "control", "control_l", "control_r":
                flags.insert(.maskControl)
            case "alt", "option", "alt_l", "alt_r":
                flags.insert(.maskAlternate)
            case "shift", "shift_l", "shift_r":
                flags.insert(.maskShift)
            default:
                keyName = token
            }
        }

        guard let target = keyName, let (code, needsShift) = lookupKeyCode(target) else {
            throw BridgeError(code: "UNKNOWN_KEY", message: "Unsupported key name in chord '\(chord)'.")
        }
        if needsShift {
            flags.insert(.maskShift)
        }

        guard let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true),
              let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) else {
            throw BridgeError(code: "EVENT_CREATE_FAILED", message: "Failed to create key event for '\(chord)'.")
        }
        down.flags = flags
        up.flags = flags
        if let pid = targetPid {
            down.postToPid(pid)
            usleep(20_000)
            up.postToPid(pid)
        } else {
            down.post(tap: .cghidEventTap)
            usleep(20_000)
            up.post(tap: .cghidEventTap)
        }
    }

    static func clipboardRead() -> String {
        NSPasteboard.general.string(forType: .string) ?? ""
    }

    static func clipboardWrite(_ text: String) {
        let pb = NSPasteboard.general
        pb.clearContents()
        pb.setString(text, forType: .string)
    }

    private static func parseModifierFlags(_ chord: String?) -> CGEventFlags {
        guard let chord, !chord.isEmpty else { return [] }
        var flags: CGEventFlags = []
        for token in chord.split(separator: "+").map({ $0.trimmingCharacters(in: .whitespaces).lowercased() }) {
            switch token {
            case "cmd", "command", "super", "meta": flags.insert(.maskCommand)
            case "ctrl", "control": flags.insert(.maskControl)
            case "alt", "option": flags.insert(.maskAlternate)
            case "shift": flags.insert(.maskShift)
            default: break
            }
        }
        return flags
    }

    private static func lookupKeyCode(_ raw: String) -> (CGKeyCode, Bool)? {
        let lower = raw.lowercased()
        let special: [String: (Int, Bool)] = [
            "return": (kVK_Return, false),
            "enter": (kVK_Return, false),
            "kp_enter": (kVK_ANSI_KeypadEnter, false),
            "tab": (kVK_Tab, false),
            "space": (kVK_Space, false),
            " ": (kVK_Space, false),
            "escape": (kVK_Escape, false),
            "esc": (kVK_Escape, false),
            "backspace": (kVK_Delete, false),
            "delete": (kVK_ForwardDelete, false),
            "up": (kVK_UpArrow, false),
            "down": (kVK_DownArrow, false),
            "left": (kVK_LeftArrow, false),
            "right": (kVK_RightArrow, false),
            "home": (kVK_Home, false),
            "end": (kVK_End, false),
            "page_up": (kVK_PageUp, false),
            "pageup": (kVK_PageUp, false),
            "page_down": (kVK_PageDown, false),
            "pagedown": (kVK_PageDown, false),
            "f1": (kVK_F1, false),
            "f2": (kVK_F2, false),
            "f3": (kVK_F3, false),
            "f4": (kVK_F4, false),
            "f5": (kVK_F5, false),
            "f6": (kVK_F6, false),
            "f7": (kVK_F7, false),
            "f8": (kVK_F8, false),
            "f9": (kVK_F9, false),
            "f10": (kVK_F10, false),
            "f11": (kVK_F11, false),
            "f12": (kVK_F12, false),
            "minus": (kVK_ANSI_Minus, false),
            "-": (kVK_ANSI_Minus, false),
            "equal": (kVK_ANSI_Equal, false),
            "=": (kVK_ANSI_Equal, false),
            "period": (kVK_ANSI_Period, false),
            ".": (kVK_ANSI_Period, false),
            "comma": (kVK_ANSI_Comma, false),
            ",": (kVK_ANSI_Comma, false),
            "slash": (kVK_ANSI_Slash, false),
            "/": (kVK_ANSI_Slash, false),
            "backslash": (kVK_ANSI_Backslash, false),
            "\\": (kVK_ANSI_Backslash, false),
            "semicolon": (kVK_ANSI_Semicolon, false),
            ";": (kVK_ANSI_Semicolon, false),
            "grave": (kVK_ANSI_Grave, false),
            "`": (kVK_ANSI_Grave, false),
            "bracketleft": (kVK_ANSI_LeftBracket, false),
            "[": (kVK_ANSI_LeftBracket, false),
            "bracketright": (kVK_ANSI_RightBracket, false),
            "]": (kVK_ANSI_RightBracket, false),
            "apostrophe": (kVK_ANSI_Quote, false),
            "'": (kVK_ANSI_Quote, false)
        ]
        if let hit = special[lower] {
            return (CGKeyCode(hit.0), hit.1)
        }

        let letters: [Character: Int] = [
            "a": kVK_ANSI_A, "b": kVK_ANSI_B, "c": kVK_ANSI_C, "d": kVK_ANSI_D,
            "e": kVK_ANSI_E, "f": kVK_ANSI_F, "g": kVK_ANSI_G, "h": kVK_ANSI_H,
            "i": kVK_ANSI_I, "j": kVK_ANSI_J, "k": kVK_ANSI_K, "l": kVK_ANSI_L,
            "m": kVK_ANSI_M, "n": kVK_ANSI_N, "o": kVK_ANSI_O, "p": kVK_ANSI_P,
            "q": kVK_ANSI_Q, "r": kVK_ANSI_R, "s": kVK_ANSI_S, "t": kVK_ANSI_T,
            "u": kVK_ANSI_U, "v": kVK_ANSI_V, "w": kVK_ANSI_W, "x": kVK_ANSI_X,
            "y": kVK_ANSI_Y, "z": kVK_ANSI_Z,
            "0": kVK_ANSI_0, "1": kVK_ANSI_1, "2": kVK_ANSI_2, "3": kVK_ANSI_3,
            "4": kVK_ANSI_4, "5": kVK_ANSI_5, "6": kVK_ANSI_6, "7": kVK_ANSI_7,
            "8": kVK_ANSI_8, "9": kVK_ANSI_9
        ]
        if raw.count == 1, let ch = lower.first, let code = letters[ch] {
            let needsShift = raw.first?.isUppercase ?? false
            return (CGKeyCode(code), needsShift)
        }
        return nil
    }
}
