#!/usr/bin/env python3
"""
Lightweight PTY bridge for Agentote interactive terminal.
Reads JSON commands from stdin:
  {"type": "input", "data": "..."}
  {"type": "resize", "cols": 80, "rows": 24}
Writes JSON events to stdout:
  {"type": "output", "data": "..."}
  {"type": "exit", "code": 0}
"""

import fcntl
import json
import os
import pty
import select
import signal
import struct
import sys
import termios
import threading


def set_winsize(fd: int, cols: int, rows: int) -> None:
    try:
        winsize = struct.pack("HHHH", max(1, rows), max(1, cols), 0, 0)
        fcntl.ioctl(fd, termios.TIOCSWINSZ, winsize)
    except Exception:
        pass


def emit(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def main() -> None:
    cwd = sys.argv[1] if len(sys.argv) > 1 else os.getcwd()
    cols = int(sys.argv[2]) if len(sys.argv) > 2 else 80
    rows = int(sys.argv[3]) if len(sys.argv) > 3 else 24
    shell = os.environ.get("SHELL") or "/bin/zsh"
    if not os.path.exists(shell):
        shell = "/bin/sh"

    pid, master_fd = pty.fork()
    if pid == 0:
        try:
            os.chdir(cwd)
        except Exception:
            pass
        os.environ["TERM"] = "xterm-256color"
        os.execvp(shell, [shell, "-l"])
        os._exit(1)

    set_winsize(master_fd, cols, rows)

    def stdin_loop() -> None:
        try:
            for line in sys.stdin:
                line = line.strip()
                if not line:
                    continue
                try:
                    msg = json.loads(line)
                except Exception:
                    continue
                mtype = msg.get("type")
                if mtype == "input":
                    data = str(msg.get("data") or "")
                    if data:
                        os.write(master_fd, data.encode("utf-8", errors="replace"))
                elif mtype == "resize":
                    set_winsize(
                        master_fd,
                        int(msg.get("cols") or 80),
                        int(msg.get("rows") or 24),
                    )
        except Exception:
            pass
        finally:
            try:
                os.kill(pid, signal.SIGTERM)
            except Exception:
                pass

    t = threading.Thread(target=stdin_loop, daemon=True)
    t.start()

    try:
        while True:
            r, _, _ = select.select([master_fd], [], [], 0.25)
            if master_fd in r:
                try:
                    chunk = os.read(master_fd, 4096)
                except OSError:
                    break
                if not chunk:
                    break
                emit({"type": "output", "data": chunk.decode("utf-8", errors="replace")})
            finished_pid, status = os.waitpid(pid, os.WNOHANG)
            if finished_pid == pid:
                code = os.waitstatus_to_exitcode(status) if hasattr(os, "waitstatus_to_exitcode") else 0
                emit({"type": "exit", "code": code})
                break
    finally:
        try:
            os.close(master_fd)
        except Exception:
            pass


if __name__ == "__main__":
    main()
