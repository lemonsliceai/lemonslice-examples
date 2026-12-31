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
from lemonslice_bridge.audio import BRIDGE_SAMPLE_RATE

logger = logging.getLogger(__name__)
VAPI_API_URL = "https://api.vapi.ai/call"

# Used when VAPI_ASSISTANT_ID is unset: a transient assistant defined inline.
DEFAULT_ASSISTANT = {
    "firstMessage": "Hi! I'm a Vapi assistant with a LemonSlice face. What would you like to talk about?",
    "model": {
        "provider": "openai",
        "model": "gpt-5.6-luna",
        "messages": [
            {
                "role": "system",
                "content": "You are a friendly voice assistant. Keep replies to one or two short sentences.",
            }
        ],
    },
    "voice": {"provider": "vapi", "voiceId": "Elliot"},
    "transcriber": {"provider": "deepgram", "model": "nova-3", "language": "en"},
}
# Lets the bridge send typed messages through Vapi's live call control.
MONITOR_PLAN = {"controlEnabled": True}


class VapiAgent:
    def __init__(self, callbacks: AgentCallbacks) -> None:
        self._callbacks = callbacks
        self._socket: websockets.ClientConnection | None = None
        self._receive_task: asyncio.Task | None = None
        self._control_url: str | None = None
        self._assistant_speaking = False
        # Audio that arrives between assistant turns: either the head of the next
        # turn (kept once its `started` event lands) or a stale tail (dropped
        # once the user starts talking).
        self._between_turns: list[bytes] = []

    async def connect(self) -> None:
        body: dict = {
            "transport": {
                "provider": "vapi.websocket",
                "audioFormat": {
                    "format": "pcm_s16le",
                    "container": "raw",
                    "sampleRate": BRIDGE_SAMPLE_RATE,
                },
            },
        }
        if assistant_id := os.environ.get("VAPI_ASSISTANT_ID"):
            body["assistantId"] = assistant_id
            body["assistantOverrides"] = {"monitorPlan": MONITOR_PLAN}
        else:
            body["assistant"] = {**DEFAULT_ASSISTANT, "monitorPlan": MONITOR_PLAN}

        headers = {"Authorization": f"Bearer {os.environ['VAPI_API_KEY']}"}
        async with httpx.AsyncClient(timeout=20) as client:
            response = await client.post(VAPI_API_URL, json=body, headers=headers)
        if response.status_code >= 400:
            raise AgentError(
                f"Vapi call creation failed ({response.status_code}): {response.text}"
            )
        call = response.json()
        self._control_url = (call.get("monitor") or {}).get("controlUrl")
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
            await self._socket.send(pcm16)

    async def send_user_message(self, text: str) -> None:
        if not self._control_url:
            logger.info("No controlUrl on the call; dropping the typed message")
            return
        message = {
            "type": "add-message",
            "message": {"role": "user", "content": text},
            "triggerResponseEnabled": True,
        }
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.post(self._control_url, json=message)
        if response.status_code >= 400:
            logger.warning(
                "Vapi control call failed (%s): %s", response.status_code, response.text
            )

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
            self._between_turns.append(pcm16)

    async def _on_event(self, event: dict) -> None:
        kind = event.get("type")

        if kind == "speech-update":
            role, status = event.get("role"), event.get("status")
            if role == "user" and status == "started":
                self._between_turns.clear()
            elif role == "assistant" and status == "started":
                self._assistant_speaking = True
                for chunk in self._between_turns:
                    await self._callbacks.on_audio(chunk)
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
