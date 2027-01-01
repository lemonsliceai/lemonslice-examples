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
    },
    timeout=90,
).json()

# An ElevenLabs Agents conversation. Set the agent's output format to PCM 24000 Hz.
elevenlabs_socket = (
    "wss://api.elevenlabs.io/v1/convai/conversation"
    f"?agent_id={os.environ['ELEVENLABS_AGENT_ID']}"
)
# Send {"type": "conversation_initiation_client_data"} first. Each
# {"type": "audio"} event carries audio_event.audio_base_64 to decode and forward.

# Send the agent's audio to avatar["websocket_address"], one message per chunk.
def avatar_audio(pcm16: bytes) -> str:
    return json.dumps({"command": "audio", "audio": base64.b64encode(pcm16).decode(),
                       "sampleRate": 24000, "encoding": "PCM16"})
