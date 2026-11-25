import AppKit
import Carbon.HIToolbox
import CoreGraphics
import Foundation

final class AbortState: @unchecked Sendable {
    static let shared = AbortState()
    private let lock = NSLock()
    private var aborted = false
    private var guardTakeover = false
    private var lastAgentPointer: CGPoint?

    private init() {}

    func trigger() {
        lock.lock()
        aborted = true
        lock.unlock()
    }

    func reset() {
        lock.lock()
        aborted = false
        lastAgentPointer = nil
        lock.unlock()
    }

    func setGuardTakeover(_ enabled: Bool) {
        lock.lock()
        guardTakeover = enabled
        if !enabled {
            lastAgentPointer = nil
        }
        lock.unlock()
    }

    func isGuardTakeoverEnabled() -> Bool {
        lock.lock()
        let val = guardTakeover
        lock.unlock()
        return val
    }

    func recordAgentPointer(_ pt: CGPoint) {
        lock.lock()
        lastAgentPointer = pt
        lock.unlock()
    }

    func isAborted() -> Bool {
        lock.lock()
        let val = aborted
        lock.unlock()
        if val { return true }
        if CGEventSource.keyState(.combinedSessionState, key: CGKeyCode(kVK_Escape)) {
            trigger()
            return true
        }
        return false
    }

    func check() throws {
        if isAborted() {
            throw BridgeError(code: "USER_ABORTED", message: "Computer Use cancelled by Escape key.")
        }

        lock.lock()
        let shouldGuard = guardTakeover
        let prev = lastAgentPointer
        lock.unlock()

        if shouldGuard, let prev, let current = CGEvent(source: nil)?.location {
            let dist = hypot(Double(current.x - prev.x), Double(current.y - prev.y))
            if dist > 80.0 {
                trigger()
                throw BridgeError(
                    code: "USER_INTERRUPTED",
                    message: "Pointer moved manually by user (\(Int(dist))px); halting Computer Use."
                )
            }
        }
    }
}

@MainActor
final class HUDManager {
    static let shared = HUDManager()
    private var panel: NSPanel?
    private var label: NSTextField?
    private var ripplePanel: NSPanel?
    private var rippleTimer: Timer?
    private var keyMonitor: Any?
    private var initialized = false
    var clickRippleEnabled = false

    private init() {}

    func ensureAppInitialized() {
        guard !initialized else { return }
        initialized = true
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        if keyMonitor == nil {
            keyMonitor = NSEvent.addGlobalMonitorForEvents(matching: .keyDown) { event in
                if event.keyCode == UInt16(kVK_Escape) {
                    AbortState.shared.trigger()
                    Task { @MainActor in
                        HUDManager.shared.hide()
                    }
                }
            }
        }
    }

    func show(message: String) {
        guard ProcessInfo.processInfo.environment["AGY_CUA_DISABLE_HUD"] != "1" else { return }
        ensureAppInitialized()

        if panel == nil {
            let p = NSPanel(
                contentRect: NSRect(x: 0, y: 0, width: 380, height: 34),
                styleMask: [.borderless, .nonactivatingPanel],
                backing: .buffered,
                defer: false
            )
            p.isFloatingPanel = true
            p.level = .statusBar
            p.ignoresMouseEvents = true
            p.isOpaque = false
            p.backgroundColor = .clear
            p.hasShadow = true
            p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]

            let container = NSVisualEffectView(frame: NSRect(x: 0, y: 0, width: 380, height: 34))
            container.material = .hudWindow
            container.state = .active
            container.wantsLayer = true
            container.layer?.cornerRadius = 17
            container.layer?.borderWidth = 1
            container.layer?.borderColor = NSColor.systemBlue.withAlphaComponent(0.55).cgColor

            let dot = NSView(frame: NSRect(x: 14, y: 12, width: 10, height: 10))
            dot.wantsLayer = true
            dot.layer?.cornerRadius = 5
            dot.layer?.backgroundColor = NSColor.systemBlue.cgColor
            container.addSubview(dot)

            let tf = NSTextField(labelWithString: message)
            tf.frame = NSRect(x: 32, y: 8, width: 334, height: 18)
            tf.font = NSFont.systemFont(ofSize: 12, weight: .medium)
            tf.textColor = NSColor.labelColor
            tf.lineBreakMode = .byTruncatingTail
            container.addSubview(tf)

            p.contentView = container
            panel = p
            label = tf
        }

        label?.stringValue = message
        if let p = panel, let screen = NSScreen.main ?? NSScreen.screens.first {
            let vf = screen.visibleFrame
            let x = vf.midX - p.frame.width / 2
            let y = vf.maxY - p.frame.height - 10
            p.setFrameOrigin(NSPoint(x: x, y: y))
            p.orderFrontRegardless()
        }
    }

    func hide() {
        panel?.orderOut(nil)
        ripplePanel?.orderOut(nil)
    }

    func showClickRipple(at globalCGPoint: CGPoint) {
        guard clickRippleEnabled, ProcessInfo.processInfo.environment["AGY_CUA_DISABLE_HUD"] != "1" else { return }
        ensureAppInitialized()

        if ripplePanel == nil {
            let rp = NSPanel(
                contentRect: NSRect(x: 0, y: 0, width: 28, height: 28),
                styleMask: [.borderless, .nonactivatingPanel],
                backing: .buffered,
                defer: false
            )
            rp.isFloatingPanel = true
            rp.level = .screenSaver
            rp.ignoresMouseEvents = true
            rp.isOpaque = false
            rp.backgroundColor = .clear
            rp.hasShadow = false
            rp.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]

            let ring = NSView(frame: NSRect(x: 0, y: 0, width: 28, height: 28))
            ring.wantsLayer = true
            ring.layer?.cornerRadius = 14
            ring.layer?.borderWidth = 2.5
            ring.layer?.borderColor = NSColor.systemOrange.withAlphaComponent(0.9).cgColor
            ring.layer?.backgroundColor = NSColor.systemOrange.withAlphaComponent(0.18).cgColor
            rp.contentView = ring
            ripplePanel = rp
        }

        // Convert top-left CoreGraphics display coords into bottom-left Cocoa coords relative to primary screen.
        let primaryHeight = Double(NSScreen.screens.first?.frame.height ?? 0)
        let cocoaX = Double(globalCGPoint.x) - 14.0
        let cocoaY = primaryHeight - Double(globalCGPoint.y) - 14.0

        ripplePanel?.setFrameOrigin(NSPoint(x: cocoaX, y: cocoaY))
        ripplePanel?.orderFrontRegardless()
        rippleTimer?.invalidate()
        rippleTimer = Timer.scheduledTimer(withTimeInterval: 0.22, repeats: false) { [weak self] _ in
            Task { @MainActor in
                self?.ripplePanel?.orderOut(nil)
            }
        }
    }
}
