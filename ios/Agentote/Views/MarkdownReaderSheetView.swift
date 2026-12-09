import SwiftUI
import UIKit
import WebKit

struct MarkdownReaderSheetView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    let sessionId: String
    let deviceName: String
    var initialFilePath: String? = nil
    var initialMarkdown: String = ""
    var initialTitle: String = "Markdown 文档阅读"
    var initialURL: URL? = nil

    enum ReaderMode: String, CaseIterable {
        case markdown = "Markdown"
        case webview = "WebView"
    }

    @State private var mode: ReaderMode = .markdown
    @State private var filePath: String?
    @State private var markdownText: String = ""
    @State private var isLoadingFile = false
    @State private var loadError: String?
    @State private var largeFont = false
    @State private var copiedAll = false
    @State private var showTOC = false

    @State private var webURL: URL = URL(string: "https://docs.anthropic.com/en/docs/claude-code")!
    @State private var webReloadToken = UUID()
    @State private var webCanGoBack = false
    @State private var webCanGoForward = false
    @State private var webNavAction: WebNavAction?

    enum WebNavAction: Equatable {
        case back(UUID)
        case forward(UUID)
    }

    var body: some View {
        ZStack(alignment: .bottom) {
            DeckTheme.surface.ignoresSafeArea()

            VStack(spacing: 0) {
                // Liquid Glass Top Navigation & Mode Switcher
                HStack(spacing: 10) {
                    Button {
                        dismiss()
                    } label: {
                        Image(systemName: "arrow.left")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .frame(width: 36, height: 36)
                            .background(DeckTheme.surfaceContainer.opacity(0.85), in: Circle())
                    }
                    .buttonStyle(.plain)

                    Spacer()

                    HStack(spacing: 4) {
                        modePill(.markdown, icon: "doc.text", title: "Markdown")
                        modePill(.webview, icon: "globe", title: "WebView")
                    }
                    .padding(4)
                    .background(DeckTheme.surfaceContainer.opacity(0.9), in: Capsule())

                    Spacer()

                    Menu {
                        Button {
                            UIPasteboard.general.string = markdownText
                            copiedAll = true
                        } label: {
                            Label(copiedAll ? "已复制全文" : "复制 Markdown 原文", systemImage: "doc.on.doc")
                        }
                        Button {
                            largeFont.toggle()
                        } label: {
                            Label(largeFont ? "标准字号" : "增大字号", systemImage: "textformat.size")
                        }
                    } label: {
                        Image(systemName: "ellipsis")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .frame(width: 36, height: 36)
                            .background(DeckTheme.surfaceContainer.opacity(0.85), in: Circle())
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .background(.ultraThinMaterial)

                if mode == .markdown {
                    markdownContentView
                } else {
                    webViewContent
                }
            }

            // Floating Liquid Glass Bottom Action Dock
            floatingBottomDock
        }
        .toolbar(.hidden, for: .navigationBar)
        .task {
            if let initialURL {
                webURL = initialURL
                mode = .webview
            }
            if let initialFilePath, !initialFilePath.isEmpty {
                filePath = initialFilePath
                await loadFile(path: initialFilePath)
            } else {
                markdownText = initialMarkdown
            }
        }
    }

    private func modePill(_ target: ReaderMode, icon: String, title: String) -> some View {
        let active = mode == target
        return Button {
            withAnimation(.easeInOut(duration: 0.18)) {
                mode = target
            }
        } label: {
            HStack(spacing: 5) {
                Image(systemName: icon)
                    .font(.caption.weight(.medium))
                Text(title)
                    .font(.caption.weight(.semibold))
            }
            .foregroundStyle(active ? DeckTheme.onAccent : .secondary)
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(active ? DeckTheme.accent : Color.clear, in: Capsule())
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private var markdownContentView: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Color.clear.frame(height: 1).id("md-top")

                    // Document Header
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 8) {
                            Circle()
                                .fill(DeckTheme.success)
                                .frame(width: 8, height: 8)
                            Text(filePath ?? "session-response.md")
                                .font(.caption.monospaced())
                                .foregroundStyle(DeckTheme.accent)
                                .lineLimit(1)
                        }
                        Text(initialTitle)
                            .font(.title2.weight(.semibold))
                            .foregroundStyle(.primary)
                        Text("\(deviceName) · Markdown 阅读视图")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }

                    if isLoadingFile {
                        HStack(spacing: 10) {
                            ProgressView()
                            Text("正在加载文档…")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                        .padding(.vertical, 24)
                    } else if let loadError {
                        VStack(alignment: .leading, spacing: 8) {
                            Label("无法加载文档", systemImage: "exclamationmark.triangle.fill")
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(DeckTheme.danger)
                            Text(loadError)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(DeckTheme.errorContainer.opacity(0.45), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    } else {
                        let blocks = parseMarkdownBlocks(markdownText)
                        ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                            renderMarkdownBlock(block)
                        }

                        if let firstURL = extractFirstURL(from: markdownText) {
                            externalLinkCard(url: firstURL)
                        }
                    }

                    Spacer(minLength: 96)
                }
                .padding(.horizontal, 18)
                .padding(.top, 14)
            }
            .onChange(of: showTOC) { _, _ in
                withAnimation {
                    proxy.scrollTo("md-top", anchor: .top)
                }
            }
        }
    }

    @ViewBuilder
    private var webViewContent: some View {
        VStack(spacing: 0) {
            // Liquid Glass WebView Address Bar
            HStack(spacing: 10) {
                HStack(spacing: 6) {
                    Image(systemName: "lock.fill")
                        .font(.caption2)
                        .foregroundStyle(DeckTheme.success)
                    Text(webURL.host ?? webURL.absoluteString)
                        .font(.caption.monospaced())
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Spacer()
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(DeckTheme.surface, in: Capsule())

                Button {
                    webReloadToken = UUID()
                } label: {
                    Image(systemName: "arrow.clockwise")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .background(DeckTheme.surfaceContainerLow.opacity(0.85))

            InAppWebView(
                url: webURL,
                reloadToken: webReloadToken,
                navAction: webNavAction,
                canGoBack: $webCanGoBack,
                canGoForward: $webCanGoForward
            )
            .ignoresSafeArea(edges: .bottom)
        }
    }

    private var floatingBottomDock: some View {
        HStack(spacing: 14) {
            if mode == .markdown {
                Button {
                    showTOC.toggle()
                } label: {
                    Image(systemName: "list.bullet.indent")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .frame(width: 34, height: 34)
                }
                .buttonStyle(.plain)

                Button {
                    largeFont.toggle()
                } label: {
                    Image(systemName: "textformat.size")
                        .font(.subheadline)
                        .foregroundStyle(largeFont ? DeckTheme.accent : .secondary)
                        .frame(width: 34, height: 34)
                }
                .buttonStyle(.plain)

                Button {
                    withAnimation(.easeInOut(duration: 0.18)) {
                        mode = .webview
                    }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "globe")
                            .font(.caption.weight(.semibold))
                        Text("打开 WebView")
                            .font(.caption.weight(.semibold))
                    }
                    .foregroundStyle(DeckTheme.onPrimaryContainer)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .background(DeckTheme.primaryContainer, in: Capsule())
                }
                .buttonStyle(.plain)

                Button {
                    UIPasteboard.general.string = markdownText
                    copiedAll = true
                } label: {
                    Image(systemName: copiedAll ? "checkmark" : "square.and.arrow.up")
                        .font(.subheadline)
                        .foregroundStyle(copiedAll ? DeckTheme.success : .secondary)
                        .frame(width: 34, height: 34)
                }
                .buttonStyle(.plain)
            } else {
                Button {
                    webNavAction = .back(UUID())
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.subheadline)
                        .foregroundStyle(webCanGoBack ? Color.primary : Color.secondary.opacity(0.4))
                        .frame(width: 34, height: 34)
                }
                .disabled(!webCanGoBack)
                .buttonStyle(.plain)

                Button {
                    webNavAction = .forward(UUID())
                } label: {
                    Image(systemName: "chevron.right")
                        .font(.subheadline)
                        .foregroundStyle(webCanGoForward ? Color.primary : Color.secondary.opacity(0.4))
                        .frame(width: 34, height: 34)
                }
                .disabled(!webCanGoForward)
                .buttonStyle(.plain)

                Button {
                    withAnimation(.easeInOut(duration: 0.18)) {
                        mode = .markdown
                    }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "doc.text")
                            .font(.caption.weight(.semibold))
                        Text("返回文档")
                            .font(.caption.weight(.semibold))
                    }
                    .foregroundStyle(DeckTheme.onAccent)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .background(DeckTheme.accent, in: Capsule())
                }
                .buttonStyle(.plain)

                Button {
                    UIApplication.shared.open(webURL)
                } label: {
                    Image(systemName: "safari")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .frame(width: 34, height: 34)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .background(.ultraThinMaterial, in: Capsule())
        .shadow(color: .black.opacity(0.14), radius: 14, y: 4)
        .padding(.horizontal, 20)
        .padding(.bottom, 14)
    }

    private func externalLinkCard(url: URL) -> some View {
        Button {
            webURL = url
            withAnimation { mode = .webview }
        } label: {
            HStack(spacing: 12) {
                Image(systemName: "globe")
                    .font(.title3)
                    .foregroundStyle(DeckTheme.onPrimaryContainer)
                    .frame(width: 40, height: 40)
                    .background(DeckTheme.primaryContainer, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(url.host ?? "外部网页")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                    Text(url.absoluteString)
                        .font(.caption2.monospaced())
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer()
                Image(systemName: "arrow.up.right.square")
                    .foregroundStyle(DeckTheme.accent)
            }
            .padding(14)
            .background(DeckTheme.surfaceContainerLow, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    private func loadFile(path: String) async {
        isLoadingFile = true
        loadError = nil
        do {
            let res = try await store.browseFiles(sessionId: sessionId, path: path)
            markdownText = res.fileContent ?? (res.isBinary == true ? "（二进制文件暂不支持文本预览）" : "")
        } catch {
            loadError = error.localizedDescription
        }
        isLoadingFile = false
    }

    private enum MarkdownBlock {
        case heading(level: Int, text: String)
        case code(lang: String, content: String)
        case quote(text: String)
        case paragraph(text: String)
    }

    private func parseMarkdownBlocks(_ raw: String) -> [MarkdownBlock] {
        var blocks: [MarkdownBlock] = []
        let lines = raw.components(separatedBy: .newlines)
        var i = 0
        var paraBuf: [String] = []

        func flushPara() {
            let joined = paraBuf.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            if !joined.isEmpty { blocks.append(.paragraph(text: joined)) }
            paraBuf.removeAll()
        }

        while i < lines.count {
            let line = lines[i]
            if line.hasPrefix("```") {
                flushPara()
                let lang = String(line.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                var codeLines: [String] = []
                i += 1
                while i < lines.count && !lines[i].hasPrefix("```") {
                    codeLines.append(lines[i])
                    i += 1
                }
                blocks.append(.code(lang: lang.isEmpty ? "code" : lang, content: codeLines.joined(separator: "\n")))
            } else if line.hasPrefix("#") {
                flushPara()
                let level = line.prefix(while: { $0 == "#" }).count
                let text = String(line.dropFirst(level)).trimmingCharacters(in: .whitespaces)
                if !text.isEmpty {
                    blocks.append(.heading(level: min(level, 4), text: text))
                }
            } else if line.hasPrefix(">") {
                flushPara()
                let text = String(line.dropFirst()).trimmingCharacters(in: .whitespaces)
                if !text.isEmpty {
                    blocks.append(.quote(text: text))
                }
            } else if line.trimmingCharacters(in: .whitespaces).isEmpty {
                flushPara()
            } else {
                paraBuf.append(line)
            }
            i += 1
        }
        flushPara()
        return blocks
    }

    @ViewBuilder
    private func renderMarkdownBlock(_ block: MarkdownBlock) -> some View {
        switch block {
        case .heading(let level, let text):
            Text(LocalizedStringKey(text))
                .font(level == 1 ? .title2.weight(.semibold) : (level == 2 ? .title3.weight(.semibold) : .headline))
                .foregroundStyle(.primary)
                .padding(.top, 4)

        case .code(let lang, let content):
            if lang.lowercased() == "mermaid" {
                MermaidFlowchartView(source: content)
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    HStack {
                        Text(lang)
                            .font(.caption2.monospaced())
                            .foregroundStyle(.secondary)
                        Spacer()
                        Button("复制") {
                            UIPasteboard.general.string = content
                        }
                        .font(.caption2.weight(.medium))
                        .foregroundStyle(DeckTheme.accent)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(DeckTheme.surfaceContainer)

                    ScrollView(.horizontal, showsIndicators: false) {
                        Text(content)
                            .font(.system(size: largeFont ? 14 : 12.5, design: .monospaced))
                            .foregroundStyle(.primary)
                            .padding(12)
                            .textSelection(.enabled)
                    }
                    .background(DeckTheme.surfaceContainerLow)
                }
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            }

        case .quote(let text):
            HStack(spacing: 12) {
                RoundedRectangle(cornerRadius: 2)
                    .fill(DeckTheme.accent)
                    .frame(width: 4)
                Text(LocalizedStringKey(text))
                    .font(largeFont ? .body : .subheadline)
                    .foregroundStyle(.primary)
                    .padding(.vertical, 8)
            }
            .padding(.trailing, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(DeckTheme.primaryContainer.opacity(0.35), in: RoundedRectangle(cornerRadius: 12, style: .continuous))

        case .paragraph(let text):
            Text(LocalizedStringKey(text))
                .font(largeFont ? .title3 : .body)
                .lineSpacing(4)
                .foregroundStyle(.primary)
                .textSelection(.enabled)
        }
    }

    private func extractFirstURL(from text: String) -> URL? {
        guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return nil }
        let range = NSRange(text.startIndex..., in: text)
        return detector.firstMatch(in: text, options: [], range: range)?.url
    }
}

private struct InAppWebView: UIViewRepresentable {
    let url: URL
    let reloadToken: UUID
    let navAction: MarkdownReaderSheetView.WebNavAction?
    @Binding var canGoBack: Bool
    @Binding var canGoForward: Bool

    func makeCoordinator() -> Coordinator { Coordinator(parent: self) }

    func makeUIView(context: Context) -> WKWebView {
        let webView = WKWebView()
        webView.navigationDelegate = context.coordinator
        webView.load(URLRequest(url: url))
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        if context.coordinator.lastReloadToken != reloadToken {
            context.coordinator.lastReloadToken = reloadToken
            if uiView.url != url {
                uiView.load(URLRequest(url: url))
            } else {
                uiView.reload()
            }
        }
        if context.coordinator.lastNavAction != navAction, let navAction {
            context.coordinator.lastNavAction = navAction
            switch navAction {
            case .back: if uiView.canGoBack { uiView.goBack() }
            case .forward: if uiView.canGoForward { uiView.goForward() }
            }
        }
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        let parent: InAppWebView
        var lastReloadToken: UUID?
        var lastNavAction: MarkdownReaderSheetView.WebNavAction?

        init(parent: InAppWebView) {
            self.parent = parent
            self.lastReloadToken = parent.reloadToken
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            parent.canGoBack = webView.canGoBack
            parent.canGoForward = webView.canGoForward
        }
    }
}
