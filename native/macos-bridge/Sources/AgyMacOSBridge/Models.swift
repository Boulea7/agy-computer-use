import Foundation

struct BridgeError: Error, Codable {
    let code: String
    let message: String
}

struct RectInfo: Codable {
    let x: Double
    let y: Double
    let width: Double
    let height: Double
}

struct WindowInfo: Codable {
    let id: Int
    let title: String
    let ownerPid: Int
    let ownerName: String
    let bundleId: String?
    let active: Bool
    let bounds: RectInfo
}

struct AppInfo: Codable {
    let pid: Int
    let name: String
    let bundleId: String?
    let active: Bool
    let windows: [WindowInfo]
}

struct DisplayInfo: Codable {
    let id: Int
    let name: String
    let x: Double
    let y: Double
    let width: Double
    let height: Double
    let scale: Double
    let isMain: Bool
}

struct OCRItem: Codable {
    let id: String
    let text: String
    let confidence: Double
    let bounds: RectInfo
}

struct OCRResult: Codable {
    let width: Double
    let height: Double
    let elapsedMs: Double
    let count: Int
    let items: [OCRItem]
}

struct PermissionStatus: Codable {
    let axTrusted: Bool
    let screenRecording: Bool
    let executablePath: String
    let osVersion: String
    let aborted: Bool
    let guardTakeover: Bool
}

struct RawAXNode: Codable {
    let nativeId: String
    let role: String
    let subrole: String?
    let title: String?
    let description: String?
    let value: String?
    let identifier: String?
    let enabled: Bool?
    let focused: Bool?
    let selected: Bool?
    let expanded: Bool?
    let actions: [String]
    let bounds: RectInfo?
    let children: [RawAXNode]
}

struct AXSnapshotResult: Codable {
    let snapshotId: String
    let window: WindowInfo
    let nodeCount: Int
    let truncated: Bool
    let root: RawAXNode
}

struct AnnotationBox: Codable {
    let label: String
    let x: Double
    let y: Double
    let width: Double
    let height: Double
}

struct CaptureResult: Codable {
    let filepath: String
    let width: Int
    let height: Int
    let logicalWidth: Double
    let logicalHeight: Double
    let mimeType: String
    let base64: String
}

struct JSONRPCRequest: Codable {
    let id: String?
    let method: String
    let params: [String: AnyCodable]?
}

struct JSONRPCResponse: Codable {
    let id: String?
    let ok: Bool
    let result: AnyCodable?
    let error: BridgeError?
}

struct AnyCodable: Codable, @unchecked Sendable {
    let value: Any

    init(_ value: Any) {
        self.value = value
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            value = NSNull()
        } else if let b = try? container.decode(Bool.self) {
            value = b
        } else if let i = try? container.decode(Int.self) {
            value = i
        } else if let d = try? container.decode(Double.self) {
            value = d
        } else if let s = try? container.decode(String.self) {
            value = s
        } else if let arr = try? container.decode([AnyCodable].self) {
            value = arr.map { $0.value }
        } else if let dict = try? container.decode([String: AnyCodable].self) {
            value = dict.mapValues { $0.value }
        } else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Unsupported JSON value")
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch value {
        case is NSNull:
            try container.encodeNil()
        case let b as Bool:
            try container.encode(b)
        case let i as Int:
            try container.encode(i)
        case let d as Double:
            try container.encode(d)
        case let s as String:
            try container.encode(s)
        case let arr as [Any]:
            try container.encode(arr.map { AnyCodable($0) })
        case let dict as [String: Any]:
            try container.encode(dict.mapValues { AnyCodable($0) })
        case let enc as Encodable:
            try enc.encode(to: encoder)
        default:
            try container.encode(String(describing: value))
        }
    }
}

extension Dictionary where Key == String, Value == AnyCodable {
    func string(_ key: String) -> String? {
        self[key]?.value as? String
    }

    func int(_ key: String) -> Int? {
        if let i = self[key]?.value as? Int { return i }
        if let d = self[key]?.value as? Double { return Int(d) }
        return nil
    }

    func double(_ key: String) -> Double? {
        if let d = self[key]?.value as? Double { return d }
        if let i = self[key]?.value as? Int { return Double(i) }
        return nil
    }

    func bool(_ key: String) -> Bool? {
        self[key]?.value as? Bool
    }
}
