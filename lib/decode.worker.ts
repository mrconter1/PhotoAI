import { decode } from "./decode";

const post = self.postMessage.bind(self) as (message: unknown, transfer?: Transferable[]) => void;

self.onmessage = async (e: MessageEvent<{ id: number; blob: Blob; want: "preview" | "full" }>) => {
  const { id, blob, want } = e.data;
  try {
    const { preview, full } = await decode(blob, want);
    post({ id, bitmap: preview ?? full }, [(preview ?? full)!]);
  } catch {
    post({ id, bitmap: null }); // the page tries again its own way (SVG, for one)
  }
};
