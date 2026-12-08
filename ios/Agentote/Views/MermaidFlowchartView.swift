import SwiftUI

struct MermaidFlowchartView: View {
    let source: String

    var body: some View {
        if let layout = MermaidFlowchartLayout.build(from: source) {
            ScrollView(.horizontal, showsIndicators: true) {
                ZStack(alignment: .topLeading) {
                    Canvas { ctx, _ in
                        let strokeColor = Color.secondary.opacity(0.75)
                        for edge in layout.edges {
                            var path = Path()
                            path.move(to: edge.start)
                            path.addLine(to: edge.mid1)
                            path.addLine(to: edge.mid2)
                            path.addLine(to: edge.end)

                            let style = edge.dashed
                                ? StrokeStyle(lineWidth: 1.4, dash: [4, 4])
                                : StrokeStyle(lineWidth: 1.4)
                            ctx.stroke(path, with: .color(strokeColor), style: style)

                            // Arrowhead
                            let arrow = arrowHeadPath(from: edge.mid2, to: edge.end)
                            ctx.fill(arrow, with: .color(strokeColor))
                        }
                    }
                    .frame(width: layout.totalSize.width, height: layout.totalSize.height)

                    ForEach(layout.placedNodes) { item in
                        Text(item.node.label)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.primary)
                            .lineLimit(1)
                            .frame(width: item.frame.width, height: item.frame.height)
                            .background(
                                DeckTheme.surfaceContainer,
                                in: RoundedRectangle(
                                    cornerRadius: item.node.isRound ? 22 : 8,
                                    style: .continuous
                                )
                            )
                            .overlay(
                                RoundedRectangle(
                                    cornerRadius: item.node.isRound ? 22 : 8,
                                    style: .continuous
                                )
                                .strokeBorder(DeckTheme.outlineVariant, lineWidth: 1.1)
                            )
                            .offset(x: item.frame.minX, y: item.frame.minY)
                    }
                }
                .frame(width: layout.totalSize.width, height: layout.totalSize.height)
            }
            .padding(8)
            .background(DeckTheme.surfaceContainerLow, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        } else {
            ScrollView(.horizontal, showsIndicators: false) {
                Text(source)
                    .font(.caption.monospaced())
                    .padding(12)
                    .textSelection(.enabled)
            }
            .background(DeckTheme.surfaceContainerLow, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
    }

    private func arrowHeadPath(from prev: CGPoint, to end: CGPoint) -> Path {
        let angle = atan2(end.y - prev.y, end.x - prev.x)
        let len: CGFloat = 7.5
        let spread: CGFloat = .pi / 6.5
        let p1 = CGPoint(x: end.x - len * cos(angle - spread), y: end.y - len * sin(angle - spread))
        let p2 = CGPoint(x: end.x - len * cos(angle + spread), y: end.y - len * sin(angle + spread))
        var p = Path()
        p.move(to: end)
        p.addLine(to: p1)
        p.addLine(to: p2)
        p.closeSubpath()
        return p
    }
}

private struct MermaidFlowchartLayout {
    struct Node: Identifiable {
        let id: String
        var label: String
        var isRound: Bool
    }

    struct PlacedNode: Identifiable {
        var id: String { node.id }
        let node: Node
        let frame: CGRect
    }

    struct PlacedEdge {
        let start: CGPoint
        let mid1: CGPoint
        let mid2: CGPoint
        let end: CGPoint
        let dashed: Bool
    }

    let placedNodes: [PlacedNode]
    let edges: [PlacedEdge]
    let totalSize: CGSize

    static func build(from source: String) -> MermaidFlowchartLayout? {
        let lines = source
            .components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty && !$0.hasPrefix("%%") }

        guard let header = lines.first else { return nil }
        let upperHeader = header.uppercased()
        let direction: String
        if upperHeader.hasPrefix("FLOWCHART LR") || upperHeader.hasPrefix("GRAPH LR") { direction = "LR" }
        else if upperHeader.hasPrefix("FLOWCHART RL") || upperHeader.hasPrefix("GRAPH RL") { direction = "RL" }
        else if upperHeader.hasPrefix("FLOWCHART TD") || upperHeader.hasPrefix("FLOWCHART TB") || upperHeader.hasPrefix("GRAPH TD") || upperHeader.hasPrefix("GRAPH TB") { direction = "TD" }
        else { return nil }

        var nodeOrder: [String] = []
        var nodeMap: [String: Node] = [:]
        var rawEdges: [(from: String, to: String, dashed: Bool)] = []

        func ensureNode(_ token: String) -> String? {
            let trimmed = token.trimmingCharacters(in: .whitespaces)
            guard !trimmed.isEmpty else { return nil }
            let (id, label, isRound) = parseNodeToken(trimmed)
            guard !id.isEmpty else { return nil }
            if let existing = nodeMap[id] {
                if label != id && existing.label == existing.id {
                    nodeMap[id] = Node(id: id, label: label, isRound: isRound)
                }
            } else {
                nodeOrder.append(id)
                nodeMap[id] = Node(id: id, label: label, isRound: isRound)
            }
            return id
        }

        let opRegex = try? NSRegularExpression(pattern: "\\s+(-->|-.->|==>|---)(?:\\|[^|]*\\|)?\\s+")
        for rawLine in lines.dropFirst() {
            let line = rawLine.hasSuffix(";") ? String(rawLine.dropLast()).trimmingCharacters(in: .whitespaces) : rawLine
            let lower = line.lowercased()
            if lower.hasPrefix("subgraph") || lower == "end" || lower.hasPrefix("style ") || lower.hasPrefix("classdef ") || lower.hasPrefix("class ") {
                continue
            }
            guard let opRegex else { continue }
            let ns = line as NSString
            let matches = opRegex.matches(in: line, range: NSRange(location: 0, length: ns.length))
            if matches.isEmpty {
                _ = ensureNode(line)
                continue
            }

            var parts: [String] = []
            var ops: [String] = []
            var last = 0
            for m in matches {
                parts.append(ns.substring(with: NSRange(location: last, length: m.range.location - last)))
                ops.append(ns.substring(with: m.range(at: 1)))
                last = m.range.location + m.range.length
            }
            parts.append(ns.substring(from: last))

            for idx in 0..<ops.count {
                let froms = parts[idx].components(separatedBy: "&").map { $0.trimmingCharacters(in: .whitespaces) }
                let tos = parts[idx + 1].components(separatedBy: "&").map { $0.trimmingCharacters(in: .whitespaces) }
                let dashed = ops[idx] == "-.->"
                for f in froms {
                    guard let fid = ensureNode(f) else { continue }
                    for t in tos {
                        guard let tid = ensureNode(t) else { continue }
                        rawEdges.append((fid, tid, dashed))
                    }
                }
            }
        }

        guard !nodeOrder.isEmpty else { return nil }

        // Topological layering
        var layerMap: [String: Int] = Dictionary(uniqueKeysWithValues: nodeOrder.map { ($0, 0) })
        var inDeg: [String: Int] = Dictionary(uniqueKeysWithValues: nodeOrder.map { ($0, 0) })
        var outMap: [String: [String]] = Dictionary(uniqueKeysWithValues: nodeOrder.map { ($0, []) })

        for e in rawEdges where e.from != e.to {
            outMap[e.from, default: []].append(e.to)
            inDeg[e.to, default: 0] += 1
        }

        var queue = nodeOrder.filter { (inDeg[$0] ?? 0) == 0 }
        var visited = Set<String>()
        while !queue.isEmpty {
            let cur = queue.removeFirst()
            visited.insert(cur)
            let curL = layerMap[cur] ?? 0
            for nxt in outMap[cur] ?? [] {
                layerMap[nxt] = max(layerMap[nxt] ?? 0, curL + 1)
                inDeg[nxt, default: 1] -= 1
                if (inDeg[nxt] ?? 0) <= 0 && !visited.contains(nxt) {
                    queue.append(nxt)
                }
            }
        }

        var maxLayer = 0
        var layers: [Int: [Node]] = [:]
        for id in nodeOrder {
            let l = layerMap[id] ?? 0
            maxLayer = max(maxLayer, l)
            if let node = nodeMap[id] {
                layers[l, default: []].append(node)
            }
        }
        if direction == "RL" {
            var flipped: [Int: [Node]] = [:]
            for (l, arr) in layers { flipped[maxLayer - l] = arr }
            layers = flipped
        }

        let isHorizontal = (direction == "LR" || direction == "RL")
        var sizeMap: [String: CGSize] = [:]
        for id in nodeOrder {
            let label = nodeMap[id]?.label ?? id
            let est = estimateWidth(label)
            sizeMap[id] = CGSize(width: max(108, min(320, est + 30)), height: 40)
        }

        let padX: CGFloat = 16
        let padY: CGFloat = 16
        let colGap: CGFloat = 44
        let rowGap: CGFloat = 18

        var frameMap: [String: CGRect] = [:]
        var totalW: CGFloat = 0
        var totalH: CGFloat = 0

        if isHorizontal {
            var curX = padX
            for l in 0...maxLayer {
                let arr = layers[l] ?? []
                let colW = max(108, arr.map { sizeMap[$0.id]?.width ?? 108 }.max() ?? 108)
                var curY = padY
                for n in arr {
                    let s = sizeMap[n.id] ?? CGSize(width: 108, height: 40)
                    frameMap[n.id] = CGRect(x: curX, y: curY, width: s.width, height: s.height)
                    curY += s.height + rowGap
                }
                totalH = max(totalH, curY - rowGap + padY)
                curX += colW + colGap
            }
            totalW = curX - colGap + padX
        } else {
            var curY = padY
            for l in 0...maxLayer {
                let arr = layers[l] ?? []
                var curX = padX
                for n in arr {
                    let s = sizeMap[n.id] ?? CGSize(width: 108, height: 40)
                    frameMap[n.id] = CGRect(x: curX, y: curY, width: s.width, height: s.height)
                    curX += s.width + colGap
                }
                totalW = max(totalW, curX - colGap + padX)
                curY += 40 + rowGap
            }
            totalH = curY - rowGap + padY
        }

        let placedNodes = nodeOrder.compactMap { id -> PlacedNode? in
            guard let node = nodeMap[id], let frame = frameMap[id] else { return nil }
            return PlacedNode(node: node, frame: frame)
        }

        let placedEdges = rawEdges.compactMap { e -> PlacedEdge? in
            guard let a = frameMap[e.from], let b = frameMap[e.to] else { return nil }
            if isHorizontal {
                let forward = a.minX <= b.minX
                let x1 = forward ? a.maxX : a.minX
                let y1 = a.midY
                let x2 = forward ? b.minX : b.maxX
                let y2 = b.midY
                let mx = (x1 + x2) / 2
                return PlacedEdge(
                    start: CGPoint(x: x1, y: y1),
                    mid1: CGPoint(x: mx, y: y1),
                    mid2: CGPoint(x: mx, y: y2),
                    end: CGPoint(x: x2, y: y2),
                    dashed: e.dashed
                )
            } else {
                let x1 = a.midX
                let y1 = a.maxY
                let x2 = b.midX
                let y2 = b.minY
                let my = (y1 + y2) / 2
                return PlacedEdge(
                    start: CGPoint(x: x1, y: y1),
                    mid1: CGPoint(x: x1, y: my),
                    mid2: CGPoint(x: x2, y: my),
                    end: CGPoint(x: x2, y: y2),
                    dashed: e.dashed
                )
            }
        }

        return MermaidFlowchartLayout(
            placedNodes: placedNodes,
            edges: placedEdges,
            totalSize: CGSize(width: max(totalW, 120), height: max(totalH, 72))
        )
    }

    private static func parseNodeToken(_ token: String) -> (id: String, label: String, isRound: Bool) {
        let delimiters: [(open: String, close: String, round: Bool)] = [
            ("([", "])", true),
            ("[[", "]]", false),
            ("[", "]", false),
            ("(", ")", true),
            ("{", "}", false),
        ]
        for d in delimiters {
            if let openRange = token.range(of: d.open), token.hasSuffix(d.close) {
                let id = String(token[..<openRange.lowerBound]).trimmingCharacters(in: .whitespaces)
                let start = openRange.upperBound
                let end = token.index(token.endIndex, offsetBy: -d.close.count)
                if start <= end && !id.isEmpty {
                    var label = String(token[start..<end]).trimmingCharacters(in: .whitespaces)
                    if (label.hasPrefix("\"") && label.hasSuffix("\"")) || (label.hasPrefix("'") && label.hasSuffix("'")) {
                        label = String(label.dropFirst().dropLast())
                    }
                    return (id, label, d.round)
                }
            }
        }
        return (token, token, false)
    }

    private static func estimateWidth(_ text: String) -> CGFloat {
        var w: CGFloat = 0
        for scalar in text.unicodeScalars {
            w += scalar.value > 0x2E80 ? 12.5 : 7.2
        }
        return w
    }
}
