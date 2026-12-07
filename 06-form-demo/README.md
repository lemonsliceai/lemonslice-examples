# LemonSlice Form Demo

Rudimentary demo of a voice + chat SDR experience:

- `frontend`: Next.js app (React UI + `/api/token` LiveKit token route)
- `agent`: Python LiveKit Agent that runs the SDR logic and drives sidebar state

## What this demo does

This app simulates an AI SDR ("Alex") on the right side of a fake Acme Education landing page.

In a typical flow:

1. User joins a LiveKit room from the browser.
2. Agent greets and asks for work email.
3. Agent reveals calendar after email is saved.
4. User picks a slot in the sidebar.
5. Agent confirms booking and shows a confirmation modal.

The sidebar state and timing metrics move over LiveKit data topics.

## Repo layout

- `frontend/app/page.tsx` → `src/App.tsx`: root layout (`Landing` + `AgentSidebar` + `PipelineHud`)
- `frontend/app/api/token/route.ts`: mints LiveKit access tokens (server-only secrets)
- `frontend/src/useLiveKitRoom.ts`: LiveKit room lifecycle, transcript handling, data events
- `frontend/src/components/AgentSidebar.tsx`: avatar video, transcript, schedule UI, confirm flow
- `agent/agent.py`: voice agent instructions, tools, room event handling, avatar session startup
- `agent/demo_room.py`: typed demo state + data publish helpers

## Prerequisites

- Node.js 18+ and [pnpm](https://pnpm.io/)
- [uv](https://docs.astral.sh/uv/) (for `agent` Python env; installs a compatible Python if needed)
- A [LiveKit Cloud](https://cloud.livekit.io/) project (the agent's STT, LLM and TTS run on LiveKit Inference, which needs LiveKit Cloud)
- A LemonSlice API key (for avatar session)

## Environment

Copy and edit env values at the **repo root** (frontend and agent both read this file):

```bash
cp .env.example .env
```

Required values:

- `LIVEKIT_URL` (example: `wss://<project>.livekit.cloud`)
- `LIVEKIT_API_KEY`
- `LIVEKIT_API_SECRET`
- `LEMONSLICE_API_KEY`

Optional values:

- `LIVEKIT_AGENT_NAME` (must match worker + token dispatch; default `form-demo`)
- `AVATAR_IMAGE_URL` (override the default portrait, `https://6ammc3n5zzf5ljnz.public.blob.vercel-storage.com/public/demo/sales.png`)
- `NEXT_PUBLIC_TOKEN_URL` (only if the browser UI is on a different origin than the API; otherwise `/api/token` on the same host is used)

## Install

Install [uv](https://docs.astral.sh/uv/getting-started/installation/) first, then:

```bash
pnpm install
cd agent && uv sync && cd ..
```

(`pnpm install` also installs the `frontend` deps via `postinstall`.)

## Run locally

**Default (simplest): one command**

Starts the Next.js app (UI + token API) and the agent worker together:

```bash
pnpm run dev:all
```

Open [http://localhost:3000](http://localhost:3000).

**Alternative: two terminals**

| Terminal | Command | What it runs |
| --- | --- | --- |
| **A** | `pnpm run dev` | Web + `/api/token` (Next.js in `frontend/`) |
| **B** | `pnpm run dev:agent` | Agent worker (`uv run python agent.py dev` in `agent/`) |

## Deploy

Deploy **frontend** and **agent** separately (same idea as [lemonslice-examples `03-livekit-app-python`](https://github.com/lemonsliceai/lemonslice-examples/tree/main/03-livekit-app-python)).

- **Frontend:** set `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, and `LIVEKIT_AGENT_NAME` on the host (must match the worker; default name is `form-demo`). Keep the API secret server-side only.
- **Agent (LiveKit Cloud):** install the [LiveKit CLI](https://docs.livekit.io/reference/developer-tools/livekit-cli.md), `cd agent`, then run `lk agent create` once (writes local `Dockerfile` / `livekit.toml`, gitignored) with secrets mirroring `.env` (`LIVEKIT_*`, `LEMONSLICE_API_KEY`, same `LIVEKIT_AGENT_NAME`, and `AVATAR_IMAGE_URL` if you override it). Ship updates with `lk agent deploy` (or `lk agent deploy ./agent` from repo root).

## How the pieces connect

- Browser requests token from `GET /api/token` on the Next.js server (same origin in dev).
- Server generates a fresh random room name and identity for every request (callers can't pick them) and returns `{ token, url, roomName, identity }`.
- Browser joins LiveKit room and enables microphone.
- Agent joins same room, starts LemonSlice avatar session, and greets.
- Sidebar UI events (`slot_selected`, `confirm_clicked`) are sent over LiveKit data (`demo` topic).
- Agent tool/state updates are published back on `demo` and rendered in UI.
- If the avatar fails to start or the voice pipeline hits an unrecoverable error, the agent publishes `{"type": "startup_failure" | "pipeline_error", "message": "..."}` on the `lemonslice/message` topic; the UI shows the message and returns to the start screen.
- When the call ends (the agent's `end_call` tool, the Confirm button, or the user leaving), the agent deletes the room, which disconnects the browser and the avatar.

## Agent stack

| Component | Model |
| --- | --- |
| STT | Deepgram Nova-3 (`deepgram/nova-3`, via LiveKit Inference) |
| LLM | Google Gemma 4 31B IT (`google/gemma-4-31b-it`, via LiveKit Inference) |
| TTS | Cartesia Sonic-3 (`cartesia/sonic-3`, via LiveKit Inference) |
| Avatar | LemonSlice (`livekit-agents[lemonslice]>=1.9.1`) |

## Notes

- This is intentionally minimal and demo-oriented (not production hardened).
- Calendar availability is static demo data in `frontend/src/data/availability.ts`.
- Pipeline HUD is a rough visual for STT/LLM/TTS/video timings.
