import AppKit
import Foundation

private final class StdoutWriter: @unchecked Sendable {
    static let shared = StdoutWriter()
    private let lock = NSLock()

    func writeLine(_ text: String) {
        lock.lock()
        print(text)
        fflush(stdout)
        lock.unlock()
    }
}

@main
struct AgyMacOSBridgeCLI {
    static func main() {
        let args = Array(CommandLine.arguments.dropFirst())
        let cmd = args.first ?? "status"

        if cmd == "serve" {
            runServeWithMainRunLoop()
            return
        }

        let sem = DispatchSemaphore(value: 0)
        var exitCode: Int32 = 0
        Task.detached(priority: .userInitiated) {
            do {
                let result = try await dispatchCLI(cmd: cmd, args: Array(args.dropFirst()))
                try printJSON(result)
            } catch let err as BridgeError {
                try? printJSON(["error": err])
                exitCode = 1
            } catch {
                let wrapped = BridgeError(code: "INTERNAL_ERROR", message: error.localizedDescription)
                try? printJSON(["error": wrapped])
                exitCode = 1
            }
            sem.signal()
        }
        sem.wait()
        exit(exitCode)
    }

    private static func dispatchCLI(cmd: String, args: [String]) async throws -> Any {
        switch cmd {
        case "status":
            return Permissions.status()
        case "list-apps":
            return WindowManager.listApps()
        case "list-windows":
            return WindowManager.listWindows()
        case "list-displays":
            return WindowManager.listDisplays()
        case "ocr":
            let wid = intFlag(args, "--window-id")
            let did = intFlag(args, "--display-id")
            let query = flagValue(args, "--query")
            let level = flagValue(args, "--level") ?? "fast"
            return try await OCREngine.recognize(windowId: wid, displayId: did, query: query, level: level)
        case "launch-app":
            guard let app = flagValue(args, "--app") ?? args.first else {
                throw BridgeError(code: "INVALID_ARGS", message: "Usage: launch-app --app <bundleId|name>")
            }
            return try WindowManager.launchApp(identifier: app)
        case "activate-window":
            guard let wid = intFlag(args, "--window-id") else {
                throw BridgeError(code: "INVALID_ARGS", message: "Usage: activate-window --window-id <id>")
            }
            return try WindowManager.activateWindow(windowId: wid)
        case "ax-snapshot":
            guard let wid = intFlag(args, "--window-id") else {
                throw BridgeError(code: "INVALID_ARGS", message: "Usage: ax-snapshot --window-id <id>")
            }
            let maxDepth = intFlag(args, "--max-depth") ?? 16
            let maxNodes = intFlag(args, "--max-nodes") ?? 600
            return try AXSnapshotStore.shared.snapshot(windowId: wid, maxDepth: maxDepth, maxNodes: maxNodes)
        case "screenshot":
            let wid = intFlag(args, "--window-id")
            return try await CaptureEngine.capture(windowId: wid)
        case "list-menus":
            let wid = intFlag(args, "--window-id")
            let pid = intFlag(args, "--pid")
            let maxDepth = intFlag(args, "--max-depth") ?? 2
            return try AXMenuEngine.listMenus(windowId: wid, pid: pid, maxDepth: maxDepth)
        default:
            throw BridgeError(code: "UNKNOWN_COMMAND", message: "Unknown subcommand '\(cmd)'. Use: status | list-apps | list-windows | list-menus | launch-app | activate-window | ax-snapshot | screenshot | serve")
        }
    }

    private static func runServeWithMainRunLoop() {
        let reader = Thread {
            let encoder = JSONEncoder()
            let decoder = JSONDecoder()

            while let line = readLine(strippingNewline: true) {
                let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.isEmpty { continue }

                guard let data = trimmed.data(using: .utf8),
                      let req = try? decoder.decode(JSONRPCRequest.self, from: data) else {
                    let resp = JSONRPCResponse(
                        id: nil,
                        ok: false,
                        result: nil,
                        error: BridgeError(code: "INVALID_JSON", message: "Malformed JSON-RPC request.")
                    )
                    if let out = try? encoder.encode(resp), let str = String(data: out, encoding: .utf8) {
                        StdoutWriter.shared.writeLine(str)
                    }
                    continue
                }

                let reqId = req.id
                let method = req.method
                let params = req.params ?? [:]

                Task {
                    do {
                        let result = try await handleRPC(method: method, params: params)
                        let resp = JSONRPCResponse(id: reqId, ok: true, result: AnyCodable(result), error: nil)
                        let out = try encoder.encode(resp)
                        if let str = String(data: out, encoding: .utf8) {
                            StdoutWriter.shared.writeLine(str)
                        }
                    } catch let err as BridgeError {
                        let resp = JSONRPCResponse(id: reqId, ok: false, result: nil, error: err)
                        if let out = try? encoder.encode(resp), let str = String(data: out, encoding: .utf8) {
                            StdoutWriter.shared.writeLine(str)
                        }
                    } catch {
                        let resp = JSONRPCResponse(
                            id: reqId,
                            ok: false,
                            result: nil,
                            error: BridgeError(code: "RPC_ERROR", message: error.localizedDescription)
                        )
                        if let out = try? encoder.encode(resp), let str = String(data: out, encoding: .utf8) {
                            StdoutWriter.shared.writeLine(str)
                        }
                    }
                }
            }
            // Exit cleanly once stdin reaches EOF.
            exit(0)
        }
        reader.name = "agy-cua-stdin-reader"
        reader.start()

        // Pump the main RunLoop so AppKit floating HUD and global key monitors operate without blocking stdin.
        RunLoop.main.run()
    }

    private static func handleRPC(method: String, params: [String: AnyCodable]) async throws -> Any {
        switch method {
        case "status":
            return Permissions.status()
        case "list_apps":
            return WindowManager.listApps()
        case "list_windows":
            return WindowManager.listWindows()
        case "list_displays":
            return WindowManager.listDisplays()
        case "set_window_frame":
            guard let wid = params.int("windowId") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "windowId is required")
            }
            return try WindowManager.setWindowFrame(
                windowId: wid,
                x: params.double("x"),
                y: params.double("y"),
                width: params.double("width"),
                height: params.double("height")
            )
        case "minimize_window":
            guard let wid = params.int("windowId") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "windowId is required")
            }
            return try WindowManager.minimizeWindow(windowId: wid, minimized: params.bool("minimized") ?? true)
        case "get_window":
            guard let wid = params.int("windowId") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "windowId is required")
            }
            return try WindowManager.getWindow(windowId: wid)
        case "launch_app":
            guard let app = params.string("app") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "app is required")
            }
            return try WindowManager.launchApp(identifier: app)
        case "activate_window":
            guard let wid = params.int("windowId") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "windowId is required")
            }
            return try WindowManager.activateWindow(windowId: wid)
        case "ax_snapshot":
            guard let wid = params.int("windowId") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "windowId is required")
            }
            let maxDepth = params.int("maxDepth") ?? 16
            let maxNodes = params.int("maxNodes") ?? 600
            return try AXSnapshotStore.shared.snapshot(windowId: wid, maxDepth: maxDepth, maxNodes: maxNodes)
        case "ax_click":
            try AbortState.shared.check()
            guard let snapshotId = params.string("snapshotId"),
                  let wid = params.int("windowId"),
                  let nativeId = params.string("nativeId") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "snapshotId, windowId, and nativeId are required")
            }
            let button = params.string("button") ?? "left"
            let count = params.int("count") ?? 1
            let key = params.string("key")
            return try AXSnapshotStore.shared.click(
                snapshotId: snapshotId,
                windowId: wid,
                nativeId: nativeId,
                button: button,
                count: count,
                key: key
            )
        case "ax_set_value":
            try AbortState.shared.check()
            guard let snapshotId = params.string("snapshotId"),
                  let wid = params.int("windowId"),
                  let nativeId = params.string("nativeId"),
                  let value = params.string("value") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "snapshotId, windowId, nativeId, and value are required")
            }
            return try AXSnapshotStore.shared.setValue(snapshotId: snapshotId, windowId: wid, nativeId: nativeId, value: value)
        case "ax_action":
            try AbortState.shared.check()
            guard let snapshotId = params.string("snapshotId"),
                  let wid = params.int("windowId"),
                  let nativeId = params.string("nativeId"),
                  let action = params.string("action") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "snapshotId, windowId, nativeId, and action are required")
            }
            return try AXSnapshotStore.shared.performAction(snapshotId: snapshotId, windowId: wid, nativeId: nativeId, action: action)
        case "click":
            guard let x = params.double("x"), let y = params.double("y") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "x and y are required")
            }
            let wid = params.int("windowId")
            let button = params.string("button") ?? "left"
            let count = params.int("count") ?? 1
            let key = params.string("key")
            let restoreCursor = params.bool("restoreCursor") ?? false
            try InputEngine.click(
                windowId: wid,
                x: x,
                y: y,
                button: button,
                count: count,
                key: key,
                restoreCursor: restoreCursor
            )
            return ["ok": true]
        case "move":
            guard let x = params.double("x"), let y = params.double("y") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "x and y are required")
            }
            try InputEngine.move(windowId: params.int("windowId"), x: x, y: y)
            return ["ok": true]
        case "drag":
            guard let fromX = params.double("fromX"),
                  let fromY = params.double("fromY"),
                  let toX = params.double("toX"),
                  let toY = params.double("toY") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "fromX, fromY, toX, toY are required")
            }
            try InputEngine.drag(windowId: params.int("windowId"), fromX: fromX, fromY: fromY, toX: toX, toY: toY)
            return ["ok": true]
        case "scroll":
            guard let x = params.double("x"), let y = params.double("y") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "x and y are required")
            }
            let dx = params.int("deltaX") ?? 0
            let dy = params.int("deltaY") ?? 0
            let restoreCursor = params.bool("restoreCursor") ?? false
            try InputEngine.scroll(
                windowId: params.int("windowId"),
                x: x,
                y: y,
                deltaX: dx,
                deltaY: dy,
                restoreCursor: restoreCursor
            )
            return ["ok": true]
        case "type_text":
            guard let text = params.string("text") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "text is required")
            }
            let wid = params.int("windowId")
            if let snapshotId = params.string("snapshotId"),
               let nativeId = params.string("nativeId"),
               let targetWid = wid {
                try AXSnapshotStore.shared.focusElement(snapshotId: snapshotId, windowId: targetWid, nativeId: nativeId)
            }
            try InputEngine.typeText(windowId: wid, text: text)
            return ["ok": true]
        case "press_key":
            guard let key = params.string("key") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "key is required")
            }
            let wid = params.int("windowId")
            let background = params.bool("background") ?? false
            if !background,
               let snapshotId = params.string("snapshotId"),
               let nativeId = params.string("nativeId"),
               let targetWid = wid {
                try AXSnapshotStore.shared.focusElement(snapshotId: snapshotId, windowId: targetWid, nativeId: nativeId)
            }
            try InputEngine.pressKey(windowId: wid, chord: key, background: background)
            return ["ok": true]
        case "list_menus":
            let wid = params.int("windowId")
            let pid = params.int("pid")
            let maxDepth = params.int("maxDepth") ?? 3
            return try AXMenuEngine.listMenus(windowId: wid, pid: pid, maxDepth: maxDepth)
        case "click_menu":
            let wid = params.int("windowId")
            let pid = params.int("pid")
            let rawPath = params["path"]?.value as? [Any] ?? []
            let path = rawPath.compactMap { $0 as? String }
            return try AXMenuEngine.clickMenu(windowId: wid, pid: pid, path: path)
        case "screenshot":
            let wid = params.int("windowId")
            let did = params.int("displayId")
            let maxDimension = params.int("maxDimension") ?? 1440
            var boxes: [AnnotationBox] = []
            if let rawAnn = params["annotations"]?.value as? [[String: Any]] {
                for item in rawAnn {
                    if let label = item["label"] as? String,
                       let x = (item["x"] as? NSNumber)?.doubleValue,
                       let y = (item["y"] as? NSNumber)?.doubleValue,
                       let w = (item["width"] as? NSNumber)?.doubleValue,
                       let h = (item["height"] as? NSNumber)?.doubleValue {
                        boxes.append(AnnotationBox(label: label, x: x, y: y, width: w, height: h))
                    }
                }
            }
            return try await CaptureEngine.capture(windowId: wid, displayId: did, annotations: boxes, zoomRect: nil, maxDimension: maxDimension)
        case "zoom":
            guard let x = params.double("x"),
                  let y = params.double("y"),
                  let w = params.double("width"),
                  let h = params.double("height") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "x, y, width, height are required for zoom")
            }
            let wid = params.int("windowId")
            let did = params.int("displayId")
            return try await CaptureEngine.capture(
                windowId: wid,
                displayId: did,
                annotations: [],
                zoomRect: RectInfo(x: x, y: y, width: w, height: h)
            )
        case "ocr":
            let wid = params.int("windowId")
            let did = params.int("displayId")
            let query = params.string("query")
            let level = params.string("level") ?? "fast"
            var region: RectInfo?
            if let reg = params["region"]?.value as? [String: Any],
               let rx = (reg["x"] as? NSNumber)?.doubleValue,
               let ry = (reg["y"] as? NSNumber)?.doubleValue,
               let rw = (reg["width"] as? NSNumber)?.doubleValue,
               let rh = (reg["height"] as? NSNumber)?.doubleValue {
                region = RectInfo(x: rx, y: ry, width: rw, height: rh)
            }
            return try await OCREngine.recognize(windowId: wid, displayId: did, region: region, query: query, level: level)
        case "click_text":
            try AbortState.shared.check()
            guard let text = params.string("text") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "text is required")
            }
            let wid = params.int("windowId")
            let did = params.int("displayId")
            let exact = params.bool("exact") ?? false
            let index = params.int("index") ?? 0
            let level = params.string("level") ?? "accurate"
            let button = params.string("button") ?? "left"
            let count = params.int("count") ?? 1
            let key = params.string("key")
            let restoreCursor = params.bool("restoreCursor") ?? false
            var region: RectInfo?
            if let reg = params["region"]?.value as? [String: Any],
               let rx = (reg["x"] as? NSNumber)?.doubleValue,
               let ry = (reg["y"] as? NSNumber)?.doubleValue,
               let rw = (reg["width"] as? NSNumber)?.doubleValue,
               let rh = (reg["height"] as? NSNumber)?.doubleValue {
                region = RectInfo(x: rx, y: ry, width: rw, height: rh)
            }
            return try await OCREngine.clickText(
                windowId: wid,
                displayId: did,
                text: text,
                exact: exact,
                index: index,
                level: level,
                region: region,
                button: button,
                count: count,
                key: key,
                restoreCursor: restoreCursor
            )
        case "clipboard_read":
            return ["text": InputEngine.clipboardRead()]
        case "clipboard_write":
            guard let text = params.string("text") else {
                throw BridgeError(code: "INVALID_PARAMS", message: "text is required")
            }
            InputEngine.clipboardWrite(text)
            return ["ok": true]
        case "hud_show":
            let message = params.string("message") ?? "AGY Computer Use active · Press Esc to stop"
            let ripple = params.bool("ripple") ?? true
            await MainActor.run {
                HUDManager.shared.clickRippleEnabled = ripple
                HUDManager.shared.show(message: message)
            }
            return ["ok": true]
        case "hud_hide":
            await MainActor.run {
                HUDManager.shared.clickRippleEnabled = false
                HUDManager.shared.hide()
            }
            return ["ok": true]
        case "set_guard_takeover":
            let enabled = params.bool("enabled") ?? true
            AbortState.shared.setGuardTakeover(enabled)
            return ["ok": true, "guardTakeover": enabled]
        case "clear_abort":
            AbortState.shared.reset()
            return ["ok": true]
        case "is_aborted":
            return ["aborted": AbortState.shared.isAborted()]
        default:
            throw BridgeError(code: "UNKNOWN_METHOD", message: "Unknown RPC method '\(method)'.")
        }
    }

    private static func flagValue(_ args: [String], _ flag: String) -> String? {
        guard let idx = args.firstIndex(of: flag), idx + 1 < args.count else { return nil }
        return args[idx + 1]
    }

    private static func intFlag(_ args: [String], _ flag: String) -> Int? {
        guard let str = flagValue(args, flag) else { return nil }
        return Int(str)
    }

    private static func printJSON(_ value: Any) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        let data = try encoder.encode(AnyCodable(value))
        if let str = String(data: data, encoding: .utf8) {
            print(str)
        }
    }
}
