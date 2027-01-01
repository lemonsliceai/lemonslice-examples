# WebSocket bridges

Short sketches of how to drive a LemonSlice avatar from a hosted voice agent over WebSockets: [Vapi](./vapi.py), [Retell](./retell.py), [Bland](./bland.py) and [ElevenLabs Agents](./elevenlabs.py). Same code as [lemonslice.com/integrations](https://lemonslice.com/integrations).

Each file shows the three pieces of a bridge:

1. Start a LemonSlice session with `transport_type: "websocket-livekit"`. The avatar joins a LiveKit room you provide and returns a `websocket_address`.
2. Open the provider's audio WebSocket for your agent.
3. Forward the agent's audio to the avatar as `{"command": "audio", ...}` messages.

They are not standalone programs: `LIVEKIT_URL`, `AVATAR_TOKEN` and `AGENT_IMAGE_URL` come from your own code, and the user's microphone still has to reach the agent. For the full, runnable bridge (room and token setup, mic audio in, resampling, turn events and a call UI), use [10-websocket-app](../../10-websocket-app/). Its providers live in [`backend/src/lemonslice_bridge/providers/`](../../10-websocket-app/backend/src/lemonslice_bridge/providers/) and the LiveKit room setup in [`rooms.py`](../../10-websocket-app/backend/src/lemonslice_bridge/rooms.py).

## Install

```bash
pip install httpx
```

## Environment variables

Every file needs `LEMONSLICE_API_KEY`. On top of that:

| File | Also needs |
| --- | --- |
| `vapi.py` | `VAPI_API_KEY`, `VAPI_ASSISTANT_ID` |
| `retell.py` | `RETELL_API_KEY`, `RETELL_AGENT_ID` |
| `bland.py` | `BLAND_API_KEY`, `BLAND_AGENT_ID` |
| `elevenlabs.py` | `ELEVENLABS_AGENT_ID` (a public agent; set its output format to PCM 24000 Hz) |
