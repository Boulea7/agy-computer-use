import AppKit
import ApplicationServices
import Foundation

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

    /// Unwrap macOS AXMenu wrapper elements inside AXMenuBarItem / submenu items.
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
        return "Cmd+\(cmdChar)"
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
            "menus": menus,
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
            "clickedPath": resolvedPath,
        ]
    }
}
