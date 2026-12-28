// Turns on the Vietnamese Telex keyboard of macOS and selects it.
import Carbon
import Foundation

func sources() -> [TISInputSource] {
    let all = TISCreateInputSourceList(nil, true).takeRetainedValue() as! [TISInputSource]
    return all.filter { name($0).hasPrefix("com.apple.inputmethod.VietnameseIM") }
}
func name(_ source: TISInputSource) -> String {
    guard let id = TISGetInputSourceProperty(source, kTISPropertyInputSourceID) else { return "" }
    return Unmanaged<CFString>.fromOpaque(id).takeUnretainedValue() as String
}
// The input method first, then its modes.
for source in sources().sorted(by: { name($0).count < name($1).count }) where !name(source).contains(".Vietnamese") || name(source).hasSuffix("VietnameseIM") || name(source).hasSuffix("Telex") {
    print("enable", name(source), TISEnableInputSource(source))
}
RunLoop.current.run(until: Date(timeIntervalSinceNow: 1))
guard let telex = sources().first(where: { name($0).hasSuffix("Telex") }) else { print("no Telex"); exit(1) }
let answer = TISSelectInputSource(telex)
RunLoop.current.run(until: Date(timeIntervalSinceNow: 1))
let current = name(TISCopyCurrentKeyboardInputSource().takeRetainedValue())
print("select", answer, current)
exit(current == name(telex) ? 0 : 1)
