"""The interface every voice platform adapter implements, and the factory that picks one."""

from __future__ import annotations

import os
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Protocol


class AgentError(RuntimeError):
    """A voice platform API or WebSocket failure."""


@dataclass
class AgentCallbacks:
    on_ready: Callable[[str], Awaitable[None]]
    # 24 kHz mono PCM16 of the agent's speech (AGENT_SAMPLE_RATE).
    on_audio: Callable[[bytes], Awaitable[None]]
    # The user talked over the agent: drop queued audio and cut the avatar off.
    on_interruption: Callable[[], Awaitable[None]]
    # The agent finished a response; everything sent before this belongs to it.
    on_response_end: Callable[[str], Awaitable[None]]
    on_user_transcript: Callable[[str], Awaitable[None]]
    on_closed: Callable[[str], Awaitable[None]]
    # Provider-specific events for the browser's debug log.
    on_browser_event: Callable[[dict], None] = lambda _event: None


class VoiceAgent(Protocol):
    async def connect(self) -> None: ...
    async def send_user_audio(self, pcm16: bytes) -> None: ...
    async def send_user_message(self, text: str) -> None: ...
    async def handle_browser_command(self, command: dict) -> None: ...
    async def aclose(self) -> None: ...


# Display name, and whether the platform accepts typed user messages.
PROVIDERS = {
    "elevenlabs": ("ElevenLabs", True),
    "vapi": ("Vapi", True),
    "retell": ("Retell", False),
    "bland": ("Bland", False),
}


# Platforms that stream the agent's voice at real time rather than ahead of it.
REAL_TIME_PROVIDERS = {"vapi", "retell", "bland"}


def agent_provider() -> str:
    return os.environ.get("AGENT_PROVIDER", "elevenlabs").strip().lower()


def create_agent(callbacks: AgentCallbacks) -> VoiceAgent:
    provider = agent_provider()
    if provider == "elevenlabs":
        from lemonslice_bridge.providers.elevenlabs import ElevenLabsAgent

        return ElevenLabsAgent(callbacks)
    if provider == "vapi":
        from lemonslice_bridge.providers.vapi import VapiAgent

        return VapiAgent(callbacks)
    if provider == "retell":
        from lemonslice_bridge.providers.retell import RetellAgent

        return RetellAgent(callbacks)
    if provider == "bland":
        from lemonslice_bridge.providers.bland import BlandAgent

        return BlandAgent(callbacks)
    raise AgentError(f"Unknown AGENT_PROVIDER {provider!r}")
