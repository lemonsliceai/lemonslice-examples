import asyncio
import json
import logging
import os
from typing import Any

from dotenv import load_dotenv

from livekit import rtc
from livekit.agents import (
    Agent,
    AgentServer,
    AgentSession,
    CloseEvent,
    JobContext,
    TurnHandlingOptions,
    cli,
    inference,
)
from livekit.plugins import lemonslice

logger = logging.getLogger("zoom-avatar")
logger.setLevel(logging.INFO)

load_dotenv()

AGENT_NAME = "zoom-bot"
REQUIRED_ENV_VARS = (
    "LIVEKIT_URL",
    "LIVEKIT_API_KEY",
    "LIVEKIT_API_SECRET",
    "LEMONSLICE_API_KEY",
    "LEMONSLICE_IMAGE_URL",
)
LEMONSLICE_MESSAGE_TOPIC = "lemonslice/message"
AVATAR_JOIN_TIMEOUT_S = 60

server = AgentServer()


def _parse_metadata(raw: str | None) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        meta = json.loads(raw)
    except json.JSONDecodeError as e:
        raise ValueError(f"job metadata is not valid JSON ({e})") from None
    if not isinstance(meta, dict):
        raise ValueError("job metadata must be a JSON object")
    return meta


def _parse_bool(value: Any, *, name: str, default: bool) -> bool:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, str) and value.strip().lower() in ("true", "1", "yes"):
        return True
    if isinstance(value, str) and value.strip().lower() in ("false", "0", "no"):
        return False
    raise ValueError(f"{name} must be true or false, got {value!r}")


async def _publish_lemonslice_message(room: rtc.Room, msg_type: str, message: str) -> None:
    payload = json.dumps({"type": msg_type, "message": message}).encode("utf-8")
    try:
        await room.local_participant.publish_data(
            payload, reliable=True, topic=LEMONSLICE_MESSAGE_TOPIC
        )
    except Exception:
        logger.warning("failed to publish %s message", msg_type, exc_info=True)


def _end_job(ctx: JobContext, reason: str) -> None:
    # The job leaves the room before shutdown callbacks run, so AvatarSession.aclose can't
    # remove the avatar; deleting the room removes it.
    async def _delete_room() -> None:
        await ctx.delete_room()

    ctx.add_shutdown_callback(_delete_room)
    ctx.shutdown(reason=reason)


@server.rtc_session(agent_name=AGENT_NAME)
async def entrypoint(ctx: JobContext):
    try:
        missing = [name for name in REQUIRED_ENV_VARS if not os.getenv(name)]
        if missing:
            raise ValueError(f"missing environment variables: {', '.join(missing)}")
        meta = _parse_metadata(ctx.job.metadata)
        meeting_url = meta.get("meeting_url")
        if not isinstance(meeting_url, str) or not meeting_url.strip():
            raise ValueError('job metadata must include "meeting_url"')
        listen_to_meeting_chat = _parse_bool(
            meta.get("listen_to_meeting_chat"), name="listen_to_meeting_chat", default=True
        )
    except ValueError as e:
        logger.error("invalid configuration: %s", e)
        ctx.shutdown(reason=f"invalid configuration: {e}")
        return

    await ctx.connect()

    session = AgentSession(
        stt=inference.STT(
            model="deepgram/nova-3",
            language="en",
            extra_kwargs={"interim_results": False},
        ),
        llm=inference.LLM(model="google/gemma-4-31b-it"),
        tts="cartesia/sonic-3:9626c31c-bec5-4cca-baa8-f8ba9e84c8bc",
        turn_handling=TurnHandlingOptions(
            interruption={
                "resume_false_interruption": False,
            },
        ),
    )
    avatar = lemonslice.AvatarSession(
        agent_image_url=os.environ["LEMONSLICE_IMAGE_URL"],
        # Recommended. Adapts video quality to each viewer's bandwidth
        simulcast=True,
    )

    ending = False

    async def fail(msg_type: str, message: str, reason: str) -> None:
        nonlocal ending
        if ending:
            return
        ending = True
        logger.error("%s: %s", msg_type, reason)
        await _publish_lemonslice_message(ctx.room, msg_type, message)
        _end_job(ctx, reason)

    # The session closes itself once STT/LLM/TTS errors are unrecoverable
    # (after its own retries). Tell the client, then end the job.
    @session.on("close")
    def _on_close(ev: CloseEvent) -> None:
        if ev.error is None:
            return
        asyncio.create_task(
            fail(
                "pipeline_error",
                "The agent hit an unrecoverable error and left the meeting.",
                f"unrecoverable pipeline error: {ev.error}",
            )
        )

    try:
        await avatar.start(session, room=ctx.room)
        await avatar.join_meeting(
            meeting_url.strip(),
            bot_name=meta.get("bot_name") or "My Bot",
            listen_to_meeting_chat=listen_to_meeting_chat,
        )
    except Exception as e:
        logger.exception("LemonSlice avatar failed to start or join the meeting")
        await fail(
            "startup_failure",
            "The avatar couldn't start or join the meeting.",
            f"avatar start failed: {e}",
        )
        return

    agent = Agent(
        instructions="You are a helpful assistant in a video meeting. Keep responses concise and natural for spoken conversation.",
    )

    await session.start(
        agent=agent,
        room=ctx.room,
        room_options=avatar.room_options(),
    )

    try:
        await avatar.wait_for_join(timeout=AVATAR_JOIN_TIMEOUT_S)
    except asyncio.TimeoutError:
        await fail(
            "startup_failure",
            "The avatar didn't join in time.",
            f"avatar did not join within {AVATAR_JOIN_TIMEOUT_S}s",
        )
        return

    session.generate_reply(instructions="Introduce yourself and offer to help.")


if __name__ == "__main__":
    cli.run_app(server)
