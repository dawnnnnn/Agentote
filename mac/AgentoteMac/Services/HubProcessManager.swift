import Foundation
import Observation

@Observable
@MainActor
final class HubProcessManager {
    var isManagedRunning = false
    var serverDirectory: String {
        didSet { UserDefaults.standard.set(serverDirectory, forKey: "agentote.mac.serverDir") }
    }
    var logs: String = ""

    private var process: Process?

    init() {
        let defaultDir = "/Users/jiuyang/Mist/labs/Agentote/server"
        let saved = UserDefaults.standard.string(forKey: "agentote.mac.serverDir") ?? defaultDir
        self.serverDirectory = saved
    }

    func readLocalToken() -> String? {
        let configURL = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".agentote/config.json")
        guard let data = try? Data(contentsOf: configURL),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let token = json["token"] as? String, !token.isEmpty else {
            return nil
        }
        return token
    }

    func startIfNeeded(port: Int = 8787) async -> Bool {
        if await isReachable(port: port) {
            return true
        }
        return startServer()
    }

    func startServer() -> Bool {
        if let process, process.isRunning {
            isManagedRunning = true
            return true
        }

        let bunCandidates = [
            "/opt/homebrew/bin/bun",
            "/usr/local/bin/bun",
            FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".bun/bin/bun").path,
        ]
        guard let bunPath = bunCandidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else {
            logs += "\n[AgentoteMac] Could not find `bun` executable."
            return false
        }

        guard FileManager.default.fileExists(atPath: serverDirectory + "/src/index.ts") else {
            logs += "\n[AgentoteMac] Server directory not found: \(serverDirectory)"
            return false
        }

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: bunPath)
        proc.arguments = ["run", "src/index.ts"]
        proc.currentDirectoryURL = URL(fileURLWithPath: serverDirectory)

        var env = ProcessInfo.processInfo.environment
        let extraPath = "/opt/homebrew/bin:/usr/local/bin:" + FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".local/bin").path
        env["PATH"] = extraPath + ":" + (env["PATH"] ?? "/usr/bin:/bin")
        proc.environment = env

        let pipe = Pipe()
        proc.standardOutput = pipe
        proc.standardError = pipe
        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty, let text = String(data: data, encoding: .utf8) else { return }
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.logs = String((self.logs + text).suffix(8000))
            }
        }

        proc.terminationHandler = { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.isManagedRunning = false
            }
        }

        do {
            try proc.run()
            self.process = proc
            self.isManagedRunning = true
            return true
        } catch {
            logs += "\n[AgentoteMac] Failed to launch Hub: \(error.localizedDescription)"
            return false
        }
    }

    func stopServer() {
        process?.terminate()
        process = nil
        isManagedRunning = false
    }

    private func isReachable(port: Int) async -> Bool {
        guard let url = URL(string: "http://127.0.0.1:\(port)/health") else { return false }
        var req = URLRequest(url: url)
        req.timeoutInterval = 1.5
        do {
            let (_, resp) = try await URLSession.shared.data(for: req)
            return (resp as? HTTPURLResponse)?.statusCode == 200
        } catch {
            return false
        }
    }
}
