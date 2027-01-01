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

# A Bland web agent stream. It sends 44.1 kHz audio whatever rate is asked for.
agent_id = os.environ["BLAND_AGENT_ID"]
token = httpx.post(
    f"https://api.bland.ai/v1/agents/{agent_id}/authorize",
    headers={"authorization": os.environ["BLAND_API_KEY"]},
    json={},
).json()["token"]
bland_socket = (
    "wss://stream-v2.aws.dc8.bland.ai/ws/connect/blandshared"
    f"?agent={agent_id}&token={token}&sampleRate=44100"
)  # binary frames are the agent's audio: resample them to 24 kHz

# Send the agent's audio to avatar["websocket_address"], one message per chunk.
def avatar_audio(pcm16: bytes) -> str:
    return json.dumps({"command": "audio", "audio": base64.b64encode(pcm16).decode(),
                       "sampleRate": 24000, "encoding": "PCM16"})
