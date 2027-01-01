# agora-app

A LemonSlice avatar on top of an [Agora Conversational AI](https://docs.agora.io/en/ai/get-started/quickstart) agent. Agora runs the voice agent (speech-to-text, the LLM and text-to-speech) and streams its voice to LemonSlice, which joins the Agora channel as a video participant that speaks with the agent's voice. The web page joins the same channel.

There is no agent process to run: a Next.js app starts the agent with one call to Agora's REST API.

## Setup

1. **Agora project.** In the [Agora console](https://console.agora.io/), create a project with an App Certificate (secure mode) and note its **App ID** and **App Certificate**. Conversational AI Engine is on by default for new projects.

2. **Environment.**

   ```bash
   cp .env.example .env.local
   ```

   | Variable | Used for |
   | --- | --- |
   | `AGORA_APP_ID`, `AGORA_APP_CERTIFICATE` | Signing the tokens for the user, agent and avatar, and for Agora's REST API |
   | `LEMONSLICE_API_KEY` | The avatar. Get one in the [Developer Portal](https://lemonslice.com/developers). |

   The agent's models need no keys: speech-to-text is Agora's built-in ARES engine, and the LLM (OpenAI `gpt-5.6-luna`, with reasoning off so it replies quickly) and voice (Cartesia `sonic-3.6`) run in Agora's [managed mode](https://docs.agora.io/en/ai/build/managed-mode) on Agora's credentials. To use your own provider accounts, drop `credential_mode: "managed"` from the `llm` and `tts` blocks in `src/lib/agora-agent.ts` and add your API keys there.

3. **Install and run.**

   ```bash
   npm install
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000) and click **Start call**.

## How it works

### Starting and stopping the agent

`src/lib/agora-agent.ts` does all the server-side work:

1. Creates a new channel per call, with three UIDs: the agent (`1000`), the user (`2000`) and the avatar (`3000`). They must all differ.
2. Signs an RTC token for each UID with your App Certificate.
3. Calls Agora's [`join`](https://docs.agora.io/en/api-reference/api-ref/conversational-ai/join) endpoint with the agent's `asr`, `llm` and `tts` settings and an `avatar` block that points at LemonSlice:

   ```ts
   avatar: {
     vendor: "generic",
     enable: true,
     params: {
       api_key: LEMONSLICE_API_KEY,
       api_base_url: "https://lemonslice.com/api/liveai/agora",
       avatar_id: "lemonslice",
       agent_image_url: AGENT_IMAGE_URL,
       audio_sample_rate: 24000, // match the TTS sample rate
       agora_uid: "3000",
       agora_token: avatarToken,
     },
   },
   ```

4. Returns the channel, the user's token and the agent ID to the browser.

`POST /api/session` starts a call and `POST /api/session/stop` stops it by calling Agora's `leave` endpoint, which also ends the avatar session. Stop the agent whenever a call ends; otherwise the agent and the avatar keep running until their idle timeouts. Add your own auth to both routes before you deploy.

See [LemonSlice's Agora guide](https://lemonslice.com/docs/agora) for every avatar setting, such as `aspect_ratio`, `model` and `activity_idle_timeout`.

### Call UI

`src/components/AgentCallUI.tsx` uses the [Agora Web SDK](https://docs.agora.io/en/video-calling/get-started/get-started-sdk) and follows the [production checklist](https://lemonslice.com/docs/reference/production-checklist):

- **Only the avatar is played.** The avatar publishes the agent's voice together with its lip-synced video, so the page subscribes to the avatar's UID only.
- **Ringing.** It rings until the avatar's first video frame renders (`first-frame-decoded`). The user can cancel, and it gives up after 60 seconds. The mic opens only once the avatar is on screen.
- **Ending.** The call ends when the user hangs up, when the avatar or the agent leaves, or when the connection drops. The pre-join screen then says why. Closing the tab stops the agent with `sendBeacon`.

This example is voice only. For live transcripts or typed messages, turn on Agora's [Signaling (RTM) transcripts](https://docs.agora.io/en/ai/build/transcripts).
