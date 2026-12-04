#!/usr/bin/env python3
"""
NDJSON stdio worker bridging `google-antigravity` Python SDK to Agentote Hub.
Reads JSON commands from stdin and emits normalized Hub events on stdout.
"""

import asyncio
import json
import sys
import uuid
from typing import Any

from google.antigravity import Agent, CapabilitiesConfig, LocalAgentConfig
from google.antigravity.types import SessionContinuationMode


def emit(event_type: str, **payload: Any) -> None:
    frame = {"type": event_type, **payload}
    sys.stdout.write(json.dumps(frame, ensure_ascii=False) + "\n")
    sys.stdout.flush()


async def run_chat_turn(agent: Agent, text: str) -> None:
    response = await agent.chat(text)
    full_tokens: list[str] = []

    async def pump_tokens() -> None:
        async for token in response:
            s = str(token)
            full_tokens.append(s)
            emit("message.delta", text=s)

    async def pump_thoughts() -> None:
        try:
            async for thought in response.thoughts:
                emit("thinking.delta", text=str(thought))
        except Exception:
            pass

    async def pump_tools() -> None:
        try:
            async for call in response.tool_calls:
                args = getattr(call, "args", {})
                if not isinstance(args, dict):
                    args = {"raw": str(args)}
                emit(
                    "tool.call",
                    toolUseId=f"agy_sdk_{uuid.uuid4().hex[:10]}",
                    name=str(getattr(call, "name", "tool")),
                    input=args,
                    status="done",
                )
        except Exception:
            pass

    await asyncio.gather(pump_tokens(), pump_thoughts(), pump_tools())
    emit("message.done", text="".join(full_tokens))
    emit("result", isError=False)


async def main() -> None:
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[str | None] = asyncio.Queue()

    def stdin_reader() -> None:
        try:
            for line in sys.stdin:
                loop.call_soon_threadsafe(queue.put_nowait, line)
        finally:
            loop.call_soon_threadsafe(queue.put_nowait, None)

    import threading
    threading.Thread(target=stdin_reader, daemon=True).start()

    # First message must be init
    first_raw = await queue.get()
    if first_raw is None:
        return
    init_msg = json.loads(first_raw)
    cwd = init_msg.get("cwd") or "."
    model = init_msg.get("model") or None
    conv_id = init_msg.get("conversationId") or None
    app_data_dir = init_msg.get("appDataDir") or None

    config = LocalAgentConfig(
        workspaces=[cwd],
        capabilities=CapabilitiesConfig(),
        model=model,
        conversation_id=conv_id,
        session_continuation_mode=(
            SessionContinuationMode.CREATE_OR_RESUME if conv_id else None
        ),
        app_data_dir=app_data_dir,
    )

    active_task: asyncio.Task[None] | None = None

    try:
        async with Agent(config) as agent:
            emit("ready")
            while True:
                raw = await queue.get()
                if raw is None:
                    break
                line = raw.strip()
                if not line:
                    continue
                try:
                    cmd = json.loads(line)
                except Exception:
                    continue

                cmd_type = cmd.get("type")
                if cmd_type == "chat":
                    text = str(cmd.get("text") or "").strip()
                    if not text:
                        continue
                    if active_task and not active_task.done():
                        active_task.cancel()

                    async def _run(prompt_text: str = text) -> None:
                        try:
                            await run_chat_turn(agent, prompt_text)
                        except asyncio.CancelledError:
                            emit("result", isError=False, cancelled=True)
                        except Exception as exc:
                            emit("error", message=str(exc))
                            emit("result", isError=True)

                    active_task = asyncio.create_task(_run())
                elif cmd_type == "cancel":
                    if active_task and not active_task.done():
                        active_task.cancel()
    except Exception as exc:
        emit("error", message=str(exc))
        emit("result", isError=True)


if __name__ == "__main__":
    asyncio.run(main())
