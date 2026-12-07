# livekit-app-python

End-to-end example demonstrating how to use the LemonSlice API with LiveKit. Use this when you want full control over your video agent pipeline (for example, with your own STT, LLM, and TTS components) while LemonSlice handles avatar generation. Orchestration, infrastructure, and UI remain in your stack, with the LiveKit agent built using the [LiveKit Python SDK](https://github.com/livekit/agents).

## Demo


https://github.com/user-attachments/assets/0c889262-1021-4918-878d-722930ffda5f

## Project layout

| Path                                         | What                             |
| -------------------------------------------- | -------------------------------- |
| **Next.js app** (repo root) and `/api/token` | Frontend and token server        |
| `agent/`                                     | Python **LiveKit Agents** worker |

## Setup

1. **Environment.** Copy the example file at the repo root. The Next.js app and the agent both read `.env.local`.

   ```bash
   cp .env.example .env.local
   ```

   | Variable | Used by |
   | --- | --- |
   | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | The token route, the agent's room connection, and **LiveKit Inference** (STT, LLM, TTS) |
   | `AGENT_NAME` | The name the agent registers under; the token route dispatches it by name (default `lemonslice`) |
   | `LEMONSLICE_API_KEY` | The agent. Get one in the [Developer Portal](https://lemonslice.com/developers). |

2. **Install.** Install [uv](https://docs.astral.sh/uv/getting-started/installation/) first, then:

   ```bash
   npm install
   cd agent && uv sync && cd ..
   ```

## Run locally

Start the Next.js app (UI and token API) and the agent together:

```bash
npm run dev:all
```

Open [http://localhost:3000](http://localhost:3000) and click **Start call**. Each call gets a new room, and the token dispatches your agent into it.

To run them in separate terminals instead, use `npm run dev` and `npm run dev:agent`.

## Deploy

- **Next.js app** (e.g. Vercel): set the `LIVEKIT_*` variables and `AGENT_NAME`. Never expose `LIVEKIT_API_SECRET` to the browser. Add your own auth to `/api/token`.
- **Agent**: deploy it separately ([LiveKit agent deployment](https://docs.livekit.io/agents/ops/deployment/)) with the same `LIVEKIT_*` variables, `AGENT_NAME` and `LEMONSLICE_API_KEY`.

## How it works

### Token route

Browsers can't hold `LIVEKIT_API_SECRET`, so `src/app/api/token/route.ts` signs the token on the server. `POST /api/token` returns `{ token, serverUrl }` for a new room. The token also:

- dispatches the agent named `AGENT_NAME` into the room
- turns on `syncStreams`, which keeps the avatar's lips in sync with its voice on jittery networks
- passes the browser's VP9 support to the agent, which picks VP9 with SVC or VP8 with simulcast for the avatar's video

### Agent

`agent/src/agent.py` uses LiveKit Inference for every model, so the only keys it needs are your LiveKit and LemonSlice keys:

| | Model |
| --- | --- |
| STT | `deepgram/nova-3` |
| LLM | `google/gemma-4-31b-it` |
| TTS | `cartesia/sonic-3` |

It starts the LemonSlice avatar, waits for the avatar's video, then greets the user. If the avatar fails to start, or the pipeline hits an unrecoverable error, it sends a `startup_failure` or `pipeline_error` message on the `lemonslice/message` data topic and leaves the room.

Change `AGENT_IMAGE_URL`, the instructions or the models in that file. The image must be a public HTTPS URL.

### Call UI

`src/components/AgentCallUI.tsx` follows the [production checklist](https://lemonslice.com/docs/reference/production-checklist):

- **Ringing.** It rings, with the mic off, until [`LiveKitAvatarReadyWatcher`](https://www.npmjs.com/package/@lemonsliceai/avatar) reports the avatar's first video frame. The user can cancel, and it gives up after 60 seconds.
- **Ending.** The call ends when the user hangs up, when the avatar or the agent leaves, when the agent sends a failure message, or when the connection drops. The pre-join screen then says why.
- **Chat.** Typed messages go to the agent on the `lk.chat` text stream topic.
