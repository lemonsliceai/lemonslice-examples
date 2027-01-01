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

# A Retell web call. Its audio arrives over WebRTC (aiortc in the repo).
call = httpx.post(
    "https://api.retellai.com/v3/create-web-call",
    headers={"Authorization": f"Bearer {os.environ['RETELL_API_KEY']}"},
    json={"agent_id": os.environ["RETELL_AGENT_ID"]},
).json()
retell_access_token = call["access_token"]  # resample the agent track to 24 kHz mono

# Send the agent's audio to avatar["websocket_address"], one message per chunk.
def avatar_audio(pcm16: bytes) -> str:
    return json.dumps({"command": "audio", "audio": base64.b64encode(pcm16).decode(),
                       "sampleRate": 24000, "encoding": "PCM16"})
