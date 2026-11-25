// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "AgyMacOSBridge",
    platforms: [
        .macOS(.v14)
    ],
    products: [
        .executable(name: "agy-macos-bridge", targets: ["AgyMacOSBridge"])
    ],
    targets: [
        .executableTarget(
            name: "AgyMacOSBridge",
            path: "Sources/AgyMacOSBridge",
            linkerSettings: [
                .linkedFramework("ApplicationServices"),
                .linkedFramework("AppKit"),
                .linkedFramework("CoreGraphics"),
                .linkedFramework("ScreenCaptureKit"),
                .linkedFramework("Vision"),
                .linkedFramework("ImageIO"),
                .linkedFramework("UniformTypeIdentifiers")
            ]
        )
    ]
)
