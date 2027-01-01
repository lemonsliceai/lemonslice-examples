# LiveKit Agents (Python)

One LiveKit Agents worker per provider, each with a LemonSlice avatar. Same code as [lemonslice.com/integrations](https://lemonslice.com/integrations).

## Install

Python 3.10+.

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
```

`livekit-agent.py` and `speechmatics-agent.py` carry an `-agent` suffix: a file named `livekit.py` or `speechmatics.py` would shadow the package it imports when run from this folder.

`requirements.txt` installs the plugins for every file here. For a single file you only need `livekit-agents[lemonslice,...]` with the plugins that file imports.

## Run one file

Set the variables from the table below (the files don't load a `.env` themselves), then start the worker:

```bash
set -a; source .env; set +a
python cartesia.py dev
```

Open the [LiveKit Agents Playground](https://agents-playground.livekit.io), connect to the same LiveKit project and start a session. The worker joins the room, the avatar appears and greets you.

Replace `https://example.com/avatar.jpg` in the file with a public URL of your avatar image first.

## Environment variables

Every file needs `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` and `LEMONSLICE_API_KEY`. On top of those:

| File | Also needs |
| --- | --- |
| `assemblyai.py` | `ASSEMBLYAI_API_KEY`, `OPENAI_API_KEY`, `CARTESIA_API_KEY` |
| `baseten.py` | `BASETEN_API_KEY`, `DEEPGRAM_API_KEY`, `CARTESIA_API_KEY` |
| `cartesia.py` | `CARTESIA_API_KEY`, `OPENAI_API_KEY` |
| `deepgram-tts.py` | `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `elevenlabs.py` | `ELEVEN_API_KEY`, `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `fish-audio.py` | `FISH_API_KEY`, `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `gemini-realtime.py` | `GOOGLE_API_KEY` |
| `gradium.py` | `GRADIUM_API_KEY`, `OPENAI_API_KEY` |
| `inworld.py` | `INWORLD_API_KEY`, `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `livekit-agent.py` | `DEEPGRAM_API_KEY`, `OPENAI_API_KEY`, `CARTESIA_API_KEY` |
| `mistral.py` | `MISTRAL_API_KEY` |
| `openai-realtime.py` | `OPENAI_API_KEY` |
| `respeecher.py` | `RESPEECHER_API_KEY`, `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `rime.py` | `RIME_API_KEY`, `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `sarvam.py` | `SARVAM_API_KEY`, `OPENAI_API_KEY` |
| `simplismart.py` | `SIMPLISMART_API_KEY`, `OPENAI_API_KEY` |
| `smallest-ai.py` | `SMALLEST_API_KEY`, `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `speechmatics-agent.py` | `SPEECHMATICS_API_KEY`, `OPENAI_API_KEY`, `CARTESIA_API_KEY` |
| `xai-grok.py` | `XAI_API_KEY` |

More on the plugin: [LemonSlice LiveKit docs](https://lemonslice.com/docs/livekit).
