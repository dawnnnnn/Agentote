import { useState } from "react";

interface SplitResizerProps {
  onDragDelta?: (dx: number) => void;
  onDragStart?: () => void;
  onDragMove?: (totalDx: number) => void;
  onDragEnd?: (totalDx: number) => void;
}

export function SplitResizer({
  onDragDelta,
  onDragStart,
  onDragMove,
  onDragEnd,
}: SplitResizerProps) {
  const [dragging, setDragging] = useState(false);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const target = e.currentTarget;
    const pointerId = e.pointerId;
    try {
      target.setPointerCapture(pointerId);
    } catch {
      // ignore if pointer capture unsupported
    }

    const startX = e.clientX;
    let lastX = e.clientX;
    let lastTotalDx = 0;
    let rafId: number | null = null;

    setDragging(true);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    onDragStart?.();

    const flush = () => {
      rafId = null;
      if (onDragMove) {
        onDragMove(lastTotalDx);
      } else if (onDragDelta) {
        const dx = lastTotalDx - (lastX - startX);
        lastX = startX + lastTotalDx;
        if (dx !== 0) onDragDelta(dx);
      }
    };

    const onMove = (ev: PointerEvent) => {
      lastTotalDx = ev.clientX - startX;
      if (onDragMove) {
        // Coalesce high-frequency pointermove events to the next animation frame
        if (rafId === null) {
          rafId = requestAnimationFrame(flush);
        }
      } else {
        const dx = ev.clientX - lastX;
        lastX = ev.clientX;
        if (dx !== 0) onDragDelta?.(dx);
      }
    };

    const onUp = (ev: PointerEvent) => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      const finalDx = ev.clientX - startX;
      setDragging(false);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      try {
        if (target.hasPointerCapture(pointerId)) {
          target.releasePointerCapture(pointerId);
        }
      } catch {
        // ignore
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      onDragEnd?.(finalDx);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  return (
    <div
      className={`split-resizer ${dragging ? "dragging" : ""}`}
      onPointerDown={handlePointerDown}
      title="拖拽调整分屏宽度"
    />
  );
}
