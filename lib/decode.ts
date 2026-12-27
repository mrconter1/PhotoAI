// The heavy part of showing a photo: PNG/JPEG bytes in, ready-to-draw bitmaps
// out. Runs in decode.worker.ts so the page never stalls on it, and directly on
// the page where a worker is not available.

// Longest edge of the copy the stage normally draws. It covers a photo fitted
// to a 1920 px wide window, at a quarter of the memory of a 4096 x 4096 one.
export const PREVIEW_EDGE = 2048;
// A photo only slightly larger than that is not worth holding twice.
const WORTH_SHRINKING = 1.25;

export type Decoded = { preview: ImageBitmap | null; full: ImageBitmap | null };

/** Decode to the small copy, or to full resolution. Only what was asked for is kept. */
export async function decode(source: Blob | HTMLImageElement, want: "preview" | "full"): Promise<Decoded> {
  const full = await createImageBitmap(source);
  if (want === "full") return { preview: null, full };
  const scale = PREVIEW_EDGE / Math.max(full.width, full.height);
  if (scale * WORTH_SHRINKING >= 1) return { preview: full, full: null };
  const preview = await createImageBitmap(full, {
    resizeWidth: Math.max(1, Math.round(full.width * scale)),
    resizeHeight: Math.max(1, Math.round(full.height * scale)),
    resizeQuality: "medium",
  });
  full.close();
  return { preview, full: null };
}
