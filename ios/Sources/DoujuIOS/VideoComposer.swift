import AVFoundation
import Foundation
import UIKit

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

    static func compose(_ clips: [URL], narration: URL? = nil, watermark: String = "", captions: [String] = [], voices: [[URL]] = [], output: URL) async throws {
        guard !clips.isEmpty else { throw CompositionError.empty }
        let composition = AVMutableComposition()
        guard let video = composition.addMutableTrack(withMediaType: .video,
                                                       preferredTrackID: kCMPersistentTrackID_Invalid),
              let audio = composition.addMutableTrack(withMediaType: .audio,
                                                       preferredTrackID: kCMPersistentTrackID_Invalid) else {
            throw CompositionError.exportFailed
        }
        var cursor = CMTime.zero
        var ranges: [CMTimeRange] = []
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
            ranges.append(CMTimeRange(start: cursor, duration: range.duration))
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
        if voices.contains(where: { !$0.isEmpty }) {
            var parameters: [AVAudioMixInputParameters] = []
            let original = AVMutableAudioMixInputParameters(track: audio)
            for (range, files) in zip(ranges, voices) where !files.isEmpty {
                original.setVolume(0.3, at: range.start)
                original.setVolume(1, at: CMTimeRangeGetEnd(range))
                for file in files {
                    let asset = AVURLAsset(url: file)
                    guard let source = try await asset.loadTracks(withMediaType: .audio).first,
                          let target = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else {
                        throw CompositionError.exportFailed
                    }
                    let sourceRange = try await source.load(.timeRange)
                    let segment = CMTimeMinimum(sourceRange.duration, range.duration)
                    guard segment.isNumeric, CMTimeCompare(segment, .zero) > 0 else { throw CompositionError.exportFailed }
                    try target.insertTimeRange(CMTimeRange(start: sourceRange.start, duration: segment), of: source, at: range.start)
                    let volume = AVMutableAudioMixInputParameters(track: target)
                    volume.setVolume(files.count > 1 ? 0.55 : 0.9, at: range.start)
                    parameters.append(volume)
                }
            }
            let mix = AVMutableAudioMix()
            mix.inputParameters = [original] + parameters
            audioMix = mix
        }
        guard let export = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetHighestQuality),
              export.supportedFileTypes.contains(.mp4) else { throw CompositionError.exportFailed }
        export.outputURL = output
        export.outputFileType = .mp4
        export.audioMix = audioMix
        if (!watermark.isEmpty || captions.contains(where: { !$0.isEmpty })), let referenceSize {
            export.videoComposition = watermarkComposition(
                watermark, track: video, size: referenceSize, duration: cursor, captions: captions, ranges: ranges
            )
        }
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
    private static func watermarkComposition(
        _ text: String, track: AVCompositionTrack, size: CGSize, duration: CMTime, captions: [String], ranges: [CMTimeRange]
    ) -> AVVideoComposition {
        let transform = track.preferredTransform
        let bounds = CGRect(origin: .zero, size: size).applying(transform).standardized
        let canvas = CGRect(origin: .zero, size: bounds.size)
        let normalized = transform.concatenating(CGAffineTransform(translationX: -bounds.minX, y: -bounds.minY))
        let videoLayer = CALayer()
        videoLayer.frame = canvas
        let parent = CALayer()
        parent.frame = canvas
        parent.addSublayer(videoLayer)

        let caption = CATextLayer()
        let margin = max(12, min(canvas.width, canvas.height) * 0.035)
        let font = UIFont.boldSystemFont(ofSize: max(16, min(canvas.width, canvas.height) * 0.04))
        caption.string = NSAttributedString(string: text, attributes: [
            .font: font, .foregroundColor: UIColor.white
        ])
        caption.contentsScale = 2
        caption.alignmentMode = .right
        caption.isWrapped = true
        caption.truncationMode = .end
        caption.shadowOpacity = 0.9
        caption.shadowRadius = 3
        caption.shadowOffset = .zero
        caption.frame = CGRect(x: margin, y: margin, width: max(1, canvas.width - margin * 2), height: ceil(font.lineHeight * 2))
        if !text.isEmpty { parent.addSublayer(caption) }
        for (line, range) in zip(captions, ranges) where !line.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let subtitle = CATextLayer()
            subtitle.string = NSAttributedString(string: line, attributes: [.font: font, .foregroundColor: UIColor.white])
            subtitle.alignmentMode = .center
            subtitle.isWrapped = true
            subtitle.truncationMode = .end
            subtitle.contentsScale = 2
            subtitle.backgroundColor = UIColor.black.withAlphaComponent(0.6).cgColor
            subtitle.frame = CGRect(x: margin, y: margin + caption.frame.height, width: max(1, canvas.width - 2 * margin), height: ceil(font.lineHeight * 3))
            subtitle.opacity = 0
            let show = CABasicAnimation(keyPath: "opacity")
            show.fromValue = 1
            show.toValue = 1
            show.beginTime = AVCoreAnimationBeginTimeAtZero + range.start.seconds
            show.duration = range.duration.seconds
            show.isRemovedOnCompletion = false
            subtitle.add(show, forKey: "subtitleVisibility")
            parent.addSublayer(subtitle)
        }

        let layerInstruction = AVMutableVideoCompositionLayerInstruction(assetTrack: track)
        layerInstruction.setTransform(normalized, at: .zero)
        let instruction = AVMutableVideoCompositionInstruction()
        instruction.timeRange = CMTimeRange(start: .zero, duration: duration)
        instruction.layerInstructions = [layerInstruction]
        let result = AVMutableVideoComposition()
        result.renderSize = canvas.size
        result.frameDuration = CMTime(value: 1, timescale: 30)
        result.instructions = [instruction]
        result.animationTool = AVVideoCompositionCoreAnimationTool(postProcessingAsVideoLayer: videoLayer, in: parent)
        return result
    }
}
