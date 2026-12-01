import AVFoundation
// usage: swift tts.swift outdir "line0" "line1" ...
let args = CommandLine.arguments
let dir = args[1]
let synth = AVSpeechSynthesizer()
let voice = AVSpeechSynthesisVoice(identifier: "com.apple.siri.natural.Nora")!
for (i, line) in args.dropFirst(2).enumerated() {
    let u = AVSpeechUtterance(string: line)
    u.voice = voice
    u.rate = 0.53
    u.pitchMultiplier = 1.03
    var file: AVAudioFile?
    var done = false
    synth.write(u) { buf in
        guard let pcm = buf as? AVAudioPCMBuffer else { return }
        if pcm.frameLength == 0 { done = true; return }
        if file == nil {
            file = try! AVAudioFile(forWriting: URL(fileURLWithPath: "\(dir)/vo\(i).caf"), settings: pcm.format.settings,
                                    commonFormat: pcm.format.commonFormat, interleaved: pcm.format.isInterleaved)
        }
        try! file!.write(from: pcm)
    }
    while !done { RunLoop.current.run(until: Date().addingTimeInterval(0.05)) }
    file = nil
}
