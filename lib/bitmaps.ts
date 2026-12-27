// Decoded photos, shared by every tab.
//
// A 4096 x 4096 photo is 64 MB once decoded. Left to an <img>, the browser
// throws that away whenever it runs short and decodes the file again on the
// next look, which takes seconds on a slow laptop. So the decoded copies are
// held here instead: a small preview of each recent photo, which is what the
// stage draws and what makes stepping between versions instant, and full
// resolution only for photos somebody has zoomed in on.

import { decode } from "./decode";

export type Photo = { img: HTMLImageElement; preview: ImageBitmap };

// navigator.deviceMemory is missing outside Chrome/Edge; assume a normal machine.
const lowMemory = () => ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 4;
const maxPreviews = () => (lowMemory() ? 8 : 16); // about 16 MB each
const maxFullPixels = () => (lowMemory() ? 20_000_000 : 70_000_000); // 4 bytes per pixel

// Maps keep insertion order, so the first key is the least recently used.
const photos = new Map<string, Photo>();
const fulls = new Map<string, ImageBitmap>();
const loading = new Map<string, Promise<unknown>>();
// The file behind each URL. Reading it back with fetch() would make a second
// copy of tens of megabytes every time a photo is decoded.
const files = new Map<string, Blob>();
const released = new Set<string>(); // revoked URLs; blob URLs are never reused

function touch<T>(map: Map<string, T>, url: string): T | undefined {
  const hit = map.get(url);
  if (hit !== undefined) {
    map.delete(url);
    map.set(url, hit);
  }
  return hit;
}

/** An object URL for a photo, which the caller owns and frees with revoke(). */
export function photoUrl(file: Blob): string {
  const url = URL.createObjectURL(file);
  files.set(url, file);
  return url;
}

export const isReleased = (url: string) => released.has(url);
export const peekPhoto = (url: string) => touch(photos, url);
export const peekFull = (url: string) => touch(fulls, url);

function trim() {
  for (const [url, p] of photos) {
    if (photos.size <= maxPreviews()) break;
    p.preview.close();
    photos.delete(url);
  }
  let pixels = 0;
  for (const b of fulls.values()) pixels += b.width * b.height;
  for (const [url, b] of fulls) {
    if (pixels <= maxFullPixels() || fulls.size === 1) break;
    pixels -= b.width * b.height;
    b.close();
    fulls.delete(url);
  }
}

/** Drop the decoded copies of a URL that is being revoked. */
export function forget(url: string) {
  photos.get(url)?.preview.close();
  photos.delete(url);
  fulls.get(url)?.close();
  fulls.delete(url);
  files.delete(url);
  released.add(url);
}

// ---- one decode at a time ---------------------------------------------------
// Two at once would double the peak memory and slow each other down. The photo
// on screen goes ahead of anything fetched on a guess.
type Job = { urgent: boolean; run: () => Promise<void> };
const queue: Job[] = [];
let running = false;

async function pump() {
  if (running) return;
  running = true;
  while (queue.length) {
    const i = queue.findIndex((j) => j.urgent);
    await queue.splice(Math.max(0, i), 1)[0].run();
  }
  running = false;
}

const jobs = new Map<string, Job>();

function once<T>(kind: "preview" | "full", url: string, urgent: boolean, work: () => Promise<T>, drop: (value: T) => void): Promise<T> {
  const key = `${kind}:${url}`;
  const going = loading.get(key) as Promise<T> | undefined;
  if (going) {
    if (urgent) jobs.get(key)!.urgent = true;
    return going;
  }
  const promise = new Promise<T>((resolve, reject) => {
    const job: Job = {
      urgent,
      run: async () => {
        try {
          if (released.has(url)) throw new Error("The image was released.");
          const value = await work();
          if (released.has(url)) {
            drop(value);
            throw new Error("The image was released.");
          }
          resolve(value);
        } catch (e) {
          reject(e);
        } finally {
          loading.delete(key);
          jobs.delete(key);
        }
      },
    };
    jobs.set(key, job);
    queue.push(job);
  });
  loading.set(key, promise);
  void pump();
  return promise;
}

// ---- decoding ---------------------------------------------------------------
let worker: Worker | null | undefined; // null = tried, not available
let nextId = 1;
const waiting = new Map<number, (bitmap: ImageBitmap | null) => void>();

function inWorker(blob: Blob, want: "preview" | "full"): Promise<ImageBitmap | null> {
  if (worker === undefined) {
    try {
      worker = new Worker(new URL("./decode.worker.ts", import.meta.url));
      worker.onmessage = (e: MessageEvent<{ id: number; bitmap: ImageBitmap | null }>) => {
        waiting.get(e.data.id)?.(e.data.bitmap);
        waiting.delete(e.data.id);
      };
      worker.onerror = () => {
        worker = null;
        for (const done of waiting.values()) done(null);
        waiting.clear();
      };
    } catch {
      worker = null;
    }
  }
  const w = worker;
  if (!w) return Promise.resolve(null);
  return new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    w.postMessage({ id, blob, want });
  });
}

function element(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load image."));
    img.src = url;
  });
}

async function bitmap(url: string, want: "preview" | "full", img?: HTMLImageElement): Promise<ImageBitmap> {
  const viaWorker = await inWorker(files.get(url) ?? (await (await fetch(url)).blob()), want);
  if (viaWorker) return viaWorker;
  const { preview, full } = await decode(img ?? (await element(url)), want);
  return (preview ?? full)!;
}

/** The photo's preview, plus its <img> (which knows the real size and is what edits are baked from). */
export function loadPhoto(url: string, urgent = true): Promise<Photo> {
  const hit = peekPhoto(url);
  if (hit) return Promise.resolve(hit);
  return once(
    "preview",
    url,
    urgent,
    async () => {
      const img = await element(url); // reads the size; the pixels are not decoded here
      return { img, preview: await bitmap(url, "preview", img) };
    },
    (p) => p.preview.close()
  ).then((p) => {
    if (!photos.has(url)) photos.set(url, p);
    trim();
    return p;
  });
}

/** Full resolution, for when the preview is not sharp enough. */
export function loadFull(url: string): Promise<ImageBitmap> {
  const hit = peekFull(url);
  if (hit) return Promise.resolve(hit);
  return once("full", url, true, () => bitmap(url, "full"), (b) => b.close()).then((b) => {
    if (!fulls.has(url)) fulls.set(url, b);
    trim();
    return b;
  });
}
