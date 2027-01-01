# 13-integrations

One short, runnable agent per provider: the same code shown on [lemonslice.com/integrations](https://lemonslice.com/integrations). Each file is standalone, so you can copy the one for your stack without the rest.

Every file was run end to end against a live LemonSlice avatar: the avatar greeted the user, heard a spoken question and answered it.

| Folder | Framework | Files |
| --- | --- | --- |
| [livekit-python](./livekit-python/) | LiveKit Agents (Python) | 19 |
| [livekit-node](./livekit-node/) | LiveKit Agents (Node.js) | 14 |
| [pipecat](./pipecat/) | Pipecat with `LemonSliceTransport` | 15 |

For Vapi, Retell, Bland and ElevenLabs Agents over WebSockets, see [10-websocket-app](../10-websocket-app/).

Files are named after the provider they show, for example `cartesia.py` or `openai-realtime.ts`. A few Python files end in `-agent` (`livekit-agent.py`, `daily-agent.py`, `speechmatics-agent.py`) so they don't shadow the package of the same name. Replace `https://example.com/avatar.jpg` with a public URL of your avatar image before running; see [Avatar Image Tips](https://lemonslice.com/docs/prompting-guide/avatar-image-tips).

Not every provider has an example in every folder. A dash means there's no example here, not that the framework lacks support:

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

For a full app with a call UI around one of these agents, see [03-livekit-app-python](../03-livekit-app-python/), [04-livekit-app-nodejs](../04-livekit-app-nodejs/) or [05-pipecat-app](../05-pipecat-app/).
