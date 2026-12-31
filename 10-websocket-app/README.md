# websocket-app: a LemonSlice avatar for your voice agent

Give the voice agent you already run on **ElevenLabs Agents, Vapi, Retell or Bland** a real-time avatar. A small Python bridge takes your agent's speech, streams it to LemonSlice over the [WebSocket integration](#how-the-integration-works), and LemonSlice publishes the avatar video into a LiveKit room that your web app shows. Your agent's prompt, voice and tools stay where they are.

The app is the same for every platform. You pick yours with one setting, and only one file in `providers/` changes:

| Your voice platform | Set | Setup | Code |
| --- | --- | --- | --- |
| ElevenLabs Agents | `AGENT_PROVIDER=elevenlabs` (default) | [ElevenLabs Agents](#elevenlabs-agents) | [`providers/elevenlabs.py`](backend/src/lemonslice_bridge/providers/elevenlabs.py) |
| Vapi | `AGENT_PROVIDER=vapi` | [Vapi](#vapi) | [`providers/vapi.py`](backend/src/lemonslice_bridge/providers/vapi.py) |
| Retell | `AGENT_PROVIDER=retell` | [Retell](#retell) | [`providers/retell.py`](backend/src/lemonslice_bridge/providers/retell.py) |
| Bland | `AGENT_PROVIDER=bland` | [Bland](#bland) | [`providers/bland.py`](backend/src/lemonslice_bridge/providers/bland.py) |

Using another speech source? The bridge works with anything that produces audio: see [Add another platform](#add-another-platform).

https://github.com/user-attachments/assets/d8dd30b1-f70c-4a66-bca4-cdd95e0beece

## Quick start

1. Follow [Setup](#setup) and fill in the LemonSlice and LiveKit keys.
2. Add your platform's variables from [Voice platforms](#voice-platforms).
3. `npm run dev:all`, open http://localhost:3000 and click **Start call**.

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

Then add the variables for your voice platform from [Voice platforms](#voice-platforms).

Change `AGENT_IMAGE_URL` in `backend/src/lemonslice_bridge/lemonslice.py` to use your own avatar portrait.

## Run

```bash
npm run dev:all
```

Open [http://localhost:3000](http://localhost:3000) and click **Start call**. Or run the two processes separately: `npm run dev` and `npm run dev:backend`.

## Voice platforms

Every platform below was tested in December 2026 with a live avatar: a greeting, a spoken question, and the user talking over the answer.

How fast the avatar answers depends mostly on the agent's settings on each platform, not on this bridge, which forwards audio as soon as it arrives. Vapi, Retell and Bland stream their audio at exactly real time, so for those the bridge asks LemonSlice to hold 200 ms back (`audio_buffer_size: 0.2` on the session); without it, network jitter makes the avatar stutter. For the fastest replies:

- **ElevenLabs**: a short prompt with no knowledge base, an ElevenLabs-hosted LLM (`qwen36-35b-a3b`) with reasoning off, a Flash voice, `pcm_24000` output, turn eagerness "eager" and speculative turn on. In testing this answered in about 0.7 s; an agent with a long prompt and knowledge base took about 2 s.
- **Vapi**: a fast LLM (the built-in assistant uses Groq), an ElevenLabs Flash voice rather than Vapi's own phone-band voices, and the `startSpeakingPlan` described below.
- **Retell**: Retell's own `tell-1` LLM and a Cartesia voice. In testing, tell-1 started replying in about 40 ms; a Gemini Flash-Lite model took about 500 ms.
- **Bland**: the `turbo` model and a voice from Bland's newest voice set (`BTTS_V3` in `GET /v1/voices`, such as Allie). The default and older voices are phone-quality, with nothing above about 4 kHz, and sound muffled through the avatar.

### ElevenLabs Agents

`AGENT_PROVIDER=elevenlabs` (the default, so you can leave it unset).

| Variable | Value |
| --- | --- |
| `ELEVENLABS_AGENT_ID` | The ID of an agent in [ElevenLabs Agents](https://elevenlabs.io/docs/agents-platform/overview). The bridge connects without a signed URL, so the agent must allow public (no-auth) access. |

Code: [`providers/elevenlabs.py`](backend/src/lemonslice_bridge/providers/elevenlabs.py). It opens the Agents WebSocket and converts whatever output format the agent uses to 24 kHz PCM16. ElevenLabs delivers a response's audio faster than real time and follows it with an `agent_response` event, which the bridge uses as the end of the turn. When the user talks over the avatar, ElevenLabs sends an `interruption` event, and the bridge drops audio from the interrupted response and cuts the avatar off. Typed messages from the message box go to the agent as user text.

### Vapi

`AGENT_PROVIDER=vapi`

| Variable | Value |
| --- | --- |
| `VAPI_API_KEY` | A private key from the Vapi dashboard |
| `VAPI_ASSISTANT_ID` | Optional. Leave it empty to use the assistant defined in `providers/vapi.py` |

Code: [`providers/vapi.py`](backend/src/lemonslice_bridge/providers/vapi.py). It creates the call with Vapi's [WebSocket transport](https://docs.vapi.ai/calls/websocket-transport) and streams raw 24 kHz PCM16 both ways. The same socket carries `speech-update` events, which mark when the assistant starts and stops talking, and `user-interrupted`, which cuts the avatar off. Typed messages go to the assistant as `add-message` on the same socket. Without `VAPI_ASSISTANT_ID`, the key must allow transient assistants. The built-in assistant uses Vapi's LiveKit end-of-turn detection with a 0.1 s wait, which answered about 1 s sooner than Vapi's defaults in testing; set the same `startSpeakingPlan` on your own assistant for the same effect. It also uses Groq's `llama-3.3-70b-versatile`, which answered about 0.4 s sooner than OpenAI models, and an ElevenLabs Flash voice: Vapi's own voices are generated for phone audio and sound muffled on the avatar.

### Retell

`AGENT_PROVIDER=retell`

| Variable | Value |
| --- | --- |
| `RETELL_API_KEY` | An API key from the Retell dashboard |
| `RETELL_AGENT_ID` | Any Retell voice agent |

Code: [`providers/retell.py`](backend/src/lemonslice_bridge/providers/retell.py). It creates a [web call](https://docs.retellai.com/deploy/native-web-call) and joins it from the server over WebRTC with `aiortc`. Retell sends no turn events, so turns come from the agent's audio level (see [Platforms without turn events](#platforms-without-turn-events)). Voice only: the message box is greyed out.

### Bland

`AGENT_PROVIDER=bland`

| Variable | Value |
| --- | --- |
| `BLAND_API_KEY` | An API key from the Bland dashboard |
| `BLAND_AGENT_ID` | A Bland web agent (`POST https://api.bland.ai/v1/agents`) |

Code: [`providers/bland.py`](backend/src/lemonslice_bridge/providers/bland.py). It authorizes a web agent session and opens the stream socket that Bland's [Web Agent SDK](https://docs.bland.ai/sdks/web-agent-sdk) opens from a browser, sending and receiving 44.1 kHz PCM16. Bland's stream is 44.1 kHz whatever `sampleRate` the socket requests (48, 24 and 16 kHz were tested), so the bridge always asks for 44.1 kHz. That socket isn't documented as a public API, and Bland lists web agents under its legacy APIs. Turns come from the agent's audio level, as for Retell. Voice only: the message box is greyed out. In testing, the user's interruption landed in a pause between sentences, so a mid-word interruption wasn't exercised.

### Platforms without turn events

Retell and Bland stream the agent's audio continuously in real time, with silence between turns. [`providers/turns.py`](backend/src/lemonslice_bridge/providers/turns.py) starts a response when the level rises above speech and ends it after 1 s of silence. If the user was already talking when the agent went quiet, it treats the response as interrupted and sends `interrupt` instead of `audio_end`.

### Add another platform

Write one more adapter in `providers/` that implements `VoiceAgent` from [`agent.py`](backend/src/lemonslice_bridge/agent.py) and add it to `create_agent`. An adapter hands the bridge three things: the agent's speech as 24 kHz PCM16, where each response ends, and when the user cut the agent off.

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

## How a turn flows through the bridge

1. The browser captures the mic at the device's native rate, resamples it to 16 kHz mono PCM16 in an `AudioWorklet`, and pushes 50 ms chunks up the bridge WebSocket as binary frames.
2. The bridge hands them to the voice platform's adapter, which forwards them to the agent and passes the agent's speech back as 24 kHz PCM16, the highest rate LemonSlice accepts. The bridge re-frames it into 100 ms frames and sends each to LemonSlice as an `audio` command.
3. When the adapter reports the end of a response, the bridge flushes any partial frame and queues `audio_end` behind the audio already in flight, committing the turn exactly once.
4. LemonSlice publishes the avatar into LiveKit and replies with `playback_finished`.
5. When the adapter reports an interruption, the bridge drops queued audio from the interrupted response and sends `interrupt`, but only while a response is still outstanding. The **Interrupt** button drives the same path manually.
6. When the call ends from either side (hang up, the agent ending the call, or LemonSlice closing the tunnel), the bridge sends `terminate` and the browser shows why the call ended.
