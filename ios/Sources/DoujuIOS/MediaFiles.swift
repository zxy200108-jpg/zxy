import Foundation

/// Local media storage for imported files and generated images.
///
/// Files live under Application Support/uploads so they survive relaunches and are
/// excluded from any iCloud project backup that the web layer may request later.
enum MediaFiles {
    static let allowedExtensions: [String: String] = [
        "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp",
        "gif": "image/gif", "heic": "image/heic", "bmp": "image/bmp",
        "mp4": "video/mp4", "mov": "video/quicktime", "m4v": "video/x-m4v", "webm": "video/webm",
        "mp3": "audio/mpeg", "m4a": "audio/mp4", "wav": "audio/wav", "aac": "audio/aac"
    ]

    static var root: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let url = base.appendingPathComponent("uploads", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    static func mimeType(forExtension ext: String) -> String {
        allowedExtensions[ext.lowercased()] ?? "application/octet-stream"
    }

    /// Stores one uploaded or generated file and returns the field set the web layer expects.
    static func save(filename: String, data: Data) -> [String: Any]? {
        let clean = (filename as NSString).lastPathComponent.trimmingCharacters(in: .whitespacesAndNewlines)
        let ext = (clean as NSString).pathExtension.lowercased()
        guard !data.isEmpty, !ext.isEmpty, allowedExtensions[ext] != nil else { return nil }
        let stored = UUID().uuidString.replacingOccurrences(of: "-", with: "") + "." + ext
        let target = root.appendingPathComponent(stored)
        do {
            try data.write(to: target, options: .atomic)
        } catch {
            NSLog("[Douju iOS Media] write failed: %@", String(describing: error))
            return nil
        }
        let mime = mimeType(forExtension: ext)
        let kind: String
        if mime.hasPrefix("video/") { kind = "video" }
        else if mime.hasPrefix("audio/") { kind = "audio" }
        else { kind = "image" }
        return [
            "url": "/static/uploads/" + stored,
            "local_path": "uploads/" + stored,
            "filename": clean.isEmpty ? stored : clean,
            "size": data.count,
            "mime_type": mime,
            "type": kind
        ]
    }

    /// Resolves a `local_path` such as `uploads/abc.png` inside the uploads directory.
    static func fileURL(forRelativePath path: String) -> URL? {
        var relative = path
        if relative.hasPrefix("/static/") { relative = String(relative.dropFirst("/static/".count)) }
        if relative.hasPrefix("uploads/") { relative = String(relative.dropFirst("uploads/".count)) }
        guard !relative.isEmpty else { return nil }
        let base = root.standardizedFileURL.path
        let target = root.appendingPathComponent(relative).standardizedFileURL
        guard target.path.hasPrefix(base + "/"), FileManager.default.fileExists(atPath: target.path) else { return nil }
        return target
    }
}

/// Minimal multipart/form-data reader for the `file` field WebKit posts on upload.
enum MultipartBody {
    struct FilePart {
        let filename: String
        let data: Data
        let fields: [String: String]
    }

    static func firstFile(in request: URLRequest) -> FilePart? {
        guard let contentType = request.value(forHTTPHeaderField: "Content-Type"),
              let boundary = boundaryValue(contentType),
              let body = bodyData(request), !body.isEmpty else { return nil }
        let delimiter = Data(("--" + boundary).utf8)
        let headerSeparator = Data("\r\n\r\n".utf8)
        let trailingCRLF = Data("\r\n".utf8)
        var marks: [Range<Int>] = []
        var cursor = 0
        while cursor < body.count, let found = body.range(of: delimiter, in: cursor..<body.count) {
            marks.append(found)
            cursor = found.upperBound
        }
        guard marks.count >= 2 else { return nil }
        var file: (String, Data)?
        var fields: [String: String] = [:]
        for index in 0..<(marks.count - 1) {
            let start = marks[index].upperBound
            let end = marks[index + 1].lowerBound
            guard start < end, end <= body.count,
                  let separator = body.range(of: headerSeparator, in: start..<end) else { continue }
            guard let headers = String(data: body.subdata(in: start..<separator.lowerBound), encoding: .utf8) else { continue }
            var contentEnd = end
            if contentEnd - 2 >= separator.upperBound,
               body.subdata(in: (contentEnd - 2)..<contentEnd) == trailingCRLF {
                contentEnd -= 2
            }
            guard contentEnd > separator.upperBound else { continue }
            let bytes = body.subdata(in: separator.upperBound..<contentEnd)
            if let filename = dispositionValue("filename", in: headers) {
                if file == nil { file = (filename, bytes) }
            } else if let name = dispositionValue("name", in: headers),
                      ["drama_id", "category", "name", "description"].contains(name),
                      bytes.count <= 8192, let text = String(data: bytes, encoding: .utf8) {
                fields[name] = text
            }
        }
        guard let file else { return nil }
        return FilePart(filename: file.0, data: file.1, fields: fields)
    }

    private static func boundaryValue(_ contentType: String) -> String? {
        for part in contentType.split(separator: ";") {
            let item = part.trimmingCharacters(in: .whitespaces)
            guard item.hasPrefix("boundary=") else { continue }
            var value = String(item.dropFirst("boundary=".count))
            if value.count > 1, value.hasPrefix("\""), value.hasSuffix("\"") {
                value = String(value.dropFirst().dropLast())
            }
            return value.isEmpty ? nil : value
        }
        return nil
    }

    private static func dispositionValue(_ field: String, in headers: String) -> String? {
        for line in headers.split(separator: "\r\n") {
            guard line.lowercased().hasPrefix("content-disposition") else { continue }
            guard let range = line.range(of: ";\\s*" + field + "=\"", options: .regularExpression) else { return nil }
            let rest = line[range.upperBound...]
            guard let closing = rest.firstIndex(of: "\"") else { return nil }
            let name = String(rest[rest.startIndex..<closing])
            return name.isEmpty ? nil : name
        }
        return nil
    }

    private static func bodyData(_ request: URLRequest) -> Data? {
        if let body = request.httpBody, !body.isEmpty { return body }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        let bufferSize = 64 * 1024
        var buffer = [UInt8](repeating: 0, count: bufferSize)
        while true {
            let read = stream.read(&buffer, maxLength: bufferSize)
            if read <= 0 { break }
            data.append(contentsOf: buffer[0..<read])
            if data.count > 200 * 1024 * 1024 { return nil }
        }
        return data.isEmpty ? nil : data
    }
}