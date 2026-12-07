# speech-to-speech

A LemonSlice avatar driven by a speech-to-speech model. One model ([OpenAI Realtime](https://platform.openai.com/docs/guides/realtime)) hears the user and speaks back, with no separate STT, LLM and TTS, and LemonSlice turns its voice into the avatar's video. Use this when you want the natural, expressive voice and fast turn-taking of a realtime model.

The call UI and token route are the same as [03-livekit-app-python](../03-livekit-app-python/); only the agent differs.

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
   | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | The token route and the agent's room connection |
   | `AGENT_NAME` | The name the agent registers under; the token route dispatches it by name (default `lemonslice`) |
   | `LEMONSLICE_API_KEY` | The agent. Get one in the [Developer Portal](https://lemonslice.com/developers). |
   | `OPENAI_API_KEY` | The agent's realtime model |

2. **Install.** Install [uv](https://docs.astral.sh/uv/getting-started/installation/) first, then:

   ```bash
   npm install
   cd agent && uv sync && cd ..
   ```

## Run locally

```bash
npm run dev:all
```

Open [http://localhost:3000](http://localhost:3000) and click **Start call**. To run the app and the agent in separate terminals, use `npm run dev` and `npm run dev:agent`.

## How it works

`agent/src/agent.py` gives the `AgentSession` a realtime model instead of an STT, LLM and TTS:

```python
session = AgentSession(
    llm=openai.realtime.RealtimeModel(model="gpt-realtime-2", voice="marin"),
)
```

The model's audio goes straight to the LemonSlice avatar, which lip-syncs it. The avatar also gets `response_done_timeout=1.0`: if no new audio arrives for one second, LemonSlice treats the reply as finished, so the avatar goes back to listening even if the model's end-of-response signal arrives late.

Everything else matches 03: the agent starts the avatar, waits for its video, then greets the user, and it reports startup and pipeline failures to the browser on the `lemonslice/message` data topic. See the [03 README](../03-livekit-app-python/README.md#how-it-works) for the token route and the call UI.

### Using Gemini Live instead

Add the Google plugin and a `GOOGLE_API_KEY`, then swap the model:

```toml
# agent/pyproject.toml
"livekit-agents[lemonslice,google]>=1.9.1",
```

```python
from livekit.plugins import google

session = AgentSession(llm=google.realtime.RealtimeModel(voice="Puck"))
```

Any realtime model that LiveKit Agents supports works the same way. See [LiveKit's realtime model docs](https://docs.livekit.io/agents/models/realtime/).
