"""Retell agent over Retell's native web call (WebRTC), run server-side with aiortc.

Retell's control channel reports only connected/ended, so turns come from the
agent's audio level (see turns.py).
"""

from __future__ import annotations

import asyncio
import contextlib
import fractions
import json
import logging
import os
import time

import av
import httpx
from aiortc import (
    RTCConfiguration,
    RTCIceServer,
    RTCPeerConnection,
    RTCSessionDescription,
)
from aiortc.mediastreams import MediaStreamError, MediaStreamTrack

from lemonslice_bridge.agent import AgentCallbacks, AgentError
from lemonslice_bridge.audio import AGENT_SAMPLE_RATE, BRIDGE_SAMPLE_RATE
from lemonslice_bridge.providers.turns import SpeechTurns

logger = logging.getLogger(__name__)
RETELL_API_URL = "https://api.retellai.com"

FRAME_SAMPLES = BRIDGE_SAMPLE_RATE // 50  # 20 ms


class _MicTrack(MediaStreamTrack):
    """Plays the browser's microphone PCM to Retell in real time, padding gaps with silence."""

    kind = "audio"

    def __init__(self) -> None:
        super().__init__()
        self._buffer = bytearray()
        self._pts = 0
        self._start: float | None = None

    def push(self, pcm16: bytes) -> None:
        self._buffer += pcm16
        # Never let a backlog build up: keep at most 200 ms.
        excess = len(self._buffer) - BRIDGE_SAMPLE_RATE * 2 // 5
        if excess > 0:
            del self._buffer[:excess]

    async def recv(self) -> av.AudioFrame:
        if self._start is None:
            self._start = time.monotonic()
        wait = self._start + self._pts / BRIDGE_SAMPLE_RATE - time.monotonic()
        if wait > 0:
            await asyncio.sleep(wait)

        size = FRAME_SAMPLES * 2
        chunk = bytes(self._buffer[:size]).ljust(size, b"\0")
        del self._buffer[:size]

        frame = av.AudioFrame(format="s16", layout="mono", samples=FRAME_SAMPLES)
        frame.planes[0].update(chunk)
        frame.sample_rate = BRIDGE_SAMPLE_RATE
        frame.pts = self._pts
        frame.time_base = fractions.Fraction(1, BRIDGE_SAMPLE_RATE)
        self._pts += FRAME_SAMPLES
        return frame


class RetellAgent:
    def __init__(self, callbacks: AgentCallbacks) -> None:
        self._callbacks = callbacks
        self._pc: RTCPeerConnection | None = None
        self._mic = _MicTrack()
        self._tasks: list[asyncio.Task] = []
        self._call_id = ""
        self._access_token = ""
        self._session_id = ""
        self._closed_reported = False

        self._resampler = av.AudioResampler(
            format="s16", layout="mono", rate=AGENT_SAMPLE_RATE
        )
        self._turns = SpeechTurns(callbacks)

    async def connect(self) -> None:
        async with httpx.AsyncClient(timeout=20) as client:
            response = await client.post(
                f"{RETELL_API_URL}/v3/create-web-call",
                headers={"Authorization": f"Bearer {os.environ['RETELL_API_KEY']}"},
                json={"agent_id": os.environ["RETELL_AGENT_ID"]},
            )
        if response.status_code >= 400:
            raise AgentError(
                f"Retell web call creation failed ({response.status_code}): {response.text}"
            )
        call = response.json()
        self._call_id, self._access_token = call["call_id"], call["access_token"]

        ice = [
            RTCIceServer(
                urls=s.get("urls"),
                username=s.get("username"),
                credential=s.get("credential"),
            )
            for s in call.get("ice_servers") or []
        ]
        pc = RTCPeerConnection(RTCConfiguration(iceServers=ice))
        self._pc = pc
        pc.addTrack(self._mic)
        control = pc.createDataChannel("control")
        control.on("message", self._on_control)
        pc.on("track", self._on_track)
        pc.on("connectionstatechange", self._on_connection_state)

        # aiortc gathers all candidates before setLocalDescription returns.
        await pc.setLocalDescription(await pc.createOffer())
        async with httpx.AsyncClient(timeout=20) as client:
            response = await client.post(
                self._sessions_url,
                headers={"Authorization": f"Bearer {self._access_token}"},
                json={"identity": "client", "sdp": pc.localDescription.sdp},
            )
        if response.status_code >= 400:
            raise AgentError(
                f"Retell signaling failed ({response.status_code}): {response.text}"
            )
        answer = response.json()
        self._session_id = answer["session_id"]
        await pc.setRemoteDescription(
            RTCSessionDescription(sdp=answer["sdp"], type="answer")
        )
        await self._callbacks.on_ready(self._call_id)

    @property
    def _sessions_url(self) -> str:
        return f"{RETELL_API_URL}/webrtc-proxy/{self._call_id}/v1/webrtc/sessions"

    async def send_user_audio(self, pcm16: bytes) -> None:
        self._mic.push(pcm16)
        self._turns.on_user_audio(pcm16)

    async def send_user_message(self, text: str) -> None:
        logger.info("Retell web calls take audio only; dropping the typed message")

    async def handle_browser_command(self, command: dict) -> None:
        pass

    async def aclose(self) -> None:
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        self._tasks.clear()
        if self._pc is not None:
            await self._pc.close()
            self._pc = None
        if self._session_id:
            with contextlib.suppress(Exception):
                async with httpx.AsyncClient(timeout=10) as client:
                    await client.delete(
                        f"{self._sessions_url}/{self._session_id}",
                        headers={"Authorization": f"Bearer {self._access_token}"},
                    )
            self._session_id = ""

    def _on_control(self, message: str) -> None:
        with contextlib.suppress(json.JSONDecodeError):
            event = json.loads(message)
            logger.info("Retell control: %s", event)
            if event.get("type") == "status" and event.get("state") in (
                "ended",
                "replaced",
            ):
                asyncio.ensure_future(self._report_closed(f"call {event['state']}"))

    async def _on_connection_state(self) -> None:
        if self._pc and self._pc.connectionState in ("failed", "closed"):
            await self._report_closed(f"connection {self._pc.connectionState}")

    async def _report_closed(self, reason: str) -> None:
        if not self._closed_reported:
            self._closed_reported = True
            await self._callbacks.on_closed(reason)

    def _on_track(self, track: MediaStreamTrack) -> None:
        if track.kind == "audio":
            self._tasks.append(
                asyncio.create_task(self._read_agent_audio(track), name="retell-audio")
            )

    async def _read_agent_audio(self, track: MediaStreamTrack) -> None:
        try:
            while True:
                frame = await track.recv()
                for out in self._resampler.resample(frame):
                    await self._turns.on_agent_audio(
                        bytes(out.planes[0])[: out.samples * 2]
                    )
        except MediaStreamError:
            await self._report_closed("agent audio ended")
