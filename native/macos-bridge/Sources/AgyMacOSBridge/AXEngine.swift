import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

enum AXHelpers {
    static func stringAttribute(_ el: AXUIElement, _ attr: String) -> String? {
        var value: AnyObject?
        let err = AXUIElementCopyAttributeValue(el, attr as CFString, &value)
        guard err == .success, let value else { return nil }
        if let str = value as? String {
            return str.isEmpty ? nil : str
        }
        if let attrStr = value as? NSAttributedString {
            let str = attrStr.string
            return str.isEmpty ? nil : str
        }
        if let num = value as? NSNumber {
            return num.stringValue
        }
        return nil
    }

    static func boolAttribute(_ el: AXUIElement, _ attr: String) -> Bool? {
        var value: AnyObject?
        let err = AXUIElementCopyAttributeValue(el, attr as CFString, &value)
        guard err == .success, let num = value as? NSNumber else { return nil }
        return num.boolValue
    }

    static func pointAttribute(_ el: AXUIElement, _ attr: String) -> CGPoint? {
        var value: AnyObject?
        let err = AXUIElementCopyAttributeValue(el, attr as CFString, &value)
        guard err == .success, let value, CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
        let axVal = value as! AXValue
        var pt = CGPoint.zero
        return AXValueGetValue(axVal, .cgPoint, &pt) ? pt : nil
    }

    static func sizeAttribute(_ el: AXUIElement, _ attr: String) -> CGSize? {
        var value: AnyObject?
        let err = AXUIElementCopyAttributeValue(el, attr as CFString, &value)
        guard err == .success, let value, CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
        let axVal = value as! AXValue
        var sz = CGSize.zero
        return AXValueGetValue(axVal, .cgSize, &sz) ? sz : nil
    }

    static func actionNames(_ el: AXUIElement) -> [String] {
        var names: CFArray?
        let err = AXUIElementCopyActionNames(el, &names)
        guard err == .success, let arr = names as? [String] else { return [] }
        return arr
    }

    static func children(_ el: AXUIElement) -> [AXUIElement] {
        var value: AnyObject?
        let err = AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &value)
        if err == .success, let arr = value as? [AXUIElement], !arr.isEmpty {
            return arr
        }
        var visibleValue: AnyObject?
        let visErr = AXUIElementCopyAttributeValue(el, kAXVisibleChildrenAttribute as CFString, &visibleValue)
        if visErr == .success, let arr = visibleValue as? [AXUIElement] {
            return arr
        }
        return []
    }
}

final class AXSnapshotStore {
    struct StoredSnapshot {
        let snapshotId: String
        let windowId: Int
        let pid: pid_t
        let windowBounds: RectInfo
        let elements: [String: AXUIElement]
        let frames: [String: RectInfo]
    }

    static let shared = AXSnapshotStore()
    private var order: [String] = []
    private var snapshots: [String: StoredSnapshot] = [:]
    private let maxSnapshots = 30

    private init() {}

    func snapshot(windowId: Int, maxDepth: Int = 16, maxNodes: Int = 600) throws -> AXSnapshotResult {
        let win = try WindowManager.getWindow(windowId: windowId)
        let axWin = try WindowManager.findAXWindow(for: win)

        let snapshotId = "snap_" + UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(12)
        var counter = 0
        var truncated = false
        var elementsMap: [String: AXUIElement] = [:]
        var framesMap: [String: RectInfo] = [:]
        let visited = NSMutableSet()

        func walk(_ el: AXUIElement, depth: Int) -> RawAXNode? {
            if counter >= maxNodes {
                truncated = true
                return nil
            }
            if visited.contains(el) {
                return nil
            }
            visited.add(el)

            counter += 1
            let nativeId = "n\(counter)"
            elementsMap[nativeId] = el

            let role = AXHelpers.stringAttribute(el, kAXRoleAttribute) ?? "AXUnknown"
            let subrole = AXHelpers.stringAttribute(el, kAXSubroleAttribute)
            let title = AXHelpers.stringAttribute(el, kAXTitleAttribute)
            let desc = AXHelpers.stringAttribute(el, kAXDescriptionAttribute)
            var rawVal = AXHelpers.stringAttribute(el, kAXValueAttribute)
            if let v = rawVal, v.count > 240 {
                rawVal = String(v.prefix(240)) + "..."
            }
            let identifier = AXHelpers.stringAttribute(el, kAXIdentifierAttribute)
            let enabled = AXHelpers.boolAttribute(el, kAXEnabledAttribute)
            let focused = AXHelpers.boolAttribute(el, kAXFocusedAttribute)
            let selected = AXHelpers.boolAttribute(el, kAXSelectedAttribute)
            let expanded = AXHelpers.boolAttribute(el, kAXExpandedAttribute)
            let actions = AXHelpers.actionNames(el)

            var relBounds: RectInfo?
            if let pos = AXHelpers.pointAttribute(el, kAXPositionAttribute),
               let sz = AXHelpers.sizeAttribute(el, kAXSizeAttribute),
               sz.width > 0, sz.height > 0 {
                let rect = RectInfo(
                    x: (Double(pos.x) - win.bounds.x).rounded(),
                    y: (Double(pos.y) - win.bounds.y).rounded(),
                    width: Double(sz.width).rounded(),
                    height: Double(sz.height).rounded()
                )
                relBounds = rect
                framesMap[nativeId] = rect
            }

            var childNodes: [RawAXNode] = []
            if depth < maxDepth {
                for child in AXHelpers.children(el) {
                    if counter >= maxNodes {
                        truncated = true
                        break
                    }
                    if let parsed = walk(child, depth: depth + 1) {
                        childNodes.append(parsed)
                    }
                }
            }

            return RawAXNode(
                nativeId: nativeId,
                role: role,
                subrole: subrole,
                title: title,
                description: desc,
                value: rawVal,
                identifier: identifier,
                enabled: enabled,
                focused: focused,
                selected: selected,
                expanded: expanded,
                actions: actions,
                bounds: relBounds,
                children: childNodes
            )
        }

        guard let rootNode = walk(axWin, depth: 0) else {
            throw BridgeError(code: "AX_SNAPSHOT_EMPTY", message: "Failed to build AX tree for window \(windowId).")
        }

        let stored = StoredSnapshot(
            snapshotId: snapshotId,
            windowId: windowId,
            pid: pid_t(win.ownerPid),
            windowBounds: win.bounds,
            elements: elementsMap,
            frames: framesMap
        )
        snapshots[snapshotId] = stored
        order.append(snapshotId)
        while order.count > maxSnapshots {
            let oldest = order.removeFirst()
            snapshots.removeValue(forKey: oldest)
        }

        return AXSnapshotResult(
            snapshotId: snapshotId,
            window: win,
            nodeCount: counter,
            truncated: truncated,
            root: rootNode
        )
    }

    func resolve(snapshotId: String, windowId: Int, nativeId: String) throws -> (StoredSnapshot, AXUIElement, RectInfo?) {
        try Permissions.requireAccessibility()
        guard let snap = snapshots[snapshotId] else {
            throw BridgeError(
                code: "STALE_SNAPSHOT",
                message: "Snapshot '\(snapshotId)' is expired or unknown. Refresh window state before acting."
            )
        }
        guard snap.windowId == windowId else {
            throw BridgeError(
                code: "WINDOW_MISMATCH",
                message: "Snapshot '\(snapshotId)' belongs to window \(snap.windowId), not \(windowId)."
            )
        }
        guard let el = snap.elements[nativeId] else {
            throw BridgeError(
                code: "ELEMENT_NOT_FOUND",
                message: "Element '\(nativeId)' does not exist in snapshot '\(snapshotId)'."
            )
        }
        return (snap, el, snap.frames[nativeId])
    }

    func click(snapshotId: String, windowId: Int, nativeId: String, button: String = "left", count: Int = 1, key: String? = nil) throws -> [String: Any] {
        let (_, el, frame) = try resolve(snapshotId: snapshotId, windowId: windowId, nativeId: nativeId)

        if button == "left", count == 1, key == nil {
            let actions = AXHelpers.actionNames(el)
            if actions.contains(kAXPressAction as String) {
                let err = AXUIElementPerformAction(el, kAXPressAction as CFString)
                if err == .success {
                    return ["method": "ax_press", "nativeId": nativeId]
                }
            }
        }

        guard let rect = frame else {
            throw BridgeError(code: "ELEMENT_NO_BOUNDS", message: "Element '\(nativeId)' has no screen bounds for pointer click.")
        }
        let cx = rect.x + rect.width / 2.0
        let cy = rect.y + rect.height / 2.0
        try InputEngine.click(windowId: windowId, x: cx, y: cy, button: button, count: count, key: key)
        return ["method": "cgevent_fallback", "nativeId": nativeId, "x": cx, "y": cy]
    }

    func setValue(snapshotId: String, windowId: Int, nativeId: String, value: String) throws -> [String: Any] {
        let (_, el, _) = try resolve(snapshotId: snapshotId, windowId: windowId, nativeId: nativeId)
        _ = AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        let err = AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, value as CFString)
        if err != .success {
            throw BridgeError(
                code: "AX_SET_VALUE_FAILED",
                message: "AXUIElementSetAttributeValue failed on '\(nativeId)' (AXError=\(err.rawValue)). Try click + typeText instead."
            )
        }
        return ["method": "ax_set_value", "nativeId": nativeId]
    }

    func performAction(snapshotId: String, windowId: Int, nativeId: String, action: String) throws -> [String: Any] {
        let (_, el, _) = try resolve(snapshotId: snapshotId, windowId: windowId, nativeId: nativeId)
        let supported = AXHelpers.actionNames(el)
        let matched = supported.first {
            $0.caseInsensitiveCompare(action) == .orderedSame
                || $0.replacingOccurrences(of: "AX", with: "").caseInsensitiveCompare(action) == .orderedSame
        }
        guard let actionName = matched else {
            throw BridgeError(
                code: "UNSUPPORTED_ACTION",
                message: "Action '\(action)' not supported on '\(nativeId)'. Available: \(supported.joined(separator: ", "))"
            )
        }
        let err = AXUIElementPerformAction(el, actionName as CFString)
        if err != .success {
            throw BridgeError(code: "AX_ACTION_FAILED", message: "AXUIElementPerformAction('\(actionName)') failed (err=\(err.rawValue)).")
        }
        return ["method": "ax_action", "action": actionName, "nativeId": nativeId]
    }

    func focusElement(snapshotId: String, windowId: Int, nativeId: String) throws {
        let (_, el, frame) = try resolve(snapshotId: snapshotId, windowId: windowId, nativeId: nativeId)
        let err = AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        if err != .success, let rect = frame {
            try InputEngine.click(windowId: windowId, x: rect.x + rect.width / 2.0, y: rect.y + rect.height / 2.0)
        }
    }
}

struct MenuNode: Codable {
    let title: String
    let path: [String]
    let enabled: Bool
    let shortcut: String?
    let children: [MenuNode]
}

enum AXMenuEngine {
    private static func resolveTargetApp(windowId: Int?, pid: Int?) throws -> (pid_t, String) {
        try Permissions.requireAccessibility()
        if let pid {
            let app = NSRunningApplication(processIdentifier: pid_t(pid))
            return (pid_t(pid), app?.localizedName ?? "pid:\(pid)")
        }
        if let windowId {
            let win = try WindowManager.getWindow(windowId: windowId)
            return (pid_t(win.ownerPid), win.ownerName)
        }
        if let front = NSWorkspace.shared.frontmostApplication {
            return (front.processIdentifier, front.localizedName ?? front.bundleIdentifier ?? "Frontmost")
        }
        throw BridgeError(code: "NO_TARGET_APP", message: "No target window, pid, or frontmost application found.")
    }

    private static func menuBarElement(pid: pid_t) throws -> AXUIElement {
        let appEl = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(appEl, 0.15)
        var barRef: AnyObject?
        let err = AXUIElementCopyAttributeValue(appEl, kAXMenuBarAttribute as CFString, &barRef)
        guard err == .success, let barRef else {
            throw BridgeError(code: "MENU_BAR_UNAVAILABLE", message: "Menu bar unavailable for pid \(pid) (AXError=\(err.rawValue)).")
        }
        let barEl = barRef as! AXUIElement
        AXUIElementSetMessagingTimeout(barEl, 0.15)
        return barEl
    }

    private static func menuChildren(_ el: AXUIElement) -> [AXUIElement] {
        AXUIElementSetMessagingTimeout(el, 0.15)
        var out: [AXUIElement] = []
        for child in AXHelpers.children(el) {
            AXUIElementSetMessagingTimeout(child, 0.15)
            let role = AXHelpers.stringAttribute(child, kAXRoleAttribute) ?? ""
            if role == (kAXMenuRole as String) {
                for sub in AXHelpers.children(child) {
                    AXUIElementSetMessagingTimeout(sub, 0.15)
                    out.append(sub)
                }
            } else {
                out.append(child)
            }
        }
        return out
    }

    private static func readShortcut(_ el: AXUIElement) -> String? {
        guard let cmdChar = AXHelpers.stringAttribute(el, "AXMenuItemCmdChar"), !cmdChar.isEmpty else {
            return nil
        }
        return "⌘\(cmdChar)"
    }

    static func listMenus(windowId: Int?, pid: Int?, maxDepth: Int = 3) throws -> [String: Any] {
        let (targetPid, appName) = try resolveTargetApp(windowId: windowId, pid: pid)
        let bar = try menuBarElement(pid: targetPid)

        func walk(_ el: AXUIElement, prefix: [String], depth: Int) -> [MenuNode] {
            if depth > maxDepth { return [] }
            var nodes: [MenuNode] = []
            for item in menuChildren(el) {
                let title = (AXHelpers.stringAttribute(item, kAXTitleAttribute) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if title.isEmpty { continue }
                if depth == 0 && title == "Apple" { continue }
                let enabled = AXHelpers.boolAttribute(item, kAXEnabledAttribute) ?? true
                let path = prefix + [title]
                let children = depth < maxDepth ? walk(item, prefix: path, depth: depth + 1) : []
                nodes.append(MenuNode(title: title, path: path, enabled: enabled, shortcut: readShortcut(item), children: children))
            }
            return nodes
        }

        let menus = walk(bar, prefix: [], depth: 0)
        return [
            "pid": Int(targetPid),
            "appName": appName,
            "menus": menus
        ]
    }

    static func clickMenu(windowId: Int?, pid: Int?, path: [String]) throws -> [String: Any] {
        guard !path.isEmpty else {
            throw BridgeError(code: "INVALID_PARAMS", message: "Menu path cannot be empty.")
        }
        if path.first?.caseInsensitiveCompare("Apple") == .orderedSame {
            throw BridgeError(code: "BLOCKED_MENU", message: "Clicking items inside the system Apple menu is blocked for safety.")
        }

        let (targetPid, appName) = try resolveTargetApp(windowId: windowId, pid: pid)
        let bar = try menuBarElement(pid: targetPid)

        var currentContainer: AXUIElement = bar
        var matchedElement: AXUIElement?
        var resolvedPath: [String] = []

        for segment in path {
            let items = menuChildren(currentContainer)
            let exact = items.first {
                (AXHelpers.stringAttribute($0, kAXTitleAttribute) ?? "").caseInsensitiveCompare(segment) == .orderedSame
            }
            let partial = exact ?? items.first {
                (AXHelpers.stringAttribute($0, kAXTitleAttribute) ?? "").localizedCaseInsensitiveContains(segment)
            }
            guard let found = partial else {
                let available = items.compactMap { AXHelpers.stringAttribute($0, kAXTitleAttribute) }.filter { !$0.isEmpty }.prefix(15)
                throw BridgeError(
                    code: "MENU_ITEM_NOT_FOUND",
                    message: "Menu item '\(segment)' not found under '\(resolvedPath.joined(separator: " > "))'. Available: \(available.joined(separator: ", "))"
                )
            }
            let actualTitle = AXHelpers.stringAttribute(found, kAXTitleAttribute) ?? segment
            resolvedPath.append(actualTitle)
            matchedElement = found
            currentContainer = found
        }

        guard let target = matchedElement else {
            throw BridgeError(code: "MENU_ITEM_NOT_FOUND", message: "Target menu item not found.")
        }
        if AXHelpers.boolAttribute(target, kAXEnabledAttribute) == false {
            throw BridgeError(code: "MENU_ITEM_DISABLED", message: "Menu item '\(resolvedPath.joined(separator: " > "))' is disabled.")
        }
        let err = AXUIElementPerformAction(target, kAXPressAction as CFString)
        if err != .success {
            throw BridgeError(code: "MENU_CLICK_FAILED", message: "AXPress on menu item failed (AXError=\(err.rawValue)).")
        }
        return [
            "ok": true,
            "pid": Int(targetPid),
            "appName": appName,
            "clickedPath": resolvedPath
        ]
    }
}
