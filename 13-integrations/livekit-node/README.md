# LiveKit Agents (Node.js)

One LiveKit Agents JS worker per provider, each with a LemonSlice avatar. Same code as [lemonslice.com/integrations](https://lemonslice.com/integrations).

## Install

Node.js 22.12+.

```bash
npm install
```

`package.json` installs the plugins for every file here. `npm run build` compiles every file, so keep all of them installed; to copy one agent into your own project, you only need `@livekit/agents`, `@livekit/agents-plugin-lemonslice` and the plugins that file imports.

## Run one file

Put the variables from the table below in a `.env` file, build, and start the worker:

```bash
npm run build
node --env-file=.env dist/cartesia.js dev
```

Open the [LiveKit Agents Playground](https://agents-playground.livekit.io), connect to the same LiveKit project and start a session. The worker joins the room, the avatar appears and greets you.

Replace `https://example.com/avatar.jpg` in the file with a public URL of your avatar image first. `npm run typecheck` checks every file.

## Environment variables

Every file needs `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` and `LEMONSLICE_API_KEY`. On top of those:

| File | Also needs |
| --- | --- |
| `assemblyai.ts` | `ASSEMBLYAI_API_KEY`, `OPENAI_API_KEY`, `CARTESIA_API_KEY` |
| `baseten.ts` | `BASETEN_API_KEY`, `DEEPGRAM_API_KEY`, `CARTESIA_API_KEY` |
| `cartesia.ts` | `CARTESIA_API_KEY`, `OPENAI_API_KEY` |
| `deepgram-tts.ts` | `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `elevenlabs.ts` | `ELEVEN_API_KEY`, `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `fish-audio.ts` | `FISH_API_KEY`, `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `gemini-realtime.ts` | `GOOGLE_API_KEY` |
| `inworld.ts` | `INWORLD_API_KEY`, `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `livekit.ts` | `DEEPGRAM_API_KEY`, `OPENAI_API_KEY`, `CARTESIA_API_KEY` |
| `mistral.ts` | `MISTRAL_API_KEY` |
| `openai-realtime.ts` | `OPENAI_API_KEY` |
| `rime.ts` | `RIME_API_KEY`, `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` |
| `sarvam.ts` | `SARVAM_API_KEY`, `OPENAI_API_KEY` |
| `xai-grok.ts` | `XAI_API_KEY` |

Gradium, Respeecher, Simplismart, Smallest AI and Speechmatics have no Node.js plugin yet; see [livekit-python](../livekit-python/) for those.
