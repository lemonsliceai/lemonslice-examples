# livekit-zoom

Send a [LemonSlice](https://www.lemonslice.com/) avatar into a third-party video meeting — Zoom, Google Meet, Microsoft Teams, or Webex — using [LiveKit Agents](https://docs.livekit.io/agents/).

The agent joins the meeting as a bot participant with your avatar on camera, listens to meeting audio, and responds with low-latency voice + animation.

## Demo

https://github.com/user-attachments/assets/c5c36794-0ddf-4fe3-b812-9c6663ab2a49

## Prerequisites

- Python 3.10 to 3.12
- [uv](https://github.com/astral-sh/uv) package manager
- [LiveKit CLI](https://docs.livekit.io/home/cli/) (`lk`) for dispatching jobs
- A [LiveKit Cloud](https://cloud.livekit.io/) project (URL, API key, and API secret). STT, LLM and TTS run on LiveKit Inference, which needs LiveKit Cloud.
- A LemonSlice API key

## Install

Requires `livekit-agents[lemonslice]>=1.9.1`.

```bash
cd 07-livekit-zoom
uv sync
```

## Setup

1. Copy env vars:

   ```bash
   cp .env.example .env
   ```

2. Fill in `.env`:

   ```env
   LEMONSLICE_API_KEY=your_lemonslice_api_key
   LEMONSLICE_IMAGE_URL=https://example.com/your-avatar.png
   LIVEKIT_API_KEY=your_livekit_api_key
   LIVEKIT_API_SECRET=your_livekit_api_secret
   LIVEKIT_URL=wss://your-project.livekit.cloud
   ```

   `LEMONSLICE_IMAGE_URL` must be a publicly accessible image URL for the avatar portrait.

## Run the agent worker

Start the worker locally (registers as agent name `zoom-bot`):

```bash
uv run python agent.py dev
```

## Dispatch into a meeting

With the worker running, create a dispatch job with the meeting link and bot display name in metadata:

```bash
lk dispatch create \
  --new-room \
  --agent-name zoom-bot \
  --metadata '{"meeting_url":"<MEETING LINK>", "bot_name": "My Avatar", "listen_to_meeting_chat": true}'
```

Replace `<MEETING LINK>` with the full join URL for your platform.

**Zoom:** include the password in the URL query string (do not pass it separately). Example:

```text
https://us05web.zoom.us/j/12345678901?pwd=abc123xyz
```

**Google Meet / Microsoft Teams / Webex:** use the standard invite link from the calendar event.

`bot_name` is optional; it sets the display name of the bot in the meeting.

`listen_to_meeting_chat` is optional (defaults to `true`); when enabled, chat messages in the meeting are relayed into the agent session. It accepts a JSON boolean or the strings `"true"` / `"false"`.

If an environment variable is missing or the metadata is invalid, the job logs the error and exits without joining. If the avatar fails to start or join, or doesn't appear in the LiveKit room within 60 seconds, the job logs it and shuts down.

The intro line plays as soon as the avatar is in the LiveKit room. If the meeting has a waiting room, the bot may still be waiting to be admitted, so the meeting won't hear it.

## Agent stack

This example uses a agent stack optimized for fast response times:

| Component | Provider |
|-----------|----------|
| STT | Deepgram Nova-3 (`deepgram/nova-3`, via LiveKit Inference) |
| LLM | Google Gemma 4 31B IT (`google/gemma-4-31b-it`, via LiveKit Inference) |
| TTS | Cartesia Sonic-3 (`cartesia/sonic-3`, via LiveKit Inference) |
| Avatar | LemonSlice |

## Additional resources

- [Official LemonSlice guide](https://lemonslice.com/docs/reference/zoom-meetings)
- [LiveKit Agents documentation](https://docs.livekit.io/agents/)
- [LemonSlice LiveKit integration](https://lemonslice.com/docs/livekit)
- [LiveKit agent dispatch](https://docs.livekit.io/agents/build/dispatch/)
