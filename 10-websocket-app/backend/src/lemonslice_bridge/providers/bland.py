"""Bland web agent over the WebSocket its browser SDK uses, opened server-side.

The socket carries raw PCM16 both ways at 48 kHz, as Bland's SDK sends from a
browser, and the agent's audio is a continuous real-time stream with silence
between turns, so turns are found from its level.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
from urllib.parse import urlencode

import httpx
import websockets
from websockets.exceptions import ConnectionClosed

from lemonslice_bridge.agent import AgentCallbacks, AgentError
from lemonslice_bridge.audio import (
    AGENT_SAMPLE_RATE,
    BRIDGE_SAMPLE_RATE,
    PCM16Resampler,
)
from lemonslice_bridge.providers.turns import SpeechTurns

logger = logging.getLogger(__name__)
BLAND_API_URL = "https://api.bland.ai"
BLAND_STREAM_URL = "wss://stream-v2.aws.dc8.bland.ai/ws/connect/blandshared"
# Bland sends 1024-sample packets on a 44.1 kHz clock whatever rate is asked for;
# at 48 kHz the audio arrives 8% slower than real time and the avatar stutters.
BLAND_SAMPLE_RATE = 44100
FRAME_BYTES = BLAND_SAMPLE_RATE // 50 * 2  # 20 ms, as the SDK sends


class BlandAgent:
    def __init__(self, callbacks: AgentCallbacks) -> None:
        self._callbacks = callbacks
        self._socket: websockets.ClientConnection | None = None
        self._receive_task: asyncio.Task | None = None
        self._turns = SpeechTurns(callbacks)
        self._upsampler = PCM16Resampler(BRIDGE_SAMPLE_RATE, BLAND_SAMPLE_RATE)
        self._downsampler = PCM16Resampler(BLAND_SAMPLE_RATE, AGENT_SAMPLE_RATE)
        self._mic = bytearray()

    async def connect(self) -> None:
        agent_id = os.environ["BLAND_AGENT_ID"]
        async with httpx.AsyncClient(timeout=20) as client:
            response = await client.post(
                f"{BLAND_API_URL}/v1/agents/{agent_id}/authorize",
                headers={"authorization": os.environ["BLAND_API_KEY"]},
                json={},
            )
        token = response.json().get("token") if response.status_code < 400 else None
        if not token:
            raise AgentError(
                f"Bland authorize failed ({response.status_code}): {response.text}"
            )

        query = urlencode(
            {"agent": agent_id, "token": token, "sampleRate": BLAND_SAMPLE_RATE}
        )
        try:
            self._socket = await websockets.connect(
                f"{BLAND_STREAM_URL}?{query}", max_size=None
            )
        except Exception as exc:  # noqa: BLE001 - surfaced to the browser as a session error
            raise AgentError(f"Could not open the Bland stream socket: {exc}") from exc
        self._receive_task = asyncio.create_task(
            self._receive_loop(), name="bland-receive"
        )
        await self._callbacks.on_ready(agent_id)

    async def send_user_audio(self, pcm16: bytes) -> None:
        self._turns.on_user_audio(pcm16)
        self._mic += self._upsampler.process(pcm16)
        while len(self._mic) >= FRAME_BYTES and self._socket is not None:
            frame = bytes(self._mic[:FRAME_BYTES])
            del self._mic[:FRAME_BYTES]
            with contextlib.suppress(Exception):
                await self._socket.send(frame)

    async def send_user_message(self, text: str) -> None:
        logger.info("Bland web agents take audio only; dropping the typed message")

    async def handle_browser_command(self, command: dict) -> None:
        pass

    async def aclose(self) -> None:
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
                    await self._turns.on_agent_audio(self._downsampler.process(raw))
                else:
                    self._on_message(raw)
        except asyncio.CancelledError:
            raise
        except ConnectionClosed as exc:
            reason = exc.reason or f"closed with code {exc.code}"
        except Exception as exc:  # noqa: BLE001 - reported to the browser
            reason = str(exc)
            logger.exception("Bland receive loop failed")
        with contextlib.suppress(Exception):
            await self._callbacks.on_closed(reason)

    def _on_message(self, raw: str) -> None:
        with contextlib.suppress(json.JSONDecodeError):
            message = json.loads(raw)
            payload = message.get("payload") or {}
            if message.get("event") == "update" and payload.get("type") == "assistant":
                logger.info("Bland agent said: %s", payload.get("text", ""))
            elif message.get("event") != "mark":
                logger.info("Bland message: %s", raw[:300])
