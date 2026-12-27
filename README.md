# PhotoAI

A desktop-first photo editor in the browser: crop locally, then describe a change in plain words and let an image model (Google Gemini or OpenAI gpt-image) redraw the photo. It is a web app you run yourself, locally or as your own
deployment, with your own API key.

Cropping and rotating run entirely in the browser on a
GPU-accelerated canvas, so they are instant and work on full camera files.
AI edits go through one small server route. You can ask for several versions,
compare them against the original, attach reference images, and grow the
canvas past the photo and have the model fill the new area.

## Status

Working, last changed December 2026. There are no automated tests.

## API keys

The keys are **server-side environment variables** (`GOOGLE_API_KEY` and/or
`OPENAI_API_KEY`), set by whoever runs or deploys the app. There is no field in
the app for a visitor to enter a key, and no key ever reaches the browser. AI
edits therefore run on the key of whoever hosts the app: run it locally or
deploy your own copy (see Setup and Deploy).

Because every AI edit spends the deployment's credit, the AI route has two
brakes, both set with server-side environment variables:

- **`ACCESS_CODE`** (optional). When set, `/api/ai-edit` only answers requests
  that carry the same value in an `x-access-code` header, and answers 401
  otherwise. The app then shows an **Access code** field under AI Settings and
  keeps what you type in the browser's localStorage. Use letters, digits and
  dashes. When it is not set, no code is asked for, which is what you want
  when running locally.
- **A per-address rate limit**: 20 AI requests per 10 minutes per IP address by
  default, answered with 429 after that. Each version of an edit is one
  request, so a run of 4 versions counts as 4. Change it with `RATE_LIMIT_MAX`
  and `RATE_LIMIT_WINDOW_SECONDS`; `RATE_LIMIT_MAX=0` turns it off.

The rate limit is kept in the server process's memory. On a serverless host
each instance counts on its own and forgets when it is recycled, so the limit
is a brake on casual overuse, not a guarantee. The real guard against a large
bill is a spend cap set at the provider (Google AI Studio / Google Cloud
billing, OpenAI usage limits), and a public deployment should have both that
and an `ACCESS_CODE`.

The route also refuses a request body over 4.5 MB, more than 3 reference
images, and returns one image per request.

## Features

- **Open** by dropping files anywhere in the window, or via the file picker.
  Every photo opens in its own tab, so several can be open at once.
- **Tabs** - each keeps its own history, zoom and open panel. Click to switch
  (Alt+1..9 too), middle-click or × to close. A tab with unsaved edits asks
  before it closes: save, discard, or cancel.
- **Transform** - rotate 90°, flip horizontal/vertical
- **Crop in or out** - rule-of-thirds crop with corner handles, ratio presets,
  and +10/25/50% buttons that grow the canvas past the photo. The added area is
  empty, and is what the AI fills.
- **AI Edit** (E, open by default) - describe a change; the photo is sent to an image model (Google
  Gemini or OpenAI gpt-image, whichever you pick) and returned as a new layer
- **AI settings** - the cogwheel on the AI bar opens model, aspect ratio and
  resolution in a popup, so the photo keeps the full width of the window
- **Reference images** - paste (Ctrl+V), drop on the AI bar, or pick with +
  up to three extra images to send beside the photo ("put this logo on the
  shirt"). They stay attached across runs until removed, and share the
  photo's upload budget at 1024 px each.
- **Rerun / Restore** - after a run, Rerun sends the same prompt again (the
  model is not deterministic) and Restore puts it back in the box to change
- **Versions** - ask for 1 to 4 results per run. One is applied straight away;
  several are held out of the history until you pick, with a thumbnail strip of
  the original plus each result (§ for the original, 1-4 for a version, ← / → or A / D to step, Enter to keep, Esc to discard).
  **Save all** writes every version into a folder you pick (`<name>-variant-1.png`
  and so on, never overwriting a file already there) and leaves the choice open
- **Fill empty space** - one-click outpaint of the area a crop-out added. The
  empty band is painted flat grey for the upload and described to the model by
  side and width, and the request asks for the padded canvas's own aspect ratio.
- **Compare** - hold Tab to see the original from anywhere (mid-history or while picking versions), let go to return; or hold the original or the previous step up against where you are
- **History** - ← / → or A / D step through every state. Ctrl+Z flips between the current
  and the previous state, Ctrl+Shift+Z walks further back, Ctrl+Y steps forward.
- **Save** - a real Save As dialog where the browser supports one, so the folder
  is chosen rather than guessed; otherwise Downloads, and the app says so.
  The Save menu offers **Current image** (what you see, also Ctrl+S) and
  **Side by side** (the original left, the latest version right, edge to
  edge, scaled to one photo's pixel count, in one PNG for showing the change)

## Architecture

- **Next.js (App Router) + React 19**. All editing runs client-side for speed;
  the only server code is `app/api/ai-edit/route.ts`, which keeps the API keys
  server-side and proxies the request to Google (`generateContent`) or OpenAI
  (`images/edits`) depending on the model. `app/api/models/route.ts` lists the
  image models every configured key can reach; `lib/providers.ts` holds what
  both sides need to know about the two providers.
- `Workspace` owns the tabs, the file picker, the drop zone and the shared AI
  settings; each tab is an `Editor` that stays mounted while hidden, so
  switching costs nothing and a tab's blobs are only freed when it closes.
- Live adjustments use CSS `filter` (GPU) for smooth interaction; committing an
  edit bakes it into a fresh PNG via canvas (`lib/image.ts`) and pushes it onto
  the history stack.

## Layout

| Path | What |
|---|---|
| `app/components/Workspace.tsx` | tabs, file picker, drop zone, shared AI settings |
| `app/components/Editor.tsx` | one tab: tools, history, AI bar, versions, compare |
| `app/components/CropOverlay.tsx` | the crop frame and its handles |
| `lib/image.ts` | canvas work: baking edits, downscaling, upload compression, saving |
| `lib/providers.ts` | what client and server share about the two providers |
| `app/api/ai-edit/route.ts` | server route that sends the edit to Google or OpenAI |
| `app/api/models/route.ts` | server route that lists the image models the keys can reach |
| `vercel.json` | function duration and memory for the AI route |

## Large photos

Camera files are tens of megapixels, so the parts that scale badly are handled
explicitly rather than left to chance:

- **Object URLs, not data URLs.** Images are held as `blob:` URLs. A 24 MP photo
  is ~30 MB as a PNG blob plus another ~40 MB again as base64, and the old
  data-URL history could exhaust the tab after a few edits. Blobs live outside
  the JS heap, and every URL that leaves the history is revoked.
- **The stage draws a small copy.** Panning, zooming and stepping between
  versions use a preview of at most 2048 px, drawn on one canvas the size of
  the stage (`PhotoCanvas`). Full resolution is decoded only when the zoom
  needs it, and photos are decoded in a worker so the page does not stall.
- **Decoded photos are kept, within a limit** (`lib/bitmaps.ts`): the 16 latest
  previews and about 70 megapixels of full resolution, or 8 and 20 on a computer
  that reports 4 GB of memory or less. The steps on either side, the original
  and all waiting AI versions are decoded ahead of time.
- **History is capped** at 40 states for the same reason.
- **Oversized photos are downscaled once, on open.** A 2D canvas tops out around
  16384 px per side and returns a *blank* frame past its area limit instead of
  throwing, so anything beyond the budget in `lib/image.ts` is resized on open
  and the app says so.
- **The AI upload is downscaled and compressed**, to 1536-3072 px on the long
  edge depending on the resolution you pick, as WebP under 3.5 MB. WebP keeps
  the transparency a crop-out leaves behind, which JPEG would fill in black.
  The 3.5 MB is measured, not guessed: a request body over 4.5 MB is rejected
  by the platform (`FUNCTION_PAYLOAD_TOO_LARGE`) before the route runs, and the
  multipart envelope needs headroom inside that.
- **The request is multipart, the response is raw bytes.** Base64 in JSON adds a
  third to every byte in both directions; the route takes the image as a file
  field and streams the result back as `image/png`.
- **Platform errors are read as text.** A payload the edge rejects never reaches
  the route and comes back as HTML, so the client only parses JSON when the
  response says it is JSON.

## Setup

```bash
npm install
cp .env.local.example .env.local   # add GOOGLE_API_KEY and/or OPENAI_API_KEY
npm run dev
```

Google keys come from https://aistudio.google.com/apikey, OpenAI keys from
https://platform.openai.com/api-keys. One is enough; with both set the picker
shows both providers' models. Google's list is every model whose id says
`image` or whose id or display name says Nano Banana, so Nano Banana 3
(`gemini-nano-banana-3`, no "image" in its id) is offered too. The default is `gemini-nano-banana-3`
(override with `GOOGLE_IMAGE_MODEL`); the model, aspect/size, quality and
version count you pick are remembered in the browser.

## Deploy

Built to deploy on Vercel. `GOOGLE_API_KEY` and/or `OPENAI_API_KEY` (and optionally
`GOOGLE_IMAGE_MODEL`) must be set as project environment variables, never in
the client bundle. For a public deployment also set `ACCESS_CODE` (see API
keys) and redeploy.

```bash
vercel link
vercel env add GOOGLE_API_KEY production
vercel --prod
```

`vercel.json` gives `/api/ai-edit` 300 s and 2 GB, which a 4K generation can use.

## Notes

- Crop/transform work fully offline. Only **AI Edit** needs an API key.
- OpenAI edits are sent at one of the three fixed sizes every gpt-image model
  accepts (square, 1536×1024, 1024×1536), with `input_fidelity=high` where the
  model takes it; the Google path sends the aspect ratio and resolution tier.
- Google resolution defaults to **Match photo**: 1K, 2K or 4K, whichever is
  nearest the photo's long edge (cut-offs 1448 and 2896 px), so a result comes
  back about as large as the photo went in.
- Everything stays in the browser except the AI request.
