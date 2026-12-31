# websocket-app: voice agent platforms + a LemonSlice avatar

Build with the **LemonSlice WebSocket integration**: drive a LemonSlice avatar from your own audio stack by streaming PCM16 over a WebSocket, while the avatar's video comes back over LiveKit. This example wires a hosted voice agent to that WebSocket through a small FastAPI bridge: an [ElevenLabs agent](https://elevenlabs.io/docs/agents-platform/overview) by default, or a [Vapi](https://vapi.ai), [Retell](https://www.retellai.com) or [Bland](https://www.bland.ai) agent (see [Voice platforms](#voice-platforms)). The bridge is the reusable part — swap in any speech source that produces audio.

The WebSocket carries **only audio and control events**. Avatar video is published into a LiveKit room that you own; your app joins that room as a viewer.

https://github.com/user-attachments/assets/d8dd30b1-f70c-4a66-bca4-cdd95e0beece

## How the integration works

<img src="docs/websocket-architecture.svg" alt="WebSocket integration diagram" width="100%" />

1. **Create a session.** `POST https://lemonslice.com/api/liveai/sessions` with `transport_type: "websocket-livekit"`, a LiveKit URL + a publish token (so LemonSlice can join your room), an avatar image, and the `audio_sample_rate` of the audio you will send. It returns `session_id`, `websocket_address` and `control_url` (plus `edited_image_url` when the avatar image was edited).
2. **Open the tunnel.** Connect a plain WebSocket to `websocket_address`. Only one client may be connected per session.
3. **Stream a turn.** Send `audio` frames, then an `audio_end` to commit the turn. LemonSlice renders the avatar as the audio streams in and publishes it into your LiveKit room.
4. **Watch.** Join the same room with a subscribe-only viewer token to display the avatar.
5. **End the session.** Send `terminate`, then close the socket. A session that is never terminated keeps billing until its idle timeout (60 s by default).

## WebSocket protocol

All frames are JSON text. 

Client → LemonSlice:

```jsonc
{ "command": "audio", "audio": "<base64 PCM16 mono>", "sampleRate": 16000, "encoding": "PCM16" }  // 80–100 ms per frame
{ "command": "audio_end" }  // commit the turn; without it trailing audio can be dropped
{ "command": "interrupt" }  // cut off the current response
{ "command": "heartbeat" }  // optional keepalive, answered with heartbeat_ack
{ "command": "terminate" }  // end the session, then close the socket
```

LemonSlice → client:

```jsonc
{ "command": "playback_finished", "playback_position": 4.2, "interrupted": false }
{ "command": "heartbeat_ack" }
```

### Turn flow

- **Always send `audio_end` at the end of a turn.** A turn is `audio → audio → … → audio_end`. Audio renders as it streams; `audio_end` tells LemonSlice the response is complete, and without it trailing audio from the end of the response can be dropped.
- **Only send `interrupt` while a response is playing.** After LemonSlice reports `playback_finished`, the response is done and an `interrupt` does nothing. Never send audio from the interrupted response after the `interrupt`: it would start a new turn.
- **Always terminate.** If the tunnel never opened or is already gone, `POST` `{ "event": "terminate" }` to the session's `control_url` instead ([control API](https://lemonslice.com/docs/api-reference/control-session)). This bridge terminates when the browser hangs up, when the agent's call ends, and when a created session is never claimed.

## Layout

| Path | What |
| --- | --- |
| **Next.js app** (repo root), `src/` | Call UI, LiveKit viewer, mic capture, bridge WebSocket client |
| `public/worklets/mic-processor.js` | Resamples the mic to 16 kHz mono PCM16 |
| `backend/` | FastAPI bridge (`uv` project, package `lemonslice_bridge`) |
| `backend/src/lemonslice_bridge/lemonslice.py` | Session creation + the tunnel WebSocket client |
| `backend/src/lemonslice_bridge/bridge.py` | Turn commits, interrupt gating, stale-audio dropping |
| `backend/src/lemonslice_bridge/agent.py` | The adapter interface every voice platform implements, and `AGENT_PROVIDER` |
| `backend/src/lemonslice_bridge/providers/` | One adapter per voice platform (see [Voice platforms](#voice-platforms)) |
| `backend/src/lemonslice_bridge/audio.py` | PCM16 / mu-law / resampling |
| `backend/src/lemonslice_bridge/rooms.py` | LiveKit tokens (publish for LemonSlice, subscribe for the browser) |

## Setup

Requires Node 20.9+, Python 3.11+, and [uv](https://docs.astral.sh/uv/getting-started/installation/).

```bash
cp .env.example .env.local   # then fill it in
npm install
cd backend && uv sync && cd ..
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `LEMONSLICE_API_KEY` | yes | [Developer portal](https://lemonslice.com/developers) |
| `LIVEKIT_URL` / `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` | yes | Avatar A/V egress |
| `AGENT_PROVIDER` | no | `elevenlabs` (default), `vapi`, `retell` or `bland` |

Then add the variables for your voice platform from the section below.

Change `AGENT_IMAGE_URL` in `backend/src/lemonslice_bridge/lemonslice.py` to use your own avatar portrait.

## Run

```bash
npm run dev:all
```

Open [http://localhost:3000](http://localhost:3000) and click **Start call**. Or run the two processes separately: `npm run dev` and `npm run dev:backend`.

## Voice platforms

Each adapter in `providers/` hands the bridge the same three things: the agent's speech as 16 kHz PCM16, where each response ends, and when the user cut the agent off. To add a platform, write one more adapter that implements `VoiceAgent` in `agent.py` and add it to `create_agent`.

Every platform below was tested in December 2026 with a live avatar: a greeting, a spoken question, and the user talking over the answer.

### ElevenLabs (`AGENT_PROVIDER=elevenlabs`)

| Variable | Value |
| --- | --- |
| `ELEVENLABS_AGENT_ID` | A public (no-auth) agent from [ElevenLabs Agents](https://elevenlabs.io/docs/agents-platform/overview) |

`providers/elevenlabs.py` opens the Agents WebSocket. The `agent_response` event marks the end of each response and the `interruption` event cuts the avatar off. Typed messages work.

### Vapi (`AGENT_PROVIDER=vapi`)

| Variable | Value |
| --- | --- |
| `VAPI_API_KEY` | A private key from the Vapi dashboard |
| `VAPI_ASSISTANT_ID` | Optional. Leave it empty to use the assistant defined in `providers/vapi.py` |

`providers/vapi.py` creates the call with Vapi's [WebSocket transport](https://docs.vapi.ai/calls/websocket-transport) and streams raw 16 kHz PCM16 both ways. The same socket carries `speech-update` events, which mark when the assistant starts and stops talking, and `user-interrupted`, which cuts the avatar off. Typed messages go through Vapi's live call control. Without `VAPI_ASSISTANT_ID`, the key must allow transient assistants.

### Retell (`AGENT_PROVIDER=retell`)

| Variable | Value |
| --- | --- |
| `RETELL_API_KEY` | An API key from the Retell dashboard |
| `RETELL_AGENT_ID` | Any Retell voice agent |

`providers/retell.py` creates a [web call](https://docs.retellai.com/deploy/native-web-call) and joins it from the server over WebRTC with `aiortc`. Retell sends no turn events, so turns come from the agent's audio level (see [Platforms without turn events](#platforms-without-turn-events)). Audio only: the message box does nothing.

### Bland (`AGENT_PROVIDER=bland`)

| Variable | Value |
| --- | --- |
| `BLAND_API_KEY` | An API key from the Bland dashboard |
| `BLAND_AGENT_ID` | A Bland web agent (`POST https://api.bland.ai/v1/agents`) |

`providers/bland.py` authorizes a web agent session and opens the stream socket that Bland's [Web Agent SDK](https://docs.bland.ai/sdks/web-agent-sdk) opens from a browser, sending and receiving 48 kHz PCM16. That socket isn't documented as a public API, and Bland lists web agents under its legacy APIs. Turns come from the agent's audio level, as for Retell. Audio only: the message box does nothing. In testing, the user's interruption landed in a pause between sentences, so a mid-word interruption wasn't exercised.

### Platforms without turn events

Retell and Bland stream the agent's audio continuously in real time, with silence between turns. `providers/turns.py` starts a response when the level rises above speech and ends it after 0.6 s of silence. If the user was already talking when the agent went quiet, it treats the response as interrupted and sends `interrupt` instead of `audio_end`.

## How a turn flows through the bridge

1. The browser captures the mic at the device's native rate, resamples it to 16 kHz mono PCM16 in an `AudioWorklet`, and pushes 50 ms chunks up the bridge WebSocket as binary frames.
2. The bridge hands them to the voice platform's adapter, which forwards them to the agent and passes the agent's speech back as 16 kHz PCM16. The bridge re-frames it into 100 ms frames and sends each to LemonSlice as an `audio` command.
3. When the adapter reports the end of a response, the bridge flushes any partial frame and queues `audio_end` behind the audio already in flight, committing the turn exactly once.
4. LemonSlice publishes the avatar into LiveKit and replies with `playback_finished`.
5. When the adapter reports an interruption, the bridge drops queued audio from the interrupted response and sends `interrupt`, but only while a response is still outstanding. The **Interrupt** button drives the same path manually.
6. When the call ends from either side (hang up, the agent ending the call, or LemonSlice closing the tunnel), the bridge sends `terminate` and the browser shows why the call ended.
