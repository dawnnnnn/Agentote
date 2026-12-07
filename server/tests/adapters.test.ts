import { describe, expect, test } from "bun:test";
import { parseClaudeStreamLine } from "../src/adapters/claude";
import { parseCodexFrame } from "../src/adapters/codex";
import {
  parseAgyCliStreamLine,
  parseAntigravityTranscriptLine,
} from "../src/adapters/antigravity";
import { parseAcpUpdate } from "../src/adapters/acp";
import {
  buildPairingUri,
  encodeQrMatrix,
  pickBestIpFromInterfaces,
  renderQrSvg,
  renderQrTerminal,
} from "../src/services/qr";

describe("ClaudeCodeAdapter stream-json parser", () => {
  test("parses system init", () => {
    const events = parseClaudeStreamLine(
      JSON.stringify({
        type: "system",
        subtype: "init",
        session_id: "sess-123",
        model: "claude-opus-4",
        cwd: "/tmp/demo",
      })
    );
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe("init");
    expect(events[0].data.sessionId).toBe("sess-123");
    expect(events[0].data.model).toBe("claude-opus-4");
  });

  test("parses streaming text and thinking deltas", () => {
    const textEvents = parseClaudeStreamLine(
      JSON.stringify({
        type: "stream_event",
        event: {
          type: "content_block_delta",
          delta: { type: "text_delta", text: "Hello " },
        },
      })
    );
    expect(textEvents[0]).toEqual({
      type: "message.delta",
      data: { text: "Hello ", parentToolUseId: null },
    });

    const thinkEvents = parseClaudeStreamLine(
      JSON.stringify({
        type: "stream_event",
        event: {
          type: "content_block_delta",
          delta: { type: "thinking_delta", thinking: "Checking files..." },
        },
      })
    );
    expect(thinkEvents[0].type).toBe("thinking.delta");
    expect(thinkEvents[0].data.text).toBe("Checking files...");
  });

  test("parses assistant tool_use, tool_result, and approval control_request", () => {
    const assistantEvents = parseClaudeStreamLine(
      JSON.stringify({
        type: "assistant",
        message: {
          model: "claude-sonnet-4",
          content: [
            {
              type: "tool_use",
              id: "tu_1",
              name: "Bash",
              input: { command: "bun test" },
            },
            { type: "text", text: "Running tests now." },
          ],
        },
      })
    );
    expect(assistantEvents.map((e) => e.type)).toEqual(["tool.call", "message.done"]);

    const toolRes = parseClaudeStreamLine(
      JSON.stringify({
        type: "user",
        message: {
          content: [
            {
              type: "tool_result",
              tool_use_id: "tu_1",
              content: "4 pass, 0 fail",
              is_error: false,
            },
          ],
        },
      })
    );
    expect(toolRes[0].type).toBe("tool.result");
    expect(toolRes[0].data.output).toBe("4 pass, 0 fail");

    const approval = parseClaudeStreamLine(
      JSON.stringify({
        type: "control_request",
        request_id: "req_99",
        request: {
          subtype: "can_use_tool",
          tool_name: "Bash",
          input: { command: "rm -rf dist" },
        },
      })
    );
    expect(approval[0].type).toBe("approval.request");
    expect(approval[0].data.requestId).toBe("req_99");
    expect(approval[0].data.toolName).toBe("Bash");
  });

  test("parses prompt suggestions and result", () => {
    const sug = parseClaudeStreamLine(
      JSON.stringify({
        type: "prompt_suggestion",
        suggestion: "Run the SwiftUI build next",
      })
    );
    expect(sug[0].type).toBe("prompt.suggestions");
    expect(sug[0].data.suggestions).toEqual(["Run the SwiftUI build next"]);

    const res = parseClaudeStreamLine(
      JSON.stringify({
        type: "result",
        is_error: false,
        duration_ms: 1420,
        total_cost_usd: 0.02,
      })
    );
    expect(res[0].type).toBe("result");
    expect(res[0].data.isError).toBe(false);
  });
});

describe("AntigravityAdapter transcript.jsonl parser", () => {
  test("extracts USER_REQUEST cleanly", () => {
    const events = parseAntigravityTranscriptLine(
      JSON.stringify({
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        created_at: "2026-12-03T08:34:23Z",
        content: "<USER_REQUEST>\n帮我检查一下登录接口\n</USER_REQUEST>\n<ADDITIONAL_METADATA>...</ADDITIONAL_METADATA>",
      })
    );
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe("message.user");
    expect(events[0].payload.text).toBe("帮我检查一下登录接口");
    expect(events[0].titleCandidate).toBe("帮我检查一下登录接口");
  });

  test("extracts thinking, tool_calls, and response from PLANNER_RESPONSE", () => {
    const events = parseAntigravityTranscriptLine(
      JSON.stringify({
        step_index: 5,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-03T09:03:29Z",
        model: "gemini-4-neon-medium",
        thinking: "Checking auth middleware first.",
        tool_calls: [{ name: "read_file", args: { Path: "/app/auth.ts" } }],
        content: "已定位到 token 过期校验逻辑。",
        input_tokens: 1200,
        output_tokens: 80,
      })
    );
    expect(events.map((e) => e.type)).toEqual([
      "thinking.delta",
      "tool.call",
      "message.done",
    ]);
    expect(events[1].payload.name).toBe("read_file");
    expect(events[2].payload.text).toBe("已定位到 token 过期校验逻辑。");
  });
});

describe("CodexAdapter app-server JSON-RPC parser", () => {
  test("parses agentMessage delta, reasoning delta, and command approval request", () => {
    const delta = parseCodexFrame(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "item/agentMessage/delta",
        params: { threadId: "thr_1", delta: "Patched bug." },
      })
    );
    expect(delta.kind).toBe("notification");
    expect(delta.threadId).toBe("thr_1");
    expect(delta.eventType).toBe("message.delta");
    expect(delta.payload?.text).toBe("Patched bug.");

    const approval = parseCodexFrame(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 42,
        method: "item/commandExecution/requestApproval",
        params: { threadId: "thr_1", command: "bun test" },
      })
    );
    expect(approval.kind).toBe("server_request");
    expect(approval.requestId).toBe(42);
    expect(approval.eventType).toBe("approval.request");
    expect(approval.payload?.summary).toBe("bun test");
  });
});

describe("QR pairing encoder", () => {
  test("encodes agentote://pair URI into matrix, terminal blocks, and SVG", () => {
    const uri = buildPairingUri("http://100.64.1.2:8787", "abcdef1234567890");
    expect(uri.startsWith("agentote://pair?url=")).toBe(true);
    const matrix = encodeQrMatrix(uri);
    expect(matrix.length).toBeGreaterThanOrEqual(29);
    expect(matrix.length).toBe(matrix[0].length);
    const term = renderQrTerminal(uri);
    expect(term.includes("█")).toBe(true);
    const svg = renderQrSvg(uri);
    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg.includes("<rect ")).toBe(true);
  });

  test("skips Clash TUN / Fake-IP interfaces and picks real LAN or Tailscale IP", () => {
    const picked = pickBestIpFromInterfaces({
      utun4: [{ address: "198.18.0.1", netmask: "255.255.0.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "198.18.0.1/16" }],
      bridge0: [{ address: "192.168.64.1", netmask: "255.255.255.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "192.168.64.1/24" }],
      en0: [{ address: "192.168.1.42", netmask: "255.255.255.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "192.168.1.42/24" }],
    });
    expect(picked).toBe("192.168.1.42");

    const withTailscale = pickBestIpFromInterfaces({
      utun4: [{ address: "198.18.0.1", netmask: "255.255.0.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "198.18.0.1/16" }],
      en0: [{ address: "192.168.1.42", netmask: "255.255.255.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "192.168.1.42/24" }],
      utun6: [{ address: "100.88.12.34", netmask: "255.255.255.255", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "100.88.12.34/32" }],
    });
    expect(withTailscale).toBe("100.88.12.34");
  });
});

describe("AntigravityAdapter agy CLI stream-json parser", () => {
  test("parses init, agent_response delta, and result events", () => {
    const initEv = parseAgyCliStreamLine(
      JSON.stringify({ event: "init", conversation_id: "conv_123", init: { cwd: "/tmp" } })
    );
    expect(initEv?.conversationId).toBe("conv_123");
    expect(initEv?.events).toHaveLength(0);

    const deltaEv = parseAgyCliStreamLine(
      JSON.stringify({
        event: "step_update",
        step_update: {
          conversation_id: "conv_123",
          step_index: 1,
          state: "ACTIVE",
          step_type: "agent_response",
          text_delta: "Hello",
        },
      })
    );
    expect(deltaEv?.conversationId).toBe("conv_123");
    expect(deltaEv?.events).toEqual([{ type: "message.delta", payload: { text: "Hello" } }]);

    const resEv = parseAgyCliStreamLine(
      JSON.stringify({
        event: "result",
        result: {
          conversation_id: "conv_123",
          status: "SUCCESS",
          response: "Hello world\n",
        },
      })
    );
    expect(resEv?.done).toBe(true);
    expect(resEv?.isError).toBe(false);
    expect(resEv?.events).toEqual([{ type: "message.done", payload: { text: "Hello world" } }]);
  });
});

describe("AcpClient session/update parser", () => {
  test("parses agent_message_chunk, agent_thought_chunk, tool_call, and session_info_update", () => {
    const msg = parseAcpUpdate({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Hello ACP" },
    });
    expect(msg.events).toEqual([{ type: "message.delta", payload: { text: "Hello ACP" } }]);

    const thought = parseAcpUpdate({
      sessionUpdate: "agent_thought_chunk",
      content: { type: "text", text: "Thinking..." },
    });
    expect(thought.events).toEqual([{ type: "thinking.delta", payload: { text: "Thinking..." } }]);

    const tool = parseAcpUpdate({
      sessionUpdate: "tool_call",
      toolCallId: "tc_1",
      title: "Read File",
      status: "completed",
      rawInput: { path: "README.md" },
    });
    expect(tool.events[0]?.type).toBe("tool.call");
    expect(tool.events[0]?.payload.status).toBe("done");

    const info = parseAcpUpdate({
      sessionUpdate: "session_info_update",
      title: "New Title",
    });
    expect(info.title).toBe("New Title");
  });
});
