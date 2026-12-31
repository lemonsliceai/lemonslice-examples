"""Vapi assistant over Vapi's WebSocket transport.

The transport socket carries raw PCM16 both ways, plus JSON events on the same
socket: `speech-update` marks where each assistant turn starts and stops, and
`user-interrupted` fires when the user talks over it.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os

import httpx
import websockets
from websockets.exceptions import ConnectionClosed

from lemonslice_bridge.agent import AgentCallbacks, AgentError
from lemonslice_bridge.audio import (
    AGENT_SAMPLE_RATE,
    BRIDGE_SAMPLE_RATE,
    PCM16Resampler,
)

logger = logging.getLogger(__name__)
LEAD_IN_BYTES = AGENT_SAMPLE_RATE * 2 // 5  # 200 ms
VAPI_API_URL = "https://api.vapi.ai/call"

# Used when VAPI_ASSISTANT_ID is unset: a transient assistant defined inline.
DEFAULT_ASSISTANT = {
    "firstMessage": "Hi! I'm a Vapi assistant with a LemonSlice face. What would you like to talk about?",
    "model": {
        "provider": "openai",
        "model": "gpt-5.6-luna",
        # Reasoning added about 0.4 s before each reply in testing.
        "reasoningEffort": "none",
        "messages": [
            {
                "role": "system",
                "content": "You are a friendly voice assistant. Keep replies to one or two short sentences.",
            }
        ],
    },
    # Vapi's own voices are phone-band (nothing above 3.4 kHz); ElevenLabs Flash is full-band.
    "voice": {"provider": "11labs", "voiceId": "sarah", "model": "eleven_flash_v2_5"},
    "transcriber": {"provider": "deepgram", "model": "nova-3", "language": "en"},
    # LiveKit end-of-turn detection and a shorter wait cut ~1 s from each reply.
    "startSpeakingPlan": {
        "waitSeconds": 0.1,
        "smartEndpointingPlan": {"provider": "livekit"},
    },
}


class VapiAgent:
    def __init__(self, callbacks: AgentCallbacks) -> None:
        self._callbacks = callbacks
        self._socket: websockets.ClientConnection | None = None
        self._receive_task: asyncio.Task | None = None
        self._assistant_speaking = False
        # Vapi's socket uses one rate both ways, so the 16 kHz mic is upsampled.
        self._mic_upsampler = PCM16Resampler(BRIDGE_SAMPLE_RATE, AGENT_SAMPLE_RATE)
        # Vapi streams silence between turns, so only the last moments before an
        # assistant `started` event are kept, in case speech arrives just ahead of it.
        self._between_turns = bytearray()

    async def connect(self) -> None:
        body: dict = {
            "transport": {
                "provider": "vapi.websocket",
                "audioFormat": {
                    "format": "pcm_s16le",
                    "container": "raw",
                    "sampleRate": AGENT_SAMPLE_RATE,
                },
            },
        }
        if assistant_id := os.environ.get("VAPI_ASSISTANT_ID"):
            body["assistantId"] = assistant_id
        else:
            body["assistant"] = DEFAULT_ASSISTANT

        headers = {"Authorization": f"Bearer {os.environ['VAPI_API_KEY']}"}
        async with httpx.AsyncClient(timeout=20) as client:
            response = await client.post(VAPI_API_URL, json=body, headers=headers)
        if response.status_code >= 400:
            raise AgentError(
                f"Vapi call creation failed ({response.status_code}): {response.text}"
            )
        call = response.json()
        socket_url = (call.get("transport") or {}).get("websocketCallUrl")
        if not socket_url:
            raise AgentError("Vapi did not return a websocketCallUrl")

        try:
            self._socket = await websockets.connect(socket_url, max_size=None)
        except Exception as exc:  # noqa: BLE001 - surfaced to the browser as a session error
            raise AgentError(
                f"Could not open the Vapi transport socket: {exc}"
            ) from exc

        self._receive_task = asyncio.create_task(
            self._receive_loop(), name="vapi-receive"
        )
        await self._callbacks.on_ready(call.get("id", ""))

    async def send_user_audio(self, pcm16: bytes) -> None:
        if self._socket is None:
            return
        with contextlib.suppress(Exception):
            await self._socket.send(self._mic_upsampler.process(pcm16))

    async def send_user_message(self, text: str) -> None:
        if self._socket is None:
            raise AgentError("The Vapi call is not connected")
        message = {
            "type": "add-message",
            "message": {"role": "user", "content": text},
            "triggerResponseEnabled": True,
        }
        try:
            await self._socket.send(json.dumps(message))
        except ConnectionClosed as exc:
            raise AgentError(f"The Vapi call socket closed: {exc}") from exc

    async def handle_browser_command(self, command: dict) -> None:
        pass

    async def aclose(self) -> None:
        if self._socket is not None:
            with contextlib.suppress(Exception):
                await self._socket.send(json.dumps({"type": "hangup"}))
        if self._receive_task:
            self._receive_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._receive_task
            self._receive_task = None
        if self._socket is not None:
            with contextlib.suppress(Exception):
                await self._socket.close()
            self._socket = None

    async def _receive_loop(self) -> None:
        reason = "closed"
        try:
            async for raw in self._socket:
                if isinstance(raw, bytes):
                    await self._on_agent_audio(raw)
                else:
                    with contextlib.suppress(json.JSONDecodeError):
                        await self._on_event(json.loads(raw))
        except asyncio.CancelledError:
            raise
        except ConnectionClosed as exc:
            reason = exc.reason or f"closed with code {exc.code}"
        except Exception as exc:  # noqa: BLE001 - reported to the browser
            reason = str(exc)
            logger.exception("Vapi receive loop failed")
        with contextlib.suppress(Exception):
            await self._callbacks.on_closed(reason)

    async def _on_agent_audio(self, pcm16: bytes) -> None:
        if self._assistant_speaking:
            await self._callbacks.on_audio(pcm16)
        else:
            self._between_turns += pcm16
            del self._between_turns[:-LEAD_IN_BYTES]

    async def _on_event(self, event: dict) -> None:
        kind = event.get("type")

        if kind == "speech-update":
            role, status = event.get("role"), event.get("status")
            if role == "user" and status == "started":
                self._between_turns.clear()
            elif role == "assistant" and status == "started":
                self._assistant_speaking = True
                if self._between_turns:
                    await self._callbacks.on_audio(bytes(self._between_turns))
                self._between_turns.clear()
            elif (
                role == "assistant" and status == "stopped" and self._assistant_speaking
            ):
                self._assistant_speaking = False
                await self._callbacks.on_response_end("")

        elif kind == "user-interrupted":
            self._assistant_speaking = False
            self._between_turns.clear()
            await self._callbacks.on_interruption()

        elif (
            kind == "transcript"
            and event.get("transcriptType") == "final"
            and event.get("role") == "user"
        ):
            await self._callbacks.on_user_transcript(event.get("transcript", ""))
