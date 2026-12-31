"""Pipes audio between the browser, a voice agent platform and LemonSlice."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import Callable
from dataclasses import dataclass
from enum import Enum

import httpx

from lemonslice_bridge.agent import AgentCallbacks, AgentError, VoiceAgent, create_agent
from lemonslice_bridge.audio import AGENT_SAMPLE_RATE, BRIDGE_SAMPLE_RATE
from lemonslice_bridge.lemonslice import (
    LemonSliceSession,
    LemonSliceTunnel,
    terminate_session,
)

logger = logging.getLogger(__name__)

# LemonSlice recommends 80-100 ms audio frames; platform chunks vary in size.
FRAME_BYTES = AGENT_SAMPLE_RATE * 2 // 10


class InterruptSource(str, Enum):
    AGENT = "agent"
    USER = "user"


@dataclass
class _AudioItem:
    pcm16: bytes
    epoch: int


@dataclass
class _EndOfResponseItem:
    epoch: int


Emit = Callable[[dict], None]


class AudioBridge:
    """Owns one voice agent conversation and one LemonSlice tunnel."""

    def __init__(self, session: LemonSliceSession, emit: Emit) -> None:
        self._session = session
        self._emit = emit

        self._queue: asyncio.Queue[_AudioItem | _EndOfResponseItem] = asyncio.Queue()
        self._sender_task: asyncio.Task | None = None
        # Held across the epoch check and the tunnel send, and across the
        # interrupt send, so stale audio can never follow an interrupt and
        # open a new LemonSlice turn that no audio_end will ever close.
        self._send_lock = asyncio.Lock()
        self._ended = asyncio.Event()

        self._agent: VoiceAgent | None = None
        self._tunnel: LemonSliceTunnel | None = None

        self._epoch = 0
        self._agent_responding = False
        self._discard_until_response_end = False
        self._response_open = False
        self._pending_playbacks = 0
        self._frame_buffer = bytearray()

    async def start(self) -> None:
        tunnel = LemonSliceTunnel(
            self._session.websocket_address,
            on_event=self._on_tunnel_event,
            on_message=self._on_tunnel_message,
            on_closed=self._on_tunnel_closed,
        )
        await tunnel.connect()
        self._tunnel = tunnel
        self._emit({"type": "tunnel_connected"})

        self._agent = create_agent(
            AgentCallbacks(
                on_ready=self._on_agent_ready,
                on_audio=self._on_agent_audio,
                on_interruption=self._on_agent_interruption,
                on_response_end=self._on_agent_response,
                on_user_transcript=self._on_user_transcript,
                on_closed=self._on_agent_closed,
                on_browser_event=self._emit,
            )
        )
        await self._agent.connect()

        self._sender_task = asyncio.create_task(self._sender_loop(), name="bridge-sender")

    async def wait_ended(self) -> None:
        """Returns once the agent or LemonSlice has closed its side of the call."""
        await self._ended.wait()

    async def aclose(self) -> None:
        if self._sender_task:
            self._sender_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._sender_task
            self._sender_task = None

        if self._agent:
            await self._agent.aclose()
            self._agent = None

        terminated = False
        if self._tunnel:
            terminated = await self._tunnel.send_terminate()
            await self._tunnel.aclose()
            self._tunnel = None
        if not terminated:
            # The tunnel never opened or is already gone, so terminate over
            # HTTP instead of leaving the session to bill until its idle timeout.
            await terminate_session(self._session)

    async def send_user_audio(self, pcm16: bytes) -> None:
        if self._agent is None:
            return
        try:
            await self._agent.send_user_audio(pcm16)
        except AgentError:
            logger.warning("Dropping microphone audio: the agent socket is unavailable")

    async def send_user_message(self, text: str) -> None:
        if self._agent is None:
            return
        try:
            await self._agent.send_user_message(text)
        except (AgentError, httpx.HTTPError) as exc:
            # Not retried: a timed-out request may still have reached the agent.
            logger.warning("Typed message failed: %s", exc)
            self._emit({"type": "error", "message": f"Message not delivered: {exc}"})

    async def handle_browser_command(self, command: dict) -> None:
        if self._agent is not None:
            await self._agent.handle_browser_command(command)

    async def interrupt(self, source: InterruptSource = InterruptSource.USER) -> None:
        await self._interrupt(source)

    async def _on_agent_ready(self, conversation_id: str) -> None:
        self._emit({"type": "conversation_ready", "conversation_id": conversation_id})

    async def _on_agent_audio(self, pcm16: bytes) -> None:
        self._agent_responding = True
        if self._discard_until_response_end:
            return
        self._queue.put_nowait(_AudioItem(pcm16=pcm16, epoch=self._epoch))

    async def _on_agent_response(self, text: str) -> None:
        self._agent_responding = False
        if self._discard_until_response_end:
            self._discard_until_response_end = False
            return
        # Everything queued ahead of this marker is the finished response's audio.
        self._queue.put_nowait(_EndOfResponseItem(epoch=self._epoch))
        if text:
            self._emit({"type": "agent_response", "text": text})

    async def _on_user_transcript(self, text: str) -> None:
        if text:
            self._emit({"type": "user_transcript", "text": text})

    async def _on_agent_interruption(self) -> None:
        self._agent_responding = False
        self._discard_until_response_end = False
        await self._interrupt(InterruptSource.AGENT)

    async def _on_agent_closed(self, reason: str) -> None:
        self._emit({"type": "agent_closed", "reason": reason})
        self._ended.set()

    async def _on_tunnel_event(self, event: dict) -> None:
        command = event.get("command")

        if command == "playback_finished":
            self._pending_playbacks = max(0, self._pending_playbacks - 1)
            self._emit(
                {
                    "type": "playback_finished",
                    "interrupted": bool(event.get("interrupted")),
                    "playback_position": event.get("playback_position"),
                }
            )
            if self._pending_playbacks == 0:
                self._emit({"type": "avatar_state", "speaking": False})

        else:
            logger.debug("Unhandled tunnel event: %s", command)

    async def _on_tunnel_closed(self, reason: str) -> None:
        self._emit({"type": "tunnel_closed", "reason": reason})
        self._ended.set()

    def _on_tunnel_message(self, direction: str, message: dict) -> None:
        self._emit(
            {
                "type": "tunnel_message",
                "direction": direction,
                "message": message,
            }
        )

    async def _interrupt(self, source: InterruptSource, *, event_id: int | None = None) -> None:
        self._epoch += 1
        if source is InterruptSource.USER and self._agent_responding:
            # The agent wasn't told to stop, so the rest of this response
            # would otherwise open a new avatar turn.
            self._discard_until_response_end = True
        dropped = self._drain_queue()

        async with self._send_lock:
            self._frame_buffer.clear()
            self._response_open = False
            # Once LemonSlice has reported playback_finished there is nothing
            # left rendering to cut off, so the interrupt would be a no-op.
            should_signal = self._pending_playbacks > 0
            if should_signal and self._tunnel is not None:
                await self._tunnel.send_interrupt()

        self._emit(
            {
                "type": "interrupted",
                "source": source.value,
                "event_id": event_id,
                "dropped_chunks": dropped,
                "signalled": should_signal,
            }
        )

    def _drain_queue(self) -> int:
        dropped = 0
        while True:
            try:
                item = self._queue.get_nowait()
            except asyncio.QueueEmpty:
                break
            self._queue.task_done()
            if isinstance(item, _AudioItem):
                dropped += 1
        return dropped

    async def _sender_loop(self) -> None:
        while True:
            item = await self._queue.get()
            try:
                await self._forward(item)
            except Exception:
                logger.exception("Failed to forward audio to the LemonSlice tunnel")
            finally:
                self._queue.task_done()

    async def _forward(self, item: _AudioItem | _EndOfResponseItem) -> None:
        async with self._send_lock:
            tunnel = self._tunnel
            if tunnel is None or item.epoch != self._epoch:
                return

            if isinstance(item, _AudioItem):
                self._frame_buffer += item.pcm16
                while len(self._frame_buffer) >= FRAME_BYTES:
                    if item.epoch != self._epoch:
                        return
                    frame = bytes(self._frame_buffer[:FRAME_BYTES])
                    del self._frame_buffer[:FRAME_BYTES]
                    await self._send_frame(tunnel, frame)
                return

            if self._frame_buffer:
                frame = bytes(self._frame_buffer)
                self._frame_buffer.clear()
                await self._send_frame(tunnel, frame)
            if not self._response_open:
                return
            self._response_open = False
            # audio_end commits the turn; without it LemonSlice may drop the
            # tail of the response.
            await tunnel.send_audio_end()
            self._emit({"type": "response_committed"})

    async def _send_frame(self, tunnel: LemonSliceTunnel, frame: bytes) -> None:
        if not self._response_open:
            self._response_open = True
            self._pending_playbacks += 1
            self._emit({"type": "avatar_state", "speaking": True})
        await tunnel.send_audio(frame, AGENT_SAMPLE_RATE)


__all__ = [
    "BRIDGE_SAMPLE_RATE",
    "AudioBridge",
    "InterruptSource",
]
