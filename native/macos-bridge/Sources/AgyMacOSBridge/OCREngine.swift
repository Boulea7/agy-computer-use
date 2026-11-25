import CoreGraphics
import Foundation
import Vision

enum OCREngine {
    static func recognize(
        windowId: Int?,
        displayId: Int? = nil,
        region: RectInfo? = nil,
        query: String? = nil,
        level: String = "fast"
    ) async throws -> OCRResult {
        let start = CFAbsoluteTimeGetCurrent()
        let frame = try await CaptureEngine.captureCGImage(
            windowId: windowId,
            displayId: displayId,
            region: region,
            maxDimension: 1920,
            nativeRetina: level == "accurate" || region != nil
        )

        let request = VNRecognizeTextRequest()
        request.recognitionLevel = level == "accurate" ? .accurate : .fast
        // Disable NLP autocorrection so UI button labels and identifiers stay literal and fast.
        request.usesLanguageCorrection = false
        request.recognitionLanguages = ["en-US", "zh-Hans", "zh-Hant", "ja-JP"]

        let handler = VNImageRequestHandler(cgImage: frame.cgImage, options: [:])
        try handler.perform([request])

        let observations = request.results ?? []
        let queryLower = query?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let logicalW = Double(frame.logicalSize.width)
        let logicalH = Double(frame.logicalSize.height)
        let originX = Double(frame.logicalOrigin.x)
        let originY = Double(frame.logicalOrigin.y)

        var items: [OCRItem] = []
        var idx = 0
        for obs in observations {
            guard let top = obs.topCandidates(1).first else { continue }
            let text = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty { continue }
            if let q = queryLower, !q.isEmpty, !text.lowercased().contains(q) {
                continue
            }

            idx += 1
            // Vision normalized boundingBox has origin at bottom-left; convert to top-left UI points.
            let bb = obs.boundingBox
            let x = (originX + Double(bb.minX) * logicalW).rounded()
            let y = (originY + (1.0 - Double(bb.maxY)) * logicalH).rounded()
            let w = (Double(bb.width) * logicalW).rounded()
            let h = (Double(bb.height) * logicalH).rounded()

            items.append(
                OCRItem(
                    id: "o\(idx)",
                    text: text,
                    confidence: (Double(top.confidence) * 100.0).rounded() / 100.0,
                    bounds: RectInfo(x: x, y: y, width: max(1.0, w), height: max(1.0, h))
                )
            )
        }

        let elapsedMs = ((CFAbsoluteTimeGetCurrent() - start) * 1000.0 * 10.0).rounded() / 10.0
        return OCRResult(
            width: logicalW,
            height: logicalH,
            elapsedMs: elapsedMs,
            count: items.count,
            items: items
        )
    }

    static func clickText(
        windowId: Int?,
        displayId: Int? = nil,
        text: String,
        exact: Bool = false,
        index: Int = 0,
        level: String = "accurate",
        region: RectInfo? = nil,
        button: String = "left",
        count: Int = 1,
        key: String? = nil,
        restoreCursor: Bool = false
    ) async throws -> [String: Any] {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            throw BridgeError(code: "INVALID_PARAMS", message: "text is required for click_text")
        }

        let res = try await recognize(
            windowId: windowId,
            displayId: displayId,
            region: region,
            query: nil,
            level: level
        )

        let targetLower = trimmed.lowercased()
        let matches = res.items.filter { item in
            let cand = item.text.lowercased()
            return exact ? cand == targetLower : cand.contains(targetLower)
        }

        guard !matches.isEmpty else {
            let preview = res.items.prefix(15).map { $0.text }.joined(separator: " | ")
            throw BridgeError(
                code: "OCR_TEXT_NOT_FOUND",
                message: "Text '\(trimmed)' not found via OCR. Visible text: \(preview)"
            )
        }

        let safeIndex = max(0, min(index, matches.count - 1))
        let chosen = matches[safeIndex]
        let cx = chosen.bounds.x + chosen.bounds.width / 2.0
        let cy = chosen.bounds.y + chosen.bounds.height / 2.0

        try InputEngine.click(
            windowId: windowId,
            x: cx,
            y: cy,
            button: button,
            count: count,
            key: key,
            restoreCursor: restoreCursor
        )
        return [
            "method": "vision_ocr_click",
            "matchedText": chosen.text,
            "confidence": chosen.confidence,
            "x": cx,
            "y": cy,
            "elapsedMs": res.elapsedMs,
        ]
    }
}
