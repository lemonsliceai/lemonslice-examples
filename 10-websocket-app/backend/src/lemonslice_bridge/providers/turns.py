"""Finds agent turns in a continuous real-time audio stream that comes with no turn events.

A response ends after a stretch of silence. It counts as interrupted when the
user was already talking as the agent went quiet.
"""

from __future__ import annotations

import array
import asyncio
import math
import time

from lemonslice_bridge.agent import AgentCallbacks
from lemonslice_bridge.audio import AGENT_SAMPLE_RATE

FRAME_SAMPLES = AGENT_SAMPLE_RATE // 50  # 20 ms
FRAME_BYTES = FRAME_SAMPLES * 2
FRAME_SECONDS = FRAME_SAMPLES / AGENT_SAMPLE_RATE
SPEECH_RMS = 500  # PCM16 level that counts as speech
# Bland pauses up to ~0.7 s between sentences; a shorter wait splits one reply in two.
END_OF_TURN_SECONDS = 1.0
END_OF_TURN_SAMPLES = int(END_OF_TURN_SECONDS * AGENT_SAMPLE_RATE)
# A mic pause this long starts a new user utterance.
USER_PAUSE_SECONDS = 0.5
# Keep 100 ms before speech starts so the first syllable isn't clipped.
PREROLL_FRAMES = 5


def rms(pcm16: bytes) -> float:
    samples = array.array("h", pcm16[: len(pcm16) - len(pcm16) % 2])
    if not samples:
        return 0.0
    return math.sqrt(sum(s * s for s in samples) / len(samples))


class SpeechTurns:
    def __init__(self, callbacks: AgentCallbacks) -> None:
        self._callbacks = callbacks
        self._pending = bytearray()
        self._preroll: list[bytes] = []
        self._agent_speaking = False
        self._last_agent_speech = 0.0
        # Samples, not wall time: a buffered burst must end turns where a paced stream does.
        self._quiet_samples = 0
        # When each agent frame would play if the stream were paced, so a burst
        # is judged on the same timeline as user audio.
        self._agent_clock = 0.0
        self._user_speech_started: float | None = None
        self._last_user_speech = 0.0

    def on_user_audio(self, pcm16: bytes) -> None:
        if rms(pcm16) < SPEECH_RMS:
            return
        now = time.monotonic()
        if (
            self._user_speech_started is None
            or now - self._last_user_speech > USER_PAUSE_SECONDS
        ):
            self._user_speech_started = now
        self._last_user_speech = now

    async def on_agent_audio(self, pcm16: bytes) -> None:
        self._pending += pcm16
        while len(self._pending) >= FRAME_BYTES:
            frame = bytes(self._pending[:FRAME_BYTES])
            del self._pending[:FRAME_BYTES]
            self._agent_clock = max(self._agent_clock, time.monotonic())
            await self._on_frame(frame, self._agent_clock)
            self._agent_clock += FRAME_SECONDS

    async def _on_frame(self, frame: bytes, now: float) -> None:
        loud = rms(frame) >= SPEECH_RMS

        if not self._agent_speaking:
            self._preroll = (self._preroll + [frame])[-PREROLL_FRAMES:]
            if not loud:
                return
            self._agent_speaking = True
            self._last_agent_speech = now
            self._quiet_samples = 0
            for chunk in self._preroll:
                await self._callbacks.on_audio(chunk)
            self._preroll = []
            return

        await self._callbacks.on_audio(frame)
        if loud:
            self._last_agent_speech = now
            self._quiet_samples = 0
            return
        self._quiet_samples += FRAME_SAMPLES
        if self._quiet_samples < END_OF_TURN_SAMPLES:
            return

        self._agent_speaking = False
        # A burst ran ahead of real time: let user audio catch up before judging.
        ahead = now - time.monotonic()
        if ahead > 0:
            await asyncio.sleep(ahead)
        user_cut_in = (
            self._user_speech_started is not None
            and self._user_speech_started <= self._last_agent_speech + 0.1
            and self._last_user_speech >= self._last_agent_speech
        )
        if user_cut_in:
            await self._callbacks.on_interruption()
        else:
            await self._callbacks.on_response_end("")
