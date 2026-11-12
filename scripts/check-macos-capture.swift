import Foundation
import ScreenCaptureKit
import CoreGraphics
import CoreImage
import CoreMedia
import CoreVideo

// A manual integration-test helper, never included in the desktop app. Capture
// only the rectangle covered by the test's own backdrop and two colour boxes.
// Emit pixel counts only: no screen image is saved or sent anywhere.
private let outputQueue = DispatchQueue(label: "pig.capture.check.output")
private func emit(_ values: [String: Any]) {
    outputQueue.sync {
        guard let data = try? JSONSerialization.data(withJSONObject: values),
              let line = String(data: data, encoding: .utf8) else { return }
        print(line)
        fflush(stdout)
    }
}

private func count(_ image: CGImage) -> [String: Any] {
    let width = image.width, height = image.height
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    guard let context = CGContext(data: &bytes, width: width, height: height,
        bitsPerComponent: 8, bytesPerRow: width * 4,
        space: CGColorSpace(name: CGColorSpace.sRGB)!,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return ["error": "sRGB conversion failed"] }
    context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    var magenta = 0, green = 0, background = 0
    for offset in stride(from: 0, to: bytes.count, by: 4) {
        let r = bytes[offset], g = bytes[offset + 1], b = bytes[offset + 2]
        if r > 200 && b > 200 && g < 70 { magenta += 1 }
        if g > 200 && r < 70 && b < 70 { green += 1 }
        if r > 15 && r < 60 && g > 55 && g < 115 && b > 135 && b < 205 { background += 1 }
    }
    return ["magenta": magenta, "green": green, "background": background, "width": width, "height": height]
}

private final class Frames: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    private let context = CIContext()
    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, let buffer = CMSampleBufferGetImageBuffer(sample),
              let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
              let rawStatus = attachments.first?[.status] as? Int,
              SCFrameStatus(rawValue: rawStatus) == .complete else { return }
        let input = CIImage(cvPixelBuffer: buffer)
        // Convert the display colour space to sRGB before counting, as wide
        // gamut green can contain a substantial red component in raw BGRA.
        guard let image = context.createCGImage(input, from: input.extent,
            format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!) else { return }
        emit(count(image))
    }
    func stream(_ stream: SCStream, didStopWithError error: Error) {
        emit(["error": error.localizedDescription])
    }
}

@main private struct CaptureCheck {
    static func main() async {
        do {
            let args = CommandLine.arguments
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
            guard args.count == 7, let id = UInt32(args[2]), let x = Double(args[3]),
                  let y = Double(args[4]), let w = Double(args[5]), let h = Double(args[6]),
                  let display = content.displays.first(where: { $0.displayID == id }) else {
                throw NSError(domain: "Invalid capture check arguments or missing display", code: 1)
            }
            // Do not exclude our windows on the capture side. The exclusion
            // must be a result of the target Electron window's native flag.
            let filter = SCContentFilter(display: display, excludingWindows: [])
            let config = SCStreamConfiguration()
            config.sourceRect = CGRect(x: x, y: y, width: w, height: h)
            config.width = Int(w)
            config.height = Int(h)
            config.showsCursor = false
            config.capturesAudio = false
            config.minimumFrameInterval = CMTime(value: 1, timescale: 10)
            config.pixelFormat = kCVPixelFormatType_32BGRA
            if args[1] == "snapshot" {
                emit(count(try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)))
                return
            }
            guard args[1] == "stream" else { throw NSError(domain: "Invalid capture check mode", code: 1) }
            let frames = Frames()
            let stream = SCStream(filter: filter, configuration: config, delegate: frames)
            try stream.addStreamOutput(frames, type: .screen, sampleHandlerQueue: DispatchQueue(label: "pig.capture.check.frames"))
            try await stream.startCapture()
            emit(["event": "started"])
            Task.detached {
                while let command = readLine() {
                    if command == "refresh" {
                        do {
                            try await stream.updateContentFilter(filter)
                            emit(["event": "filter-refreshed"])
                        } catch { emit(["error": error.localizedDescription]) }
                    }
                }
            }
            // Bound the helper's lifetime even if the parent crashes.
            try await Task.sleep(nanoseconds: 20_000_000_000)
            try await stream.stopCapture()
        } catch {
            emit(["error": error.localizedDescription])
            exit(1)
        }
    }
}
