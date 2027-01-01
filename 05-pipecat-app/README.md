# pipecat-app

End-to-end example showing how to use the LemonSlice API with Pipecat, plus a Next.js frontend that joins the Daily room.

This keeps the same UI pattern used in `03-livekit-app-python` and `04-livekit-app-nodejs` (pre-join, ringing, in-call controls), but swaps LiveKit for Daily + Pipecat transport.

## Demo

https://github.com/user-attachments/assets/0c889262-1021-4918-878d-722930ffda5f

## Project layout

| Path | What |
| --- | --- |
| **Next.js app** (repo root) and `/api/session` | Frontend plus backend proxy endpoint |
| `agent/` | Python FastAPI service that runs Pipecat |

## Setup

1. Copy env file:

```bash
cp .env.example .env.local
```

2. Fill in:

- `LEMONSLICE_API_KEY`
- `DAILY_API_KEY`
- `DEEPGRAM_API_KEY`
- `OPENAI_API_KEY`
- `CARTESIA_API_KEY`

3. Install dependencies:

```bash
npm install
cd agent
uv python install 3.12
uv sync --python 3.12
cd ..
```

## Run locally

Run both frontend and Pipecat backend:

```bash
npm run dev:all
```

Open [http://localhost:3000](http://localhost:3000).

## Pipecat version

`agent/pyproject.toml` requires `pipecat-ai>=1.18.0` from PyPI. The TTS output, the pipeline output and the avatar session (`audio_sample_rate`) all run at 24 kHz, the `LemonSliceNewSessionRequest` default in that release.

## Models

The agent uses the same providers as the [Pipecat quickstart](https://docs.pipecat.ai/getting-started/quickstart): Deepgram for speech-to-text, OpenAI for the LLM and Cartesia for the voice. The LLM is `gpt-5.6-luna` with reasoning turned off, so it starts replying quickly. Change `OPENAI_MODEL` or `CARTESIA_VOICE_ID` in `agent/src/server.py` to try others; Pipecat supports many other providers. Some models don't accept `reasoning_effort: "none"`, so change or remove that setting next to the model if requests fail.

## How it works

1. Frontend calls `POST /api/session`.
2. Next.js route creates a Daily room and meeting token using Daily REST API.
3. Next.js sends `daily_room_url` + `daily_token` to `agent` (`POST /session`).
4. Agent starts a Pipecat pipeline with `LemonSliceTransport`, passing those Daily values in `LemonSliceNewSessionRequest`. It waits until the LemonSlice session exists and the bot has joined the room, and returns an error if setup fails.
5. Next.js returns `{ session_id, room_url, token }`; frontend joins that room with Daily.
6. Frontend text composer calls `POST /api/message` with `session_id`, which queues a user text turn in that session's pipeline.
7. On hangup, frontend calls `DELETE /api/session` with `session_id`, which cancels that session's pipeline. A session also ends when the user or the avatar leaves the room.

Each call gets its own session, so several visitors or tabs can talk to the agent at once.

### Agent API

| Endpoint | Body | What it does |
| --- | --- | --- |
| `POST /session` | `{ daily_room_url, daily_token }` | Starts a session and returns `{ session_id, room_url }` |
| `POST /message` | `{ session_id, message }` | Sends a typed user turn to that session |
| `DELETE /session/{session_id}` | | Ends that session |

The Next.js routes reach the agent at `PIPECAT_BACKEND_URL` (default `http://127.0.0.1:7860`).
