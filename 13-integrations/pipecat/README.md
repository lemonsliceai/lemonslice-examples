# Pipecat

One Pipecat pipeline per provider, using `LemonSliceTransport` for the avatar. Same code as [lemonslice.com/integrations](https://lemonslice.com/integrations).

## Install

Python 3.11+.

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
```

`daily-agent.py` and `speechmatics-agent.py` carry an `-agent` suffix: a file named `daily.py` or `speechmatics.py` would shadow the `daily` or `speechmatics` SDK when run from this folder.

`requirements.txt` installs the services for every file here. For a single file you only need `aiohttp` and `pipecat-ai[lemonslice,silero,...]` with the services that file imports.

## Run one file

Set the variables from the table below (the files don't load a `.env` themselves), then run the pipeline:

```bash
set -a; source .env; set +a
python cartesia.py
```

LemonSlice creates a Daily room for the session and the bot joins it. Open the room URL from the `Joining https://...` log line in a browser; the avatar greets you once it connects.

Replace `https://example.com/avatar.jpg` in the file with a public URL of your avatar image first.

## Environment variables

Every file needs `LEMONSLICE_API_KEY`. On top of that:

| File | Also needs |
| --- | --- |
| `assemblyai.py` | `ASSEMBLYAI_API_KEY`, `OPENAI_API_KEY`, `CARTESIA_API_KEY` |
| `cartesia.py` | `CARTESIA_API_KEY`, `OPENAI_API_KEY` |
| `daily-agent.py` | `DEEPGRAM_API_KEY`, `OPENAI_API_KEY`, `CARTESIA_API_KEY` |
| `deepgram-tts.py` | `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `elevenlabs.py` | `ELEVEN_API_KEY`, `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `fish-audio.py` | `FISH_API_KEY`, `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `gemini-realtime.py` | `GOOGLE_API_KEY` |
| `inworld.py` | `INWORLD_API_KEY`, `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `mistral.py` | `MISTRAL_API_KEY` |
| `openai-realtime.py` | `OPENAI_API_KEY` |
| `rime.py` | `RIME_API_KEY`, `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `sarvam.py` | `SARVAM_API_KEY`, `OPENAI_API_KEY` |
| `smallest-ai.py` | `SMALLEST_API_KEY`, `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `speechmatics-agent.py` | `SPEECHMATICS_API_KEY`, `OPENAI_API_KEY`, `CARTESIA_API_KEY` |
| `xai-grok.py` | `XAI_API_KEY` |

There are no Pipecat examples here for Baseten, Gradium, Respeecher or Simplismart; see [livekit-python](../livekit-python/) for those. For a full app with a call UI, see [05-pipecat-app](../../05-pipecat-app/) and the [LemonSlice Pipecat docs](https://lemonslice.com/docs/pipecat).
