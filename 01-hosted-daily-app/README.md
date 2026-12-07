# hosted-daily-app

A full-stack example of the LemonSlice **hosted pipeline**: LemonSlice runs speech, intelligence and the avatar for an agent you configured at [lemonslice.com/agents](https://lemonslice.com/agents), and you build the frontend. The call UI (pre-join, ringing, in-call) matches the [LiveKit](../03-livekit-app-python/) and [Pipecat](../05-pipecat-app/) examples.

## What it shows

- Creating a room from your backend, so the API key never reaches the browser
- Joining the Daily room and ringing until the avatar's first video frame renders ([`@lemonsliceai/avatar`](https://www.npmjs.com/package/@lemonsliceai/avatar))
- Sending typed messages to the agent
- Handling LemonSlice events: idle timeout, pipeline errors, the avatar leaving
- Ending the session with `force-end` when the user hangs up, so billing stops right away

## Prerequisites

- Node.js 18+ and pnpm
- Python 3.10+
- A LemonSlice API key and agent ID ([lemonslice.com/agents](https://lemonslice.com/agents))

## Setup

```bash
pnpm install
pip install -r requirements.txt
cp .env.example .env   # set AGENT_ID and API_KEY
pnpm start             # frontend on :5173, backend on :3000
```

Open http://localhost:5173.

> **Security:** never put your API key in client code. The browser calls your backend (`/api/create-room`), which calls LemonSlice.

## How it works

### 1. Create a room (backend)

`backend/server.py` calls the LemonSlice API with your key and returns the Daily room URL and a meeting token:

```python
response = await client.post(
    "https://lemonslice.com/api/liveai/rooms",
    headers={"X-API-Key": api_key},
    json={"agent_id": agent_id},
)
data = response.json()
return {"room_url": data["room_url"], "token": data.get("token")}
```

In development, Vite proxies `/api` to the backend (`vite.config.ts`).

### 2. Join and ring (frontend)

`src/App.jsx` creates a Daily call object and joins with the mic off. It plays a ringtone until `useAvatarReady` reports the avatar's first rendered frame, then turns the mic on and shows the call. If the avatar isn't on screen within 30 seconds, it leaves and offers a retry.

```jsx
useAvatarReady(agentVideo.persistentTrack, { onReady: () => setAvatarReady(true) });
```

The hosted agent speaks after it receives a first message, so `InCall.jsx` sends a `hello` when the avatar joins.

### 3. Talk to the agent

Typed messages go to the agent as a `chat-msg` app message:

```js
sendAppMessage({ event: "chat-msg", message: "Your message here", name: "User" }, "*");
```

A message of the form `/imagine <prompt>` changes the avatar's appearance, if the agent allows it.

### 4. Handle LemonSlice events

`src/components/InCall.jsx` listens for Daily `app-message` events (full list in the [event reference](https://lemonslice.com/docs/hosted/integrations/daily-room-integration#receiving-events)):

| Event `type` | What the example does |
| --- | --- |
| `user_transcription` | Shows what the user said as a caption |
| `idle_timeout` | Ends the call with a notice |
| `daily_error` | Ends the call if `fatal`, otherwise logs it |
| `video_generation_error` | Ends the call with a notice |

It also ends the call on Daily's `error` event and when the avatar leaves the room.

### 5. Hang up

Leaving the Daily room doesn't stop the agent by itself. Send `force-end` first so the session (and billing) stops now instead of at the agent's idle timeout:

```js
callObject.sendAppMessage({ event: "force-end" }, "*");
```

The idle timeout is a setting on your agent at [lemonslice.com/agents](https://lemonslice.com/agents).

## Files

| File | Purpose |
| --- | --- |
| `backend/server.py` | Creates the room with your API key |
| `src/App.jsx` | Call lifecycle: create room, join, ring, hang up |
| `src/components/InCall.jsx` | In-room logic: avatar ready, events, chat, mic |
| `src/components/AgentVideoView.jsx` | Ringing circle and in-call video |
| `src/components/CallControlsBar.jsx` | Mic, message box, hang up |
