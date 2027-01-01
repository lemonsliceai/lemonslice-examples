# 13-integrations

One short, runnable agent per provider: the same code shown on [lemonslice.com/integrations](https://lemonslice.com/integrations). Each file is standalone, so you can copy the one for your stack without the rest.

Every file was run end to end against a live LemonSlice avatar: the avatar greeted the user, heard a spoken question and answered it.

| Folder | Framework | Files |
| --- | --- | --- |
| [livekit-python](./livekit-python/) | LiveKit Agents (Python) | 19 |
| [livekit-node](./livekit-node/) | LiveKit Agents (Node.js) | 14 |
| [pipecat](./pipecat/) | Pipecat with `LemonSliceTransport` | 15 |
| [websocket](./websocket/) | WebSocket bridges for hosted voice agents (Vapi, Retell, Bland, ElevenLabs Agents) | 4 |

Files are named after the provider they show, for example `cartesia.py` or `openai-realtime.ts`. Replace `https://example.com/avatar.jpg` with a public URL of your avatar image before running; see [Avatar Image Tips](https://lemonslice.com/docs/prompting-guide/avatar-image-tips).

Some providers have no version in a framework because that framework has no plugin or service for them:

| Provider | LiveKit Python | LiveKit Node | Pipecat |
| --- | --- | --- | --- |
| Baseten | ✓ | ✓ | — |
| Gradium | ✓ | — | — |
| Respeecher | ✓ | — | — |
| Simplismart | ✓ | — | — |
| Smallest AI | ✓ | — | ✓ |
| Speechmatics | ✓ | — | ✓ |
| LiveKit | ✓ | ✓ | — |
| Daily | — | — | ✓ |

For a full app with a call UI around one of these agents, see [03-livekit-app-python](../03-livekit-app-python/), [04-livekit-app-nodejs](../04-livekit-app-nodejs/), [05-pipecat-app](../05-pipecat-app/) or [10-websocket-app](../10-websocket-app/).
