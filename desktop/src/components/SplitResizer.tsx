import { useState } from "react";

interface SplitResizerProps {
  onDragDelta: (dx: number) => void;
}

export function SplitResizer({ onDragDelta }: SplitResizerProps) {
  const [dragging, setDragging] = useState(false);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    let lastX = e.clientX;
    setDragging(true);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - lastX;
      lastX = ev.clientX;
      if (dx !== 0) onDragDelta(dx);
    };

    const onUp = () => {
      setDragging(false);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <div
      className={`split-resizer ${dragging ? "dragging" : ""}`}
      onPointerDown={handlePointerDown}
      title="拖拽调整分屏宽度"
    />
  );
}
