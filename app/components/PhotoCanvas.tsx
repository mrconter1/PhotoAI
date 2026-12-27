"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { isReleased, loadFull, loadPhoto, peekFull, peekPhoto } from "@/lib/bitmaps";

type Box = { left: number; top: number; width: number; height: number };

/**
 * The photo on the stage. One canvas the size of the stage, so moving and
 * zooming cost the same however large the photo is: only the pixels on screen
 * are drawn, from the preview until the zoom needs more than it holds.
 */
export default function PhotoCanvas({
  url,
  box,
  stage,
  active,
  filter,
  pixelated,
}: {
  url: string;
  box: Box;
  stage: { w: number; h: number };
  active: boolean;
  filter: string;
  pixelated: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  // The photo at exactly the size it is shown. While panning the size stays
  // the same, so each frame is a plain copy instead of a new resize.
  const scaled = useRef<{ size: string; source: ImageBitmap | null; canvas: HTMLCanvasElement | null }>({
    size: "",
    source: null,
    canvas: null,
  });
  const [, redraw] = useState(0);
  const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;

  // Runs after every render: each one is a new position, size or picture.
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas || !active || !stage.w || !stage.h) return;
    const w = Math.round(stage.w * dpr);
    const h = Math.round(stage.h * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;

    const preview = peekPhoto(url)?.preview;
    if (!preview) return; // dropped to save memory; the effect below brings it back
    const sharp = box.width * dpr > preview.width * 1.05 ? peekFull(url) : undefined;
    const source = sharp ?? preview;
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, stage.w, stage.h);

    // Only the visible part, clipped here rather than left to the browser.
    const x0 = Math.max(0, box.left);
    const y0 = Math.max(0, box.top);
    const x1 = Math.min(stage.w, box.left + box.width);
    const y1 = Math.min(stage.h, box.top + box.height);
    const pw = Math.max(1, Math.round(box.width * dpr));
    const ph = Math.max(1, Math.round(box.height * dpr));
    // Only when it is shrunk to about the stage's size; larger would cost memory.
    const reusable = pw < source.width && pw * ph <= 2 * w * h;
    const size = reusable ? `${pw} ${ph}` : "";
    const s = scaled.current;
    let settle: number | undefined;
    if (s.size !== size) {
      // A new size: the zoom may still be moving, so draw this frame the quick
      // way and make the good copy once it has stopped.
      s.size = size;
      s.source = null;
      s.canvas = null;
      if (reusable) settle = window.setTimeout(() => redraw((n) => n + 1), 80);
    } else if (reusable && s.source !== source) {
      s.source = source;
      s.canvas ??= document.createElement("canvas");
      s.canvas.width = pw; // also clears it
      s.canvas.height = ph;
      const sctx = s.canvas.getContext("2d")!;
      sctx.imageSmoothingQuality = "medium";
      sctx.drawImage(source, 0, 0, pw, ph);
    }
    if (s.canvas) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(s.canvas, Math.round(box.left * dpr), Math.round(box.top * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    } else if (x1 > x0 && y1 > y0) {
      const kx = source.width / box.width;
      const ky = source.height / box.height;
      ctx.imageSmoothingEnabled = !pixelated;
      ctx.imageSmoothingQuality = !reusable && kx > 2 * dpr ? "medium" : "low";
      ctx.drawImage(
        source,
        (x0 - box.left) * kx, (y0 - box.top) * ky, (x1 - x0) * kx, (y1 - y0) * ky,
        x0, y0, x1 - x0, y1 - y0
      );
    }
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.strokeRect(box.left - 0.5, box.top - 0.5, box.width + 1, box.height + 1);
    return () => window.clearTimeout(settle);
  });

  const missing = active && !peekPhoto(url) && !isReleased(url);
  useEffect(() => {
    if (!missing) return;
    let live = true;
    loadPhoto(url).then(() => live && redraw((n) => n + 1), () => {});
    return () => {
      live = false;
    };
  }, [missing, url]);

  // Full resolution is fetched once the zoom has settled, not on the way there.
  const preview = peekPhoto(url)?.preview;
  const soft = active && !!preview && box.width * dpr > preview.width * 1.05 && !peekFull(url);
  useEffect(() => {
    if (!soft) return;
    let live = true;
    const timer = window.setTimeout(() => {
      loadFull(url).then(() => live && redraw((n) => n + 1), () => {});
    }, 120);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [soft, url]);

  return (
    <canvas
      ref={ref}
      role="img"
      aria-label="The photo being edited"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", filter }}
    />
  );
}

/** A small square of a photo, drawn from its preview rather than the full file. */
export function Thumb({ url, name, style }: { url: string; name: string; style: React.CSSProperties }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    loadPhoto(url, false).then(
      ({ preview: p }) => {
        const c = ref.current;
        if (!live || !c) return;
        const side = Math.min(p.width, p.height);
        const ctx = c.getContext("2d")!;
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.imageSmoothingQuality = "medium";
        ctx.drawImage(p, (p.width - side) / 2, (p.height - side) / 2, side, side, 0, 0, c.width, c.height);
      },
      () => {}
    );
    return () => {
      live = false;
    };
  }, [url]);
  return <canvas ref={ref} width={124} height={124} role="img" aria-label={name} style={style} />;
}
