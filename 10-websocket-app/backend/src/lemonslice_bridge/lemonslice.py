"""LemonSlice session creation and WebSocket audio tunnel."""

from __future__ import annotations

import asyncio
import base64
import contextlib
import json
import logging
import os
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from urllib.parse import urljoin

import httpx
import websockets
from websockets.exceptions import ConnectionClosed

from lemonslice_bridge.agent import REAL_TIME_PROVIDERS, agent_provider
from lemonslice_bridge.audio import AGENT_SAMPLE_RATE, pcm16_duration_ms
from lemonslice_bridge.rooms import LiveKitRoom

logger = logging.getLogger(__name__)
LEMONSLICE_SESSIONS_URL = "https://lemonslice.com/api/liveai/sessions"
AGENT_IMAGE_URL = (
    "https://6ammc3n5zzf5ljnz.public.blob.vercel-storage.com/"
    "inf2-image-uploads/image_9d0f6-WhaKqLKTzfVHlfe5jXzHE8Rpi9peF4.jpg"
)


class LemonSliceError(RuntimeError):
    """A LemonSlice API or tunnel failure."""


@dataclass(frozen=True)
class LemonSliceSession:
    session_id: str
    websocket_address: str
    control_url: str


async def create_session(room: LiveKitRoom) -> LemonSliceSession:
    payload: dict[str, object] = {
        "transport_type": "websocket-livekit",
        "livekit_properties": {
            "livekit_url": room.url,
            "livekit_token": room.avatar_token,
        },
        "agent_image_url": AGENT_IMAGE_URL,
        # Must match the sampleRate of the audio frames the bridge sends.
        "audio_sample_rate": AGENT_SAMPLE_RATE,
    }
    if agent_provider() in REAL_TIME_PROVIDERS:
        # These platforms stream at exactly real time, so the avatar holds
        # 200 ms back to ride out network jitter instead of stuttering.
        payload["audio_buffer_size"] = 0.2

    async with httpx.AsyncClient(timeout=90.0) as client:
        try:
            response = await client.post(
                LEMONSLICE_SESSIONS_URL,
                headers={
                    "X-API-Key": os.environ["LEMONSLICE_API_KEY"],
                    "Content-Type": "application/json",
                },
                json=payload,
            )
        except httpx.HTTPError as exc:
            raise LemonSliceError(f"Could not reach the LemonSlice sessions API: {exc}") from exc

    if response.status_code >= 400:
        raise LemonSliceError(f"LemonSlice rejected the session: {_error_detail(response)}")

    try:
        data = response.json()
    except ValueError as exc:
        raise LemonSliceError("LemonSlice session response is not valid JSON") from exc
    websocket_address = data.get("websocket_address")
    if not websocket_address:
        raise LemonSliceError("LemonSlice session response is missing websocket_address")

    session_id = data.get("session_id", "")
    control_url = data.get("control_url")
    if control_url:
        control_url = urljoin(LEMONSLICE_SESSIONS_URL, control_url)
    elif session_id:
        control_url = f"{LEMONSLICE_SESSIONS_URL}/{session_id}/control"
    if data.get("edited_image_url"):
        logger.info(
            "LemonSlice session %s uses an edited avatar image: %s",
            session_id,
            data["edited_image_url"],
        )

    return LemonSliceSession(
        session_id=session_id,
        websocket_address=websocket_address,
        control_url=control_url or "",
    )


async def terminate_session(session: LemonSliceSession) -> None:
    """Ends a session through the control API, for when there is no tunnel to send terminate on."""
    if not session.control_url:
        logger.warning("Cannot terminate LemonSlice session %s: no control URL", session.session_id)
        return
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.post(
                session.control_url,
                headers={
                    "X-API-Key": os.environ["LEMONSLICE_API_KEY"],
                    "Content-Type": "application/json",
                },
                json={"event": "terminate"},
            )
    except (httpx.HTTPError, KeyError) as exc:
        logger.warning("Could not terminate LemonSlice session %s: %s", session.session_id, exc)
        return
    if response.status_code >= 400:
        # Expected when the session already ended, e.g. after its idle timeout.
        logger.info(
            "LemonSlice did not terminate session %s: %s",
            session.session_id,
            _error_detail(response),
        )
    else:
        logger.info("Terminated LemonSlice session %s", session.session_id)


def _error_detail(response: httpx.Response) -> str:
    try:
        body = response.json()
    except ValueError:
        return f"HTTP {response.status_code}: {response.text[:400]}"
    detail = body.get("detail") or body.get("error") or body
    return f"HTTP {response.status_code}: {detail}"


class LemonSliceTunnel:
    """Audio ingress to the avatar renderer."""

    def __init__(
        self,
        address: str,
        *,
        on_event: Callable[[dict], Awaitable[None]],
        on_message: Callable[[str, dict], None],
        on_closed: Callable[[str], Awaitable[None]],
    ) -> None:
        self._address = address
        self._on_event = on_event
        self._on_message = on_message
        self._on_closed = on_closed
        self._websocket: websockets.ClientConnection | None = None
        self._receive_task: asyncio.Task | None = None
        self._send_lock = asyncio.Lock()
        # Audio frames are reported to on_message as one summary per run
        # rather than one message per frame.
        self._unreported_frames = 0
        self._unreported_ms = 0.0
        self._unreported_rate = 0

    async def connect(self) -> None:
        try:
            self._websocket = await websockets.connect(self._address, max_size=None)
        except Exception as exc:  # noqa: BLE001
            raise LemonSliceError(f"Could not open the LemonSlice tunnel: {exc}") from exc
        self._receive_task = asyncio.create_task(self._receive_loop(), name="lemonslice-receive")

    async def send_audio(self, pcm16: bytes, sample_rate: int) -> bool:
        sent = await self._send(
            {
                "command": "audio",
                "audio": base64.b64encode(pcm16).decode("ascii"),
                "sampleRate": sample_rate,
                "encoding": "PCM16",
            },
            report=False,
        )
        if sent:
            self._unreported_frames += 1
            self._unreported_ms += pcm16_duration_ms(pcm16, sample_rate)
            self._unreported_rate = sample_rate
        return sent

    async def send_audio_end(self) -> bool:
        return await self._send({"command": "audio_end"})

    async def send_interrupt(self) -> bool:
        return await self._send({"command": "interrupt"})

    async def send_terminate(self) -> bool:
        """Returns False when the tunnel is already gone and nothing was sent."""
        return await self._send({"command": "terminate"})

    async def aclose(self) -> None:
        if self._receive_task:
            self._receive_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._receive_task
        self._receive_task = None
        if self._websocket:
            with contextlib.suppress(Exception):
                await self._websocket.close()
            self._websocket = None

    async def _send(self, message: dict, *, report: bool = True) -> bool:
        websocket = self._websocket
        if websocket is None:
            logger.debug("Dropping %s: tunnel is closed", message.get("command"))
            return False
        try:
            async with self._send_lock:
                await websocket.send(json.dumps(message))
        except Exception:
            logger.warning(
                "Failed to send %s to the LemonSlice tunnel",
                message.get("command"),
                exc_info=True,
            )
            return False
        if report:
            self._report_audio()
            self._on_message("out", message)
        return True

    def _report_audio(self) -> None:
        if not self._unreported_frames:
            return
        self._on_message(
            "out",
            {
                "command": "audio",
                "frames": self._unreported_frames,
                "duration_ms": round(self._unreported_ms),
                "sampleRate": self._unreported_rate,
                "encoding": "PCM16",
            },
        )
        self._unreported_frames = 0
        self._unreported_ms = 0.0

    async def _receive_loop(self) -> None:
        websocket = self._websocket
        if websocket is None:
            return
        reason = "closed"
        try:
            async for raw in websocket:
                if isinstance(raw, bytes):
                    continue
                try:
                    event = json.loads(raw)
                except json.JSONDecodeError:
                    logger.warning("Ignoring non-JSON tunnel message")
                    continue
                if isinstance(event, dict):
                    self._on_message("in", event)
                    await self._on_event(event)
        except asyncio.CancelledError:
            raise
        except ConnectionClosed as exc:
            reason = exc.reason or f"closed with code {exc.code}"
            logger.info("LemonSlice tunnel closed: %s", reason)
        except Exception as exc:  # noqa: BLE001 - reported to the browser
            reason = str(exc)
            logger.exception("LemonSlice tunnel receive loop failed")

        self._websocket = None
        with contextlib.suppress(Exception):
            await websocket.close()
        with contextlib.suppress(Exception):
            await self._on_closed(reason)

