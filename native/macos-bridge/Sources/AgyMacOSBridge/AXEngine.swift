import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

enum AXHelpers {
    private static let snapshotAttributes: [String] = [
        kAXRoleAttribute,
        kAXSubroleAttribute,
        kAXTitleAttribute,
        kAXDescriptionAttribute,
        kAXValueAttribute,
        kAXIdentifierAttribute,
        kAXEnabledAttribute,
        kAXFocusedAttribute,
        kAXSelectedAttribute,
        kAXExpandedAttribute,
        kAXPositionAttribute,
        kAXSizeAttribute,
    ]

    /// Batch-fetch multiple AX attributes in one Mach IPC call to avoid 12x round-trip overhead per node.
    static func copyMultipleAttributes(_ el: AXUIElement, _ attrs: [String]) -> [String: AnyObject] {
        var valuesRef: CFArray?
        let err = AXUIElementCopyMultipleAttributeValues(
            el,
            attrs as CFArray,
            AXCopyMultipleAttributeOptions(rawValue: 0),
            &valuesRef
        )
        guard err == .success, let arr = valuesRef as? [AnyObject] else {
            return [:]
        }

        var result: [String: AnyObject] = [:]
        let count = min(attrs.count, arr.count)
        for i in 0..<count {
            let raw = arr[i]
            if raw is NSNull { continue }
            if CFGetTypeID(raw) == AXValueGetTypeID() {
                let axVal = raw as! AXValue
                if AXValueGetType(axVal) == .axError { continue }
            }
            result[attrs[i]] = raw
        }
        return result
    }

    static func stringFrom(_ raw: AnyObject?) -> String? {
        guard let raw else { return nil }
        if let str = raw as? String {
            return str.isEmpty ? nil : str
        }
        if let attrStr = raw as? NSAttributedString {
            let str = attrStr.string
            return str.isEmpty ? nil : str
        }
        if let num = raw as? NSNumber {
            return num.stringValue
        }
        return nil
    }

    static func boolFrom(_ raw: AnyObject?) -> Bool? {
        guard let num = raw as? NSNumber else { return nil }
        return num.boolValue
    }

    static func pointFrom(_ raw: AnyObject?) -> CGPoint? {
        guard let raw, CFGetTypeID(raw) == AXValueGetTypeID() else { return nil }
        let axVal = raw as! AXValue
        var pt = CGPoint.zero
        return AXValueGetValue(axVal, .cgPoint, &pt) ? pt : nil
    }

    static func sizeFrom(_ raw: AnyObject?) -> CGSize? {
        guard let raw, CFGetTypeID(raw) == AXValueGetTypeID() else { return nil }
        let axVal = raw as! AXValue
        var sz = CGSize.zero
        return AXValueGetValue(axVal, .cgSize, &sz) ? sz : nil
    }

    static func stringAttribute(_ el: AXUIElement, _ attr: String) -> String? {
        var value: AnyObject?
        let err = AXUIElementCopyAttributeValue(el, attr as CFString, &value)
        guard err == .success else { return nil }
        return stringFrom(value)
    }

    static func boolAttribute(_ el: AXUIElement, _ attr: String) -> Bool? {
        var value: AnyObject?
        let err = AXUIElementCopyAttributeValue(el, attr as CFString, &value)
        guard err == .success else { return nil }
        return boolFrom(value)
    }

    static func pointAttribute(_ el: AXUIElement, _ attr: String) -> CGPoint? {
        var value: AnyObject?
        let err = AXUIElementCopyAttributeValue(el, attr as CFString, &value)
        guard err == .success else { return nil }
        return pointFrom(value)
    }

    static func sizeAttribute(_ el: AXUIElement, _ attr: String) -> CGSize? {
        var value: AnyObject?
        let err = AXUIElementCopyAttributeValue(el, attr as CFString, &value)
        guard err == .success else { return nil }
        return sizeFrom(value)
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

    static func snapshotNodeAttrs(_ el: AXUIElement) -> [String: AnyObject] {
        copyMultipleAttributes(el, snapshotAttributes)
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

            let attrs = AXHelpers.snapshotNodeAttrs(el)
            let role = AXHelpers.stringFrom(attrs[kAXRoleAttribute]) ?? "AXUnknown"
            let subrole = AXHelpers.stringFrom(attrs[kAXSubroleAttribute])
            let title = AXHelpers.stringFrom(attrs[kAXTitleAttribute])
            let desc = AXHelpers.stringFrom(attrs[kAXDescriptionAttribute])
            var rawVal = AXHelpers.stringFrom(attrs[kAXValueAttribute])
            if let v = rawVal, v.count > 240 {
                rawVal = String(v.prefix(240)) + "..."
            }
            let identifier = AXHelpers.stringFrom(attrs[kAXIdentifierAttribute])
            let enabled = AXHelpers.boolFrom(attrs[kAXEnabledAttribute])
            let focused = AXHelpers.boolFrom(attrs[kAXFocusedAttribute])
            let selected = AXHelpers.boolFrom(attrs[kAXSelectedAttribute])
            let expanded = AXHelpers.boolFrom(attrs[kAXExpandedAttribute])
            let actions = AXHelpers.actionNames(el)

            var relBounds: RectInfo?
            if let pos = AXHelpers.pointFrom(attrs[kAXPositionAttribute]),
               let sz = AXHelpers.sizeFrom(attrs[kAXSizeAttribute]),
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
