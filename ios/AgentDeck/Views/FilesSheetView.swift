import SwiftUI

struct FilesSheetView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let sessionId: String

    @State private var currentPath = ""
    @State private var result: FileBrowserResult?
    @State private var errorMessage: String?
    @State private var isLoading = false

    var body: some View {
        NavigationStack {
            Group {
                if isLoading {
                    ProgressView("Loading…")
                } else if let errorMessage {
                    ContentUnavailableView("Unable to Load", systemImage: "exclamationmark.triangle", description: Text(errorMessage))
                } else if let result {
                    if let entries = result.entries {
                        List {
                            if !currentPath.isEmpty {
                                Button {
                                    let parent = (currentPath as NSString).deletingLastPathComponent
                                    Task { await load(path: parent == "." ? "" : parent) }
                                } label: {
                                    Label("..", systemImage: "arrow.uturn.backward")
                                        .foregroundStyle(DeckTheme.accent)
                                }
                            }
                            ForEach(entries) { entry in
                                Button {
                                    Task { await load(path: entry.path) }
                                } label: {
                                    HStack(spacing: 10) {
                                        Image(systemName: entry.isDirectory ? "folder.fill" : "doc.text")
                                            .foregroundStyle(entry.isDirectory ? DeckTheme.accent : .secondary)
                                        Text(entry.name)
                                            .foregroundStyle(.primary)
                                        Spacer()
                                        if !entry.isDirectory {
                                            Text(ByteCountFormatter.string(fromByteCount: Int64(entry.sizeBytes), countStyle: .file))
                                                .font(.caption2)
                                                .foregroundStyle(.secondary)
                                        } else {
                                            Image(systemName: "chevron.right")
                                                .font(.caption2)
                                                .foregroundStyle(.tertiary)
                                        }
                                    }
                                }
                            }
                        }
                    } else if result.isBinary == true {
                        ContentUnavailableView("Binary File", systemImage: "doc.zipper", description: Text(result.currentPath))
                    } else if let content = result.fileContent {
                        ScrollView([.vertical, .horizontal]) {
                            Text(content)
                                .font(.caption2.monospaced())
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding()
                                .textSelection(.enabled)
                        }
                    }
                }
            }
            .navigationTitle(currentPath.isEmpty ? "Workspace Files" : (currentPath as NSString).lastPathComponent)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    if result?.entries == nil && !currentPath.isEmpty {
                        Button("Back") {
                            let parent = (currentPath as NSString).deletingLastPathComponent
                            Task { await load(path: parent == "." ? "" : parent) }
                        }
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                }
            }
            .task {
                await load(path: "")
            }
        }
    }

    private func load(path: String) async {
        isLoading = true
        errorMessage = nil
        do {
            let res = try await store.browseFiles(sessionId: sessionId, path: path)
            currentPath = res.currentPath
            result = res
        } catch {
            errorMessage = error.localizedDescription
        }
        isLoading = false
    }
}
