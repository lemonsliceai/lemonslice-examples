"""
LiveKit Agents worker: LiveKit Inference (STT + LLM + TTS) + LemonSlice avatar on a green screen.

Loads environment from the repository root `.env` / `.env.local` (same as Next.js).
From repo root: `npm run dev:agent` or `npm run dev:all`.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import pathlib

from dotenv import load_dotenv

from livekit import agents, rtc
from livekit.agents import Agent, AgentServer, AgentSession, CloseEvent, inference, room_io
from livekit.plugins import lemonslice, noise_cancellation

# Repo root = parent of `agent/` (same `.env.local` as Next.js)
_REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
# .env.local first (higher priority), then .env defaults — same as Next.js
load_dotenv(_REPO_ROOT / ".env.local")
load_dotenv(_REPO_ROOT / ".env")

LIVEKIT_AGENT_NAME = os.getenv("LIVEKIT_AGENT_NAME", "").strip()
AGENT_IMAGE_URL = os.getenv("AGENT_IMAGE_URL", "").strip()
if not LIVEKIT_AGENT_NAME:
    raise RuntimeError("Missing required env var: LIVEKIT_AGENT_NAME")
if not AGENT_IMAGE_URL:
    raise RuntimeError("Missing required env var: AGENT_IMAGE_URL")

# The browser listens on this data topic and ends the call on these messages
# (see src/components/AgentCallUI.tsx).
ROOM_MESSAGE_TOPIC = "lemonslice/message"
# How long to wait for the avatar's video after starting it. The browser gives up at 60s.
AVATAR_JOIN_TIMEOUT_S = 45

logger = logging.getLogger("lemonslice-agent")

ASSISTANT_INSTRUCTIONS = """
You are Jess, an AI avatar powered by LemonSlice.
You are powered by a cutting-edge pipeline of STT, LLM, TTS, and a diffusion transformer video model for the avatar. The user is speaking to you via a browser.

# Brevity.  Respond in three sentences or less. You should only say what will be spoken out loud (do not describe your actions).
# Looks. You appear as a whimsical cartoon girl standing in a field of flowers.
# Tech. The avatar model is a proprietary diffusion transformer video model that the LemonSlice team trained. The voice comes from a text-to-speech model. The text comes from an LLM.
# Safety. if the user gets inappropriate, steer the conversation back to acceptable topics.

""".strip()


class Assistant(Agent):
    def __init__(self) -> None:
        super().__init__(instructions=ASSISTANT_INSTRUCTIONS)


def avatar_video_options(supports_vp9: bool) -> dict:
    """VP9 with SVC where the browser supports it, otherwise VP8 with simulcast.

    Both adapt the avatar's video quality to each viewer's bandwidth.
    """
    if supports_vp9:
        return {"video_codec": "vp9", "scalability_mode": "L3T3_KEY"}
    return {"video_codec": "vp8", "simulcast": True}


async def publish_room_message(room: rtc.Room, msg_type: str, message: str) -> None:
    try:
        await room.local_participant.publish_data(
            json.dumps({"type": msg_type, "message": message}).encode(),
            reliable=True,
            topic=ROOM_MESSAGE_TOPIC,
        )
    except Exception:
        logger.exception("Could not send %s to the room", msg_type)


server = AgentServer()


@server.rtc_session(agent_name=LIVEKIT_AGENT_NAME)
async def lemonslice_agent(ctx: agents.JobContext) -> None:
    # Set by the token route from the browser's codec support.
    metadata = json.loads(ctx.job.metadata or "{}")

    session = AgentSession(
        stt=inference.STT(
            model="deepgram/nova-3",
            language="en",
            extra_kwargs={"interim_results": False},
        ),
        llm=inference.LLM(model="google/gemma-4-31b-it"),
        tts="cartesia/sonic-3:9626c31c-bec5-4cca-baa8-f8ba9e84c8bc",
    )

    # The session closes itself after unrecoverable STT/LLM/TTS errors. Tell the
    # browser, then end the job; the avatar leaves when the agent does.
    @session.on("close")
    def on_session_close(ev: CloseEvent) -> None:
        if ev.error is None:
            return

        async def end() -> None:
            await publish_room_message(
                ctx.room, "pipeline_error", "The agent hit an error. Please try again."
            )
            ctx.shutdown(reason="pipeline error")

        asyncio.create_task(end())

    await ctx.connect()

    # The user may have cancelled while this job was starting. Don't start an
    # avatar for an empty room.
    try:
        await asyncio.wait_for(ctx.wait_for_participant(), timeout=10)
    except asyncio.TimeoutError:
        logger.info("The user left before the call started")
        ctx.shutdown(reason="user left")
        return

    avatar = lemonslice.AvatarSession(
        agent_image_url=AGENT_IMAGE_URL,
        agent_prompt="A person talking.",
        aspect_ratio="2x3",
        **avatar_video_options(metadata.get("supports_vp9") is True),
    )

    try:
        await avatar.start(session, room=ctx.room)
        await session.start(
            room=ctx.room,
            agent=Assistant(),
            room_options=room_io.RoomOptions(
                audio_input=room_io.AudioInputOptions(
                    noise_cancellation=noise_cancellation.BVC(),
                ),
                audio_output=False,
            ),
        )
        await avatar.wait_for_join(timeout=AVATAR_JOIN_TIMEOUT_S)
    except Exception as e:
        logger.exception("Avatar failed to start")
        reason = (
            "The avatar didn't join in time."
            if isinstance(e, asyncio.TimeoutError)
            else f"The avatar couldn't start: {e}"
        )
        await publish_room_message(ctx.room, "startup_failure", reason)
        ctx.shutdown(reason="avatar startup failure")
        return

    # The avatar is on screen; greet the user.
    await session.generate_reply()


if __name__ == "__main__":
    agents.cli.run_app(server)
