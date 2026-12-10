// GT Tracker (Mac launcher): serves the app folder on 127.0.0.1, opens it in the default browser, and reads text from images with Apple Vision.
//   GET  /...        static files from the app folder
//   GET  /ocr/ping   {"engine":"vision"}  (the page asks this to know a screen reader is available)
//   POST /ocr        body = a JPEG/PNG; reply = {"w":..,"h":..,"lines":[{"text","x0","y0","x1","y1","conf"}]} in pixels, top-left origin
// Nothing leaves the machine: the listener is loopback only and Vision runs on-device.
import Cocoa
import Network
import Vision

let port: UInt16 = CommandLine.arguments.count > 2 ? UInt16(CommandLine.arguments[2]) ?? 8765 : 8765
// The app folder is the first one, starting beside this launcher and walking up, that holds index.html,
// so the launcher works wherever the folder is put and from any alias or shortcut to it.
func trackerDir() -> String? {
    if CommandLine.arguments.count > 1 { return CommandLine.arguments[1] }
    var dir = (Bundle.main.bundlePath as NSString).deletingLastPathComponent
    for _ in 0..<4 {
        if FileManager.default.fileExists(atPath: dir + "/index.html") { return dir }
        dir = (dir as NSString).deletingLastPathComponent
    }
    return nil
}

let mime = ["html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css", "json": "application/json",
            "gz": "application/gzip", "wasm": "application/wasm", "jpg": "image/jpeg", "png": "image/png", "webm": "video/webm",
            "svg": "image/svg+xml", "md": "text/plain; charset=utf-8", "txt": "text/plain; charset=utf-8"]

func recognise(_ data: Data) -> Data {
    guard let src = CGImageSourceCreateWithData(data as CFData, nil), let cg = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
        return Data("{\"error\":\"unreadable image\"}".utf8)
    }
    let w = Double(cg.width), h = Double(cg.height)
    let req = VNRecognizeTextRequest()
    req.recognitionLevel = .accurate
    req.usesLanguageCorrection = false          // names and car models are not dictionary words
    req.minimumTextHeight = 0.004
    try? VNImageRequestHandler(cgImage: cg, options: [:]).perform([req])
    let lines: [[String: Any]] = (req.results ?? []).compactMap { o in
        guard let c = o.topCandidates(1).first else { return nil }
        let b = o.boundingBox                   // normalised, origin bottom-left
        return ["text": c.string, "x0": b.minX * w, "x1": b.maxX * w, "y0": (1 - b.maxY) * h, "y1": (1 - b.minY) * h, "conf": Double(c.confidence)]
    }
    return (try? JSONSerialization.data(withJSONObject: ["w": w, "h": h, "lines": lines])) ?? Data("{}".utf8)
}

final class Server {
    let root: String
    let listener: NWListener
    init(root: String) throws {
        self.root = (root as NSString).standardizingPath
        let p = NWParameters.tcp
        p.requiredInterfaceType = .loopback
        listener = try NWListener(using: p, on: NWEndpoint.Port(rawValue: port)!)
    }
    func start(failed: @escaping () -> Void) {
        listener.newConnectionHandler = { [self] c in handle(c) }
        listener.stateUpdateHandler = { if case .failed = $0 { failed() } }
        listener.start(queue: .global())
    }
    func handle(_ c: NWConnection) {
        c.start(queue: .global())
        read(c, Data())
    }
    func read(_ c: NWConnection, _ buf: Data) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [self] chunk, _, done, err in
            var b = buf; if let chunk = chunk { b.append(chunk) }
            if let end = b.range(of: Data("\r\n\r\n".utf8)) {
                let head = String(decoding: b[..<end.lowerBound], as: UTF8.self)
                let len = head.components(separatedBy: "\r\n").compactMap { l -> Int? in l.lowercased().hasPrefix("content-length:") ? Int(l.dropFirst(15).trimmingCharacters(in: .whitespaces)) : nil }.first ?? 0
                if b.count - end.upperBound >= len { respond(c, head, Data(b[end.upperBound...].prefix(len))); return }
            }
            if done || err != nil { c.cancel(); return }
            read(c, b)
        }
    }
    func send(_ c: NWConnection, _ status: String, _ type: String, _ body: Data) {
        var h = Data("HTTP/1.1 \(status)\r\nContent-Type: \(type)\r\nContent-Length: \(body.count)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n".utf8)
        h.append(body)
        c.send(content: h, completion: .contentProcessed { _ in c.cancel() })
    }
    func respond(_ c: NWConnection, _ head: String, _ body: Data) {
        let first = head.components(separatedBy: "\r\n")[0].components(separatedBy: " ")
        guard first.count >= 2 else { return send(c, "400 Bad Request", "text/plain", Data()) }
        let method = first[0], path = (first[1].components(separatedBy: "?")[0]).removingPercentEncoding ?? first[1]
        if path == "/ocr/ping" { return send(c, "200 OK", "application/json", Data("{\"engine\":\"vision\"}".utf8)) }
        if path == "/ocr" && method == "POST" { return send(c, "200 OK", "application/json", recognise(body)) }
        var file = (root + (path == "/" ? "/index.html" : path) as NSString).standardizingPath
        var isDir: ObjCBool = false
        if FileManager.default.fileExists(atPath: file, isDirectory: &isDir), isDir.boolValue { file += "/index.html" }
        guard file.hasPrefix(root), let data = FileManager.default.contents(atPath: file) else { return send(c, "404 Not Found", "text/plain", Data("not found".utf8)) }
        send(c, "200 OK", mime[(file as NSString).pathExtension.lowercased()] ?? "application/octet-stream", data)
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    var server: Server?
    func openChrome() {
        NSWorkspace.shared.open(URL(string: "http://localhost:\(port)/")!)
    }
    func alert(_ m: String) { let a = NSAlert(); a.messageText = "GT Tracker"; a.informativeText = m; a.runModal(); NSApp.terminate(nil) }
    func applicationDidFinishLaunching(_ n: Notification) {
        installMenu()
        guard let dir = trackerDir() else { return alert("GT Tracker's files were not found. Keep this launcher inside the GT Tracker folder, next to index.html or up to three folders below it.") }
        do {
            let s = try Server(root: dir); server = s
            s.start { DispatchQueue.main.async { self.alert("Port \(port) is already in use. Close the other GT Tracker or the older launcher's server, then try again.") } }
            if ProcessInfo.processInfo.environment["GT_NO_OPEN"] == nil { DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { self.openChrome() } }
        } catch { alert("Could not start the local server: \(error)") }
    }
    // A bare Cocoa app has no menu bar, so Cmd+Q and "Quit" do nothing until one is installed.
    func installMenu() {
        let main = NSMenu(), item = NSMenuItem(), menu = NSMenu()
        main.addItem(item); item.submenu = menu
        menu.addItem(withTitle: "About GT Tracker", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        menu.addItem(.separator())
        menu.addItem(withTitle: "Hide GT Tracker", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit GT Tracker", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        NSApp.mainMenu = main
    }
    func applicationShouldHandleReopen(_ a: NSApplication, hasVisibleWindows: Bool) -> Bool { openChrome(); return true }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
