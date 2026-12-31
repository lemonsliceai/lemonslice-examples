"""HTTP and WebSocket API for the audio bridge."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import uuid
from collections import deque
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect

from lemonslice_bridge.agent import PROVIDERS, AgentError, agent_provider
from lemonslice_bridge.audio import BRIDGE_SAMPLE_RATE
from lemonslice_bridge.bridge import AudioBridge, InterruptSource
from lemonslice_bridge.lemonslice import (
    LemonSliceError,
    LemonSliceSession,
    create_session,
    terminate_session,
)
from lemonslice_bridge.rooms import create_livekit_room

EXAMPLE_ROOT = Path(__file__).resolve().parents[3]
load_dotenv(EXAMPLE_ROOT / ".env.local")
load_dotenv(EXAMPLE_ROOT / ".env")

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)-8s %(name)s: %(message)s",
)
logger = logging.getLogger("lemonslice_bridge.server")

# An unclaimed session would otherwise idle (and bill) until LemonSlice's own
# idle timeout, so terminate it once the browser has had a fair chance to connect.
SESSION_CLAIM_TIMEOUT_SECONDS = 60
MAX_QUEUED_BROWSER_EVENTS = 256


@dataclass
class PendingSession:
    session: LemonSliceSession
    expiry: asyncio.TimerHandle


_pending: dict[str, PendingSession] = {}
_background_tasks: set[asyncio.Task] = set()


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    yield
    pending = list(_pending)
    await asyncio.gather(*(_release(bridge_id, "unclaimed at shutdown") for bridge_id in pending))


app = FastAPI(title="Voice agent x LemonSlice avatar bridge", lifespan=lifespan)


@app.post("/api/session")
async def create_bridge_session() -> dict:
    try:
        room = create_livekit_room()
        session = await create_session(room)
    except KeyError as exc:
        raise HTTPException(
            status_code=500, detail=f"Missing environment variable {exc.args[0]}"
        ) from exc
    except LemonSliceError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    bridge_id = uuid.uuid4().hex
    expiry = asyncio.get_running_loop().call_later(
        SESSION_CLAIM_TIMEOUT_SECONDS, _release_in_background, bridge_id, "unclaimed"
    )
    _pending[bridge_id] = PendingSession(session=session, expiry=expiry)
    logger.info(
        "Session %s ready (LemonSlice %s, LiveKit room %s)",
        bridge_id,
        session.session_id,
        room.name,
    )

    provider = agent_provider()
    name, text_input = PROVIDERS.get(provider, (provider, False))
    return {
        "bridge_id": bridge_id,
        "livekit_url": room.url,
        "livekit_token": room.viewer_token,
        "room": room.name,
        "sample_rate": BRIDGE_SAMPLE_RATE,
        "provider": provider,
        "provider_name": name,
        "text_input": text_input,
    }


@app.delete("/api/session/{bridge_id}", status_code=204, response_model=None)
async def release_bridge_session(bridge_id: str) -> None:
    """Terminates a session the browser gave up on before connecting to it."""
    await _release(bridge_id, "released")


def _claim(bridge_id: str) -> LemonSliceSession | None:
    pending = _pending.pop(bridge_id, None)
    if pending is None:
        return None
    pending.expiry.cancel()
    return pending.session


async def _release(bridge_id: str, why: str) -> None:
    session = _claim(bridge_id)
    if session is None:
        return
    logger.info("Terminating %s session %s", why, bridge_id)
    await terminate_session(session)


def _release_in_background(bridge_id: str, why: str) -> None:
    task = asyncio.create_task(_release(bridge_id, why))
    _background_tasks.add(task)
    task.add_done_callback(_background_tasks.discard)


class BrowserEvents:
    """Queues events for the browser so a slow or backgrounded tab never stalls
    the audio path that emits them."""

    def __init__(self, websocket: WebSocket) -> None:
        self._websocket = websocket
        self._events: deque[dict] = deque()
        self._wakeup = asyncio.Event()
        self._drained = asyncio.Event()
        self._drained.set()
        self._task = asyncio.create_task(self._run(), name="browser-events")

    def emit(self, event: dict) -> None:
        if len(self._events) >= MAX_QUEUED_BROWSER_EVENTS:
            self._drop_one()
        self._events.append(event)
        self._drained.clear()
        self._wakeup.set()

    async def aclose(self, timeout: float = 2.0) -> None:
        """Flushes queued events, such as why the call ended, then stops."""
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(self._drained.wait(), timeout)
        self._task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await self._task

    def _drop_one(self) -> None:
        # Tunnel traffic only feeds the debug log; lifecycle events must survive.
        for index, event in enumerate(self._events):
            if event.get("type") == "tunnel_message":
                del self._events[index]
                return
        self._events.popleft()

    async def _run(self) -> None:
        while True:
            await self._wakeup.wait()
            self._wakeup.clear()
            while self._events:
                await _send(self._websocket, self._events.popleft())
            self._drained.set()


@app.websocket("/api/bridge/{bridge_id}")
async def bridge_socket(websocket: WebSocket, bridge_id: str) -> None:
    await websocket.accept()

    session = _claim(bridge_id)
    if session is None:
        await _send(websocket, {"type": "error", "message": "Unknown or already-claimed session"})
        await websocket.close(code=4404)
        return

    events = BrowserEvents(websocket)
    bridge = AudioBridge(session, events.emit)
    close_code = 1000

    try:
        try:
            await bridge.start()
        except KeyError as exc:
            message = f"Missing environment variable {exc.args[0]}"
            logger.warning("Session %s failed to start: %s", bridge_id, message)
            events.emit({"type": "error", "message": message})
            close_code = 1011
            return
        except (AgentError, LemonSliceError, httpx.HTTPError) as exc:
            logger.warning("Session %s failed to start: %s", bridge_id, exc)
            events.emit({"type": "error", "message": str(exc)})
            close_code = 1011
            return

        events.emit({"type": "bridge_ready", "sample_rate": BRIDGE_SAMPLE_RATE})
        await _run_until_closed(websocket, bridge, bridge_id)
    finally:
        await bridge.aclose()
        await events.aclose()
        with contextlib.suppress(Exception):
            await websocket.close(code=close_code)
        logger.info("Session %s closed", bridge_id)


async def _run_until_closed(websocket: WebSocket, bridge: AudioBridge, bridge_id: str) -> None:
    """Runs until the browser disconnects or the agent or LemonSlice ends the call."""
    receive = asyncio.create_task(_receive_loop(websocket, bridge))
    ended = asyncio.create_task(bridge.wait_ended())
    try:
        done, _ = await asyncio.wait({receive, ended}, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for task in (receive, ended):
            task.cancel()
        await asyncio.gather(receive, ended, return_exceptions=True)

    if receive not in done:
        logger.info("Session %s: the agent or avatar ended the call", bridge_id)
        return
    error = receive.exception()
    if isinstance(error, WebSocketDisconnect):
        logger.info("Session %s: browser disconnected", bridge_id)
    elif error is not None:
        logger.error("Session %s failed", bridge_id, exc_info=error)


async def _receive_loop(websocket: WebSocket, bridge: AudioBridge) -> None:
    while True:
        message = await websocket.receive()

        if message.get("type") == "websocket.disconnect":
            raise WebSocketDisconnect(message.get("code", 1000))

        payload = message.get("bytes")
        if payload:
            await bridge.send_user_audio(payload)
            continue

        text = message.get("text")
        if not text:
            continue

        try:
            command = json.loads(text)
        except json.JSONDecodeError:
            continue
        if isinstance(command, dict):
            await _handle_command(command, bridge)


async def _handle_command(command: dict, bridge: AudioBridge) -> None:
    kind = command.get("type")

    if kind == "interrupt":
        await bridge.interrupt(InterruptSource.USER)
    elif kind == "user_message":
        text = str(command.get("text", "")).strip()
        if text:
            await bridge.send_user_message(text)
    else:
        await bridge.handle_browser_command(command)


async def _send(websocket: WebSocket, event: dict) -> None:
    with contextlib.suppress(Exception):
        await websocket.send_text(json.dumps(event))
