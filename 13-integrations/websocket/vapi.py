import base64, json, os
import httpx

# LIVEKIT_URL and AVATAR_TOKEN: a LiveKit room the avatar joins (rooms.py in the repo).
avatar = httpx.post(
    "https://lemonslice.com/api/liveai/sessions",
    headers={"X-API-Key": os.environ["LEMONSLICE_API_KEY"]},
    json={
        "transport_type": "websocket-livekit",
        "livekit_properties": {"livekit_url": LIVEKIT_URL, "livekit_token": AVATAR_TOKEN},
        "agent_image_url": AGENT_IMAGE_URL,
        "audio_sample_rate": 24000,
        "audio_buffer_size": 0.2,  # real-time stream: hold 200 ms against jitter
    },
    timeout=90,
).json()

# A Vapi call whose audio comes over a WebSocket, at the avatar's rate.
call = httpx.post(
    "https://api.vapi.ai/call",
    headers={"Authorization": f"Bearer {os.environ['VAPI_API_KEY']}"},
    json={
        "assistantId": os.environ["VAPI_ASSISTANT_ID"],
        "transport": {
            "provider": "vapi.websocket",
            "audioFormat": {"format": "pcm_s16le", "container": "raw", "sampleRate": 24000},
        },
    },
).json()
vapi_socket = call["transport"]["websocketCallUrl"]  # binary frames are the agent's audio

# Send the agent's audio to avatar["websocket_address"], one message per chunk.
def avatar_audio(pcm16: bytes) -> str:
    return json.dumps({"command": "audio", "audio": base64.b64encode(pcm16).decode(),
                       "sampleRate": 24000, "encoding": "PCM16"})
