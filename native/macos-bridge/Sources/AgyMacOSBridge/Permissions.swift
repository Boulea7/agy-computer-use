import ApplicationServices
import CoreGraphics
import Foundation

enum Permissions {
    static func status() -> PermissionStatus {
        let axTrusted = AXIsProcessTrusted()
        let screenRecording = CGPreflightScreenCaptureAccess()
        let executablePath = CommandLine.arguments.first ?? ProcessInfo.processInfo.processName
        let osVersion = ProcessInfo.processInfo.operatingSystemVersionString
        return PermissionStatus(
            axTrusted: axTrusted,
            screenRecording: screenRecording,
            executablePath: executablePath,
            osVersion: osVersion,
            aborted: AbortState.shared.isAborted(),
            guardTakeover: AbortState.shared.isGuardTakeoverEnabled()
        )
    }

    static func requireAccessibility() throws {
        if !AXIsProcessTrusted() {
            throw BridgeError(
                code: "ACCESSIBILITY_DENIED",
                message: "Accessibility permission is required. Enable it for your terminal/host app in System Settings > Privacy & Security > Accessibility."
            )
        }
    }

    static func requireScreenRecording() throws {
        if !CGPreflightScreenCaptureAccess() {
            throw BridgeError(
                code: "SCREEN_RECORDING_DENIED",
                message: "Screen Recording permission is required. Enable it for your terminal/host app in System Settings > Privacy & Security > Screen & System Audio Recording."
            )
        }
    }
}
