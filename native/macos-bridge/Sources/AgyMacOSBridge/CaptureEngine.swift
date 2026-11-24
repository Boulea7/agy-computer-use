import AppKit
import CoreGraphics
import Foundation
import ImageIO
@preconcurrency import ScreenCaptureKit
import UniformTypeIdentifiers

enum CaptureEngine {
    private static let cacheDir: URL = {
        let base = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".cache", isDirectory: true)
            .appendingPathComponent("agy-computer-use", isDirectory: true)
            .appendingPathComponent("screenshots", isDirectory: true)
        return base
    }()

    static func capture(
        windowId: Int?,
        annotations: [AnnotationBox] = [],
        zoomRect: RectInfo? = nil,
        maxDimension: Int = 1440,
        quality: Double = 0.82
    ) async throws -> CaptureResult {
        try Permissions.requireScreenRecording()

        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        let filter: SCContentFilter
        let logicalWidth: Double
        let logicalHeight: Double

        if let wid = windowId {
            guard let scWin = content.windows.first(where: { Int($0.windowID) == wid }) else {
                throw BridgeError(code: "WINDOW_NOT_FOUND", message: "ScreenCaptureKit could not find window id \(wid).")
            }
            filter = SCContentFilter(desktopIndependentWindow: scWin)
            logicalWidth = Double(scWin.frame.width)
            logicalHeight = Double(scWin.frame.height)
        } else {
            guard let display = content.displays.first else {
                throw BridgeError(code: "DISPLAY_NOT_FOUND", message: "No active display found.")
            }
            filter = SCContentFilter(display: display, excludingWindows: [])
            logicalWidth = Double(display.width)
            logicalHeight = Double(display.height)
        }

        let config = SCStreamConfiguration()
        config.showsCursor = false
        config.scalesToFit = true

        if zoomRect != nil {
            config.width = max(1, Int((logicalWidth * 2.0).rounded()))
            config.height = max(1, Int((logicalHeight * 2.0).rounded()))
        } else {
            let maxSide = max(logicalWidth, logicalHeight)
            let scale = maxSide > Double(maxDimension) ? Double(maxDimension) / maxSide : 1.0
            config.width = max(1, Int((logicalWidth * scale).rounded()))
            config.height = max(1, Int((logicalHeight * scale).rounded()))
        }

        var cgImage = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
        var outLogicalW = logicalWidth
        var outLogicalH = logicalHeight

        if let rect = zoomRect {
            let sx = Double(cgImage.width) / max(1.0, logicalWidth)
            let sy = Double(cgImage.height) / max(1.0, logicalHeight)
            let cropRect = CGRect(
                x: max(0.0, rect.x * sx),
                y: max(0.0, rect.y * sy),
                width: max(4.0, rect.width * sx),
                height: max(4.0, rect.height * sy)
            ).intersection(CGRect(x: 0, y: 0, width: cgImage.width, height: cgImage.height))

            if !cropRect.isEmpty, let cropped = cgImage.cropping(to: cropRect) {
                cgImage = cropped
                outLogicalW = rect.width
                outLogicalH = rect.height
            }
        } else if !annotations.isEmpty {
            cgImage = drawAnnotations(on: cgImage, annotations: annotations, logicalWidth: logicalWidth, logicalHeight: logicalHeight)
        }

        let jpegData = try encodeJPEG(cgImage: cgImage, quality: zoomRect != nil ? 0.90 : quality)
        let filepath = try persistScreenshot(data: jpegData)

        return CaptureResult(
            filepath: filepath,
            width: cgImage.width,
            height: cgImage.height,
            logicalWidth: outLogicalW,
            logicalHeight: outLogicalH,
            mimeType: "image/jpeg",
            base64: jpegData.base64EncodedString()
        )
    }

    private static func drawAnnotations(
        on image: CGImage,
        annotations: [AnnotationBox],
        logicalWidth: Double,
        logicalHeight: Double
    ) -> CGImage {
        let w = image.width
        let h = image.height
        let sx = Double(w) / max(1.0, logicalWidth)
        let sy = Double(h) / max(1.0, logicalHeight)

        guard let ctx = CGContext(
            data: nil,
            width: w,
            height: h,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else {
            return image
        }

        ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))

        let nsCtx = NSGraphicsContext(cgContext: ctx, flipped: false)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = nsCtx

        let font = NSFont.boldSystemFont(ofSize: 11)
        let attrs: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: NSColor.white
        ]

        for box in annotations.prefix(120) {
            let bx = box.x * sx
            let bw = max(4.0, box.width * sx)
            let bh = max(4.0, box.height * sy)
            let byTop = box.y * sy
            // CGContext origin is bottom-left.
            let by = Double(h) - byTop - bh

            let frame = CGRect(x: bx, y: by, width: bw, height: bh)
            ctx.setStrokeColor(NSColor.systemOrange.withAlphaComponent(0.9).cgColor)
            ctx.setLineWidth(1.5)
            ctx.stroke(frame)

            let labelStr = NSString(string: box.label)
            let textSize = labelStr.size(withAttributes: attrs)
            let padX: Double = 4
            let pillW = textSize.width + padX * 2
            let pillH = textSize.height + 2
            let pillX = max(0, min(Double(w) - pillW, bx))
            let pillY = max(0, min(Double(h) - pillH, by + bh - pillH))

            let pillRect = CGRect(x: pillX, y: pillY, width: pillW, height: pillH)
            let path = CGPath(roundedRect: pillRect, cornerWidth: 3, cornerHeight: 3, transform: nil)
            ctx.setFillColor(NSColor(calibratedRed: 0.90, green: 0.32, blue: 0.05, alpha: 0.92).cgColor)
            ctx.addPath(path)
            ctx.fillPath()

            labelStr.draw(at: CGPoint(x: pillX + padX, y: pillY + 1), withAttributes: attrs)
        }

        NSGraphicsContext.restoreGraphicsState()
        return ctx.makeImage() ?? image
    }

    private static func encodeJPEG(cgImage: CGImage, quality: Double) throws -> Data {
        let data = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else {
            throw BridgeError(code: "ENCODE_FAILED", message: "Could not create JPEG destination.")
        }
        let options = [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary
        CGImageDestinationAddImage(dest, cgImage, options)
        guard CGImageDestinationFinalize(dest) else {
            throw BridgeError(code: "ENCODE_FAILED", message: "Failed to finalize JPEG image.")
        }
        return data as Data
    }

    private static func persistScreenshot(data: Data) throws -> String {
        let fm = FileManager.default
        try fm.createDirectory(at: cacheDir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])

        let ts = Int(Date().timeIntervalSince1970 * 1000)
        let suffix = UUID().uuidString.prefix(6)
        let fileURL = cacheDir.appendingPathComponent("shot-\(ts)-\(suffix).jpg")
        try data.write(to: fileURL, options: .atomic)
        try? fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: fileURL.path)

        // Keep directory bounded to last 50 screenshots.
        if let files = try? fm.contentsOfDirectory(at: cacheDir, includingPropertiesForKeys: [.creationDateKey], options: .skipsHiddenFiles),
           files.count > 50 {
            let sorted = files.sorted {
                let d1 = (try? $0.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast
                let d2 = (try? $1.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast
                return d1 < d2
            }
            for old in sorted.prefix(files.count - 50) {
                try? fm.removeItem(at: old)
            }
        }
        return fileURL.path
    }
}
