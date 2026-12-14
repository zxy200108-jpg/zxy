import AVFoundation
import Foundation

/// Composes compatible clips in order and keeps the source audio where present.
enum VideoComposer {
    enum CompositionError: LocalizedError {
        case empty, missingTrack(Int), incompatibleClip(Int), exportFailed

        var errorDescription: String? {
            switch self {
            case .empty: return "请选择至少一段视频"
            case .missingTrack(let index): return "第 \(index) 段没有可用的视频轨道"
            case .incompatibleClip(let index): return "第 \(index) 段的尺寸或方向与首段不同"
            case .exportFailed: return "无法导出 MP4"
            }
        }
    }

    static func compose(_ clips: [URL], narration: URL? = nil, output: URL) async throws {
        guard !clips.isEmpty else { throw CompositionError.empty }
        let composition = AVMutableComposition()
        guard let video = composition.addMutableTrack(withMediaType: .video,
                                                       preferredTrackID: kCMPersistentTrackID_Invalid),
              let audio = composition.addMutableTrack(withMediaType: .audio,
                                                       preferredTrackID: kCMPersistentTrackID_Invalid) else {
            throw CompositionError.exportFailed
        }
        var cursor = CMTime.zero
        var referenceSize: CGSize?
        for (offset, url) in clips.enumerated() {
            try Task.checkCancellation()
            let source = AVURLAsset(url: url)
            guard let track = try await source.loadTracks(withMediaType: .video).first else {
                throw CompositionError.missingTrack(offset + 1)
            }
            let range = try await track.load(.timeRange)
            guard range.duration.isNumeric, CMTimeCompare(range.duration, .zero) > 0 else {
                throw CompositionError.missingTrack(offset + 1)
            }
            let size = try await track.load(.naturalSize)
            let transform = try await track.load(.preferredTransform)
            if let referenceSize {
                guard size == referenceSize, transform == video.preferredTransform else {
                    throw CompositionError.incompatibleClip(offset + 1)
                }
            } else {
                referenceSize = size
                video.preferredTransform = transform
            }
            try video.insertTimeRange(range, of: track, at: cursor)
            if let sourceAudio = try await source.loadTracks(withMediaType: .audio).first {
                let intersection = CMTimeRangeGetIntersection(range, otherRange: try await sourceAudio.load(.timeRange))
                if intersection.duration.isNumeric, CMTimeCompare(intersection.duration, .zero) > 0 {
                    let start = CMTimeAdd(cursor, CMTimeSubtract(intersection.start, range.start))
                    try audio.insertTimeRange(intersection, of: sourceAudio, at: start)
                }
            }
            cursor = CMTimeAdd(cursor, range.duration)
        }
        var audioMix: AVMutableAudioMix?
        if let narration {
            let source = AVURLAsset(url: narration)
            guard let sourceTrack = try await source.loadTracks(withMediaType: .audio).first,
                  let voiceTrack = composition.addMutableTrack(withMediaType: .audio,
                                                               preferredTrackID: kCMPersistentTrackID_Invalid) else {
                throw CompositionError.exportFailed
            }
            let range = try await sourceTrack.load(.timeRange)
            // Keep the picture duration fixed and lower clip audio under the narration.
            let duration = CMTimeMinimum(range.duration, cursor)
            guard duration.isNumeric, CMTimeCompare(duration, .zero) > 0 else {
                throw CompositionError.exportFailed
            }
            try voiceTrack.insertTimeRange(CMTimeRange(start: range.start, duration: duration), of: sourceTrack, at: .zero)
            let clipVolume = AVMutableAudioMixInputParameters(track: audio)
            clipVolume.setVolume(0.25, at: .zero)
            clipVolume.setVolume(1, at: duration)
            let voiceVolume = AVMutableAudioMixInputParameters(track: voiceTrack)
            voiceVolume.setVolume(1, at: .zero)
            let mix = AVMutableAudioMix()
            mix.inputParameters = [clipVolume, voiceVolume]
            audioMix = mix
        }
        guard let export = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetHighestQuality),
              export.supportedFileTypes.contains(.mp4) else { throw CompositionError.exportFailed }
        export.outputURL = output
        export.outputFileType = .mp4
        export.audioMix = audioMix
        export.shouldOptimizeForNetworkUse = true
        try await withTaskCancellationHandler {
            try Task.checkCancellation()
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                export.exportAsynchronously {
                    if export.status == .completed {
                        continuation.resume()
                    } else {
                        continuation.resume(throwing: export.error ?? CompositionError.exportFailed)
                    }
                }
            }
        } onCancel: {
            export.cancelExport()
        }
    }
}
