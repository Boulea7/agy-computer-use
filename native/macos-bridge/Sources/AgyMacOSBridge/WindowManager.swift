import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

enum WindowManager {
    static func listWindows() -> [WindowInfo] {
        let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
        guard let rawList = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
            return []
        }

        let frontPid = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1
        let runningApps = Dictionary(
            uniqueKeysWithValues: NSWorkspace.shared.runningApplications.map { ($0.processIdentifier, $0) }
        )

        var windows: [WindowInfo] = []
        for entry in rawList {
            guard let layer = entry[kCGWindowLayer as String] as? Int, layer == 0 else { continue }
            guard let winId = entry[kCGWindowNumber as String] as? Int else { continue }
            guard let ownerPid = entry[kCGWindowOwnerPID as String] as? Int else { continue }
            guard let boundsDict = entry[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation: boundsDict),
                  bounds.width >= 20, bounds.height >= 20 else {
                continue
            }

            let ownerName = (entry[kCGWindowOwnerName as String] as? String) ?? "Unknown"
            let title = (entry[kCGWindowName as String] as? String) ?? ""
            let app = runningApps[pid_t(ownerPid)]

            windows.append(
                WindowInfo(
                    id: winId,
                    title: title,
                    ownerPid: ownerPid,
                    ownerName: ownerName,
                    bundleId: app?.bundleIdentifier,
                    active: pid_t(ownerPid) == frontPid,
                    bounds: RectInfo(
                        x: Double(bounds.origin.x),
                        y: Double(bounds.origin.y),
                        width: Double(bounds.size.width),
                        height: Double(bounds.size.height)
                    )
                )
            )
        }
        return enrichWindowTitlesViaAX(windows)
    }

    private static func enrichWindowTitlesViaAX(_ windows: [WindowInfo]) -> [WindowInfo] {
        guard AXIsProcessTrusted() else { return windows }

        let regularPids = Set(
            NSWorkspace.shared.runningApplications
                .filter { $0.activationPolicy == .regular }
                .map { Int($0.processIdentifier) }
        )

        var missingByPid: [Int: [Int]] = [:]
        for (idx, win) in windows.enumerated() where win.title.isEmpty && regularPids.contains(win.ownerPid) {
            missingByPid[win.ownerPid, default: []].append(idx)
        }
        guard !missingByPid.isEmpty else { return windows }

        let entries = Array(missingByPid)
        var resolvedTitles: [Int: String] = [:]
        let lock = NSLock()

        // Query each regular app in parallel so one slow AX responder cannot stall listWindows().
        DispatchQueue.concurrentPerform(iterations: entries.count) { slot in
            let (pid, indices) = entries[slot]
            let appEl = AXUIElementCreateApplication(pid_t(pid))
            AXUIElementSetMessagingTimeout(appEl, 0.15)
            var value: AnyObject?
            let err = AXUIElementCopyAttributeValue(appEl, kAXWindowsAttribute as CFString, &value)
            guard err == .success, let axWindows = value as? [AXUIElement], !axWindows.isEmpty else {
                return
            }

            let titleAttrs = [kAXTitleAttribute, kAXPositionAttribute, kAXSizeAttribute]
            let candidates: [(title: String, pos: CGPoint?, size: CGSize?)] = axWindows.compactMap { el in
                AXUIElementSetMessagingTimeout(el, 0.15)
                let attrs = AXHelpers.copyMultipleAttributes(el, titleAttrs)
                guard let t = AXHelpers.stringFrom(attrs[kAXTitleAttribute]), !t.isEmpty else { return nil }
                return (
                    title: t,
                    pos: AXHelpers.pointFrom(attrs[kAXPositionAttribute]),
                    size: AXHelpers.sizeFrom(attrs[kAXSizeAttribute])
                )
            }
            guard !candidates.isEmpty else { return }

            for idx in indices {
                let target = windows[idx]
                var bestTitle: String?
                var bestScore = Double.greatestFiniteMagnitude
                for cand in candidates {
                    var score = 0.0
                    if let p = cand.pos, let s = cand.size {
                        score = abs(Double(p.x) - target.bounds.x)
                            + abs(Double(p.y) - target.bounds.y)
                            + abs(Double(s.width) - target.bounds.width)
                            + abs(Double(s.height) - target.bounds.height)
                    } else if candidates.count == 1 && indices.count == 1 {
                        score = 0.0
                    } else {
                        score = 10_000.0
                    }
                    if score < bestScore {
                        bestScore = score
                        bestTitle = cand.title
                    }
                }
                if let resolvedTitle = bestTitle, bestScore < 40.0 || (candidates.count == 1 && indices.count == 1) {
                    lock.lock()
                    resolvedTitles[idx] = resolvedTitle
                    lock.unlock()
                }
            }
        }

        var updated = windows
        for (idx, resolvedTitle) in resolvedTitles {
            let target = updated[idx]
            updated[idx] = WindowInfo(
                id: target.id,
                title: resolvedTitle,
                ownerPid: target.ownerPid,
                ownerName: target.ownerName,
                bundleId: target.bundleId,
                active: target.active,
                bounds: target.bounds
            )
        }
        return updated
    }

    static func getWindow(windowId: Int) throws -> WindowInfo {
        if let found = listWindows().first(where: { $0.id == windowId }) {
            return found
        }
        throw BridgeError(code: "WINDOW_NOT_FOUND", message: "Window id \(windowId) not found or not on screen.")
    }

    static func listApps() -> [AppInfo] {
        let windows = listWindows()
        let windowsByPid = Dictionary(grouping: windows, by: { pid_t($0.ownerPid) })
        let frontPid = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1

        return NSWorkspace.shared.runningApplications
            .filter { $0.activationPolicy == .regular }
            .map { app in
                let pid = app.processIdentifier
                return AppInfo(
                    pid: Int(pid),
                    name: app.localizedName ?? app.bundleIdentifier ?? "App(\(pid))",
                    bundleId: app.bundleIdentifier,
                    active: pid == frontPid,
                    windows: windowsByPid[pid] ?? []
                )
            }
            .sorted { a, b in
                if a.active != b.active { return a.active }
                if a.windows.count != b.windows.count { return a.windows.count > b.windows.count }
                return a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending
            }
    }

    static func launchApp(identifier: String) throws -> [String: Any] {
        let workspace = NSWorkspace.shared
        var appURL: URL?

        if identifier.hasSuffix(".app"), FileManager.default.fileExists(atPath: identifier) {
            appURL = URL(fileURLWithPath: identifier)
        } else if let byBundle = workspace.urlForApplication(withBundleIdentifier: identifier) {
            appURL = byBundle
        } else {
            let candidates = [
                "/Applications",
                "\(NSHomeDirectory())/Applications",
                "/System/Applications",
                "/System/Applications/Utilities"
            ]
            let targetLower = identifier.lowercased()
            for dir in candidates {
                guard let items = try? FileManager.default.contentsOfDirectory(atPath: dir) else { continue }
                for item in items where item.hasSuffix(".app") {
                    let base = String(item.dropLast(4)).lowercased()
                    if base == targetLower || base.contains(targetLower) {
                        appURL = URL(fileURLWithPath: dir).appendingPathComponent(item)
                        break
                    }
                }
                if appURL != nil { break }
            }
        }

        guard let resolvedURL = appURL else {
            throw BridgeError(code: "APP_NOT_FOUND", message: "Could not find macOS application matching '\(identifier)'.")
        }

        let sem = DispatchSemaphore(value: 0)
        var launchedApp: NSRunningApplication?
        var launchError: Error?
        let config = NSWorkspace.OpenConfiguration()
        config.activates = true

        workspace.openApplication(at: resolvedURL, configuration: config) { app, err in
            launchedApp = app
            launchError = err
            sem.signal()
        }
        _ = sem.wait(timeout: .now() + 10)

        if let err = launchError {
            throw BridgeError(code: "LAUNCH_FAILED", message: err.localizedDescription)
        }

        return [
            "name": launchedApp?.localizedName ?? resolvedURL.deletingPathExtension().lastPathComponent,
            "bundleId": launchedApp?.bundleIdentifier ?? "",
            "pid": Int(launchedApp?.processIdentifier ?? 0),
            "path": resolvedURL.path
        ]
    }

    static func findAXWindow(for win: WindowInfo) throws -> AXUIElement {
        try Permissions.requireAccessibility()
        let appEl = AXUIElementCreateApplication(pid_t(win.ownerPid))
        var value: AnyObject?
        let err = AXUIElementCopyAttributeValue(appEl, kAXWindowsAttribute as CFString, &value)
        guard err == .success, let axWindows = value as? [AXUIElement], !axWindows.isEmpty else {
            throw BridgeError(
                code: "AX_WINDOWS_UNAVAILABLE",
                message: "Application '\(win.ownerName)' (pid \(win.ownerPid)) exposed no AX windows (err=\(err.rawValue))."
            )
        }

        var bestMatch: AXUIElement?
        var bestScore = Double.greatestFiniteMagnitude

        for candidate in axWindows {
            let pos = AXHelpers.pointAttribute(candidate, kAXPositionAttribute)
            let size = AXHelpers.sizeAttribute(candidate, kAXSizeAttribute)
            let title = AXHelpers.stringAttribute(candidate, kAXTitleAttribute) ?? ""

            var score = 0.0
            if let pos, let size {
                score += abs(Double(pos.x) - win.bounds.x)
                score += abs(Double(pos.y) - win.bounds.y)
                score += abs(Double(size.width) - win.bounds.width)
                score += abs(Double(size.height) - win.bounds.height)
            } else {
                score += 5000.0
            }

            if !win.title.isEmpty && title == win.title {
                score -= 50.0
            } else if !win.title.isEmpty && title != win.title {
                score += 200.0
            }

            if score < bestScore {
                bestScore = score
                bestMatch = candidate
            }
        }

        return bestMatch ?? axWindows[0]
    }

    static func activateWindow(windowId: Int) throws -> WindowInfo {
        let win = try getWindow(windowId: windowId)
        if let app = NSRunningApplication(processIdentifier: pid_t(win.ownerPid)) {
            app.activate(options: [.activateAllWindows])
        }
        if let axWin = try? findAXWindow(for: win) {
            AXUIElementPerformAction(axWin, kAXRaiseAction as CFString)
            AXUIElementSetAttributeValue(axWin, kAXMainAttribute as CFString, kCFBooleanTrue)
        }
        return win
    }

    static func listDisplays() -> [DisplayInfo] {
        let mainId = CGMainDisplayID()
        let screens = NSScreen.screens
        var out: [DisplayInfo] = []
        for (idx, screen) in screens.enumerated() {
            guard let num = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else {
                continue
            }
            let cgId = CGDirectDisplayID(num.uint32Value)
            let cgBounds = CGDisplayBounds(cgId)
            out.append(
                DisplayInfo(
                    id: Int(cgId),
                    name: screen.localizedName,
                    x: Double(cgBounds.origin.x),
                    y: Double(cgBounds.origin.y),
                    width: Double(cgBounds.size.width),
                    height: Double(cgBounds.size.height),
                    scale: Double(screen.backingScaleFactor),
                    isMain: cgId == mainId || idx == 0 && screens.count == 1
                )
            )
        }
        return out
    }

    static func setWindowFrame(windowId: Int, x: Double?, y: Double?, width: Double?, height: Double?) throws -> WindowInfo {
        let win = try getWindow(windowId: windowId)
        let axWin = try findAXWindow(for: win)

        if x != nil || y != nil {
            var pt = CGPoint(x: x ?? win.bounds.x, y: y ?? win.bounds.y)
            if let posVal = AXValueCreate(.cgPoint, &pt) {
                AXUIElementSetAttributeValue(axWin, kAXPositionAttribute as CFString, posVal)
            }
        }
        if width != nil || height != nil {
            var sz = CGSize(width: width ?? win.bounds.width, height: height ?? win.bounds.height)
            if let szVal = AXValueCreate(.cgSize, &sz) {
                AXUIElementSetAttributeValue(axWin, kAXSizeAttribute as CFString, szVal)
            }
        }
        return try getWindow(windowId: windowId)
    }

    static func minimizeWindow(windowId: Int, minimized: Bool) throws -> [String: Any] {
        let win = try getWindow(windowId: windowId)
        let axWin = try findAXWindow(for: win)
        let err = AXUIElementSetAttributeValue(
            axWin,
            kAXMinimizedAttribute as CFString,
            minimized ? kCFBooleanTrue : kCFBooleanFalse
        )
        if err != .success {
            throw BridgeError(code: "MINIMIZE_FAILED", message: "Failed to set kAXMinimizedAttribute (AXError=\(err.rawValue)).")
        }
        return ["ok": true, "windowId": windowId, "minimized": minimized]
    }
}
