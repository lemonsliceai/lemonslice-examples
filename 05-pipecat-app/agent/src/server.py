from __future__ import annotations

import asyncio
import os
import pathlib
import uuid
from dataclasses import dataclass
from typing import Any

import aiohttp
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from loguru import logger
from pydantic import BaseModel
from pipecat.audio.vad.silero import SileroVADAnalyzer
from pipecat.frames.frames import ErrorFrame, LLMRunFrame
from pipecat.pipeline.pipeline import Pipeline
from pipecat.pipeline.worker import PipelineParams, PipelineWorker, ProcessorUnusablePolicy
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.processors.aggregators.llm_response_universal import (
    LLMContextAggregatorPair,
    LLMUserAggregatorParams,
)
from pipecat.services.deepgram.stt import DeepgramSTTService
from pipecat.services.cartesia.tts import CartesiaTTSService
from pipecat.services.openai.llm import OpenAILLMService
from pipecat.transports.lemonslice.transport import (
    LemonSliceNewSessionRequest,
    LemonSliceParams,
    LemonSliceTransport,
)
from pipecat.workers.runner import WorkerRunner

# Project root is two levels above this file: 05-pipecat-app/
_REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
# .env.local first (higher priority), then .env defaults — same as Next.js
load_dotenv(_REPO_ROOT / ".env.local")
load_dotenv(_REPO_ROOT / ".env")

app = FastAPI(title="LemonSlice Pipecat Session API")

AGENT_IMAGE_URL = "https://6ammc3n5zzf5ljnz.public.blob.vercel-storage.com/inf2-image-uploads/image_9d0f6-WhaKqLKTzfVHlfe5jXzHE8Rpi9peF4.jpg"

# The avatar plays back audio at the rate it is sent, so the session request, the
# pipeline output and the TTS must all agree.
AUDIO_OUT_SAMPLE_RATE = 24000

OPENAI_MODEL = "gpt-5.6-luna"
CARTESIA_VOICE_ID = "9626c31c-bec5-4cca-baa8-f8ba9e84c8bc"

# Covers creating the LemonSlice session and joining the Daily room. Pipecat gives
# up on its own after ~20 s of setup plus ~20 s of start.
SESSION_START_TIMEOUT_SECS = 45


@dataclass
class Session:
    id: str
    worker: PipelineWorker
    runner_task: asyncio.Task[None]
    context: LLMContext


class SessionRequest(BaseModel):
    daily_room_url: str
    daily_token: str


class MessageRequest(BaseModel):
    session_id: str
    message: str


_sessions: dict[str, Session] = {}


def _required_env(name: str) -> str:
    value = os.getenv(name)
    if not value:
        raise RuntimeError(f"Missing required env var: {name}")
    return value


async def _run_session(
    session_id: str, runner: WorkerRunner, http_session: aiohttp.ClientSession
) -> None:
    try:
        await runner.run()
    except Exception:
        logger.exception(f"[{session_id}] Pipeline crashed")
    finally:
        _sessions.pop(session_id, None)
        await http_session.close()
        logger.info(f"[{session_id}] Session ended and cleaned up")


async def _stop_session(session: Session) -> None:
    await session.worker.cancel(reason="session stopped")
    try:
        await session.runner_task
    except asyncio.CancelledError:
        pass


async def _create_session(request: SessionRequest) -> Session:
    lemonslice_api_key = _required_env("LEMONSLICE_API_KEY")
    deepgram_api_key = _required_env("DEEPGRAM_API_KEY")
    openai_api_key = _required_env("OPENAI_API_KEY")
    cartesia_api_key = _required_env("CARTESIA_API_KEY")

    session_id = uuid.uuid4().hex
    http_session = aiohttp.ClientSession()
    try:
        transport = LemonSliceTransport(
            bot_name="Pipecat",
            api_key=lemonslice_api_key,
            session=http_session,
            session_request=LemonSliceNewSessionRequest(
                agent_image_url=AGENT_IMAGE_URL,
                idle_timeout=60,
                audio_sample_rate=AUDIO_OUT_SAMPLE_RATE,
                daily_room_url=request.daily_room_url,
                daily_token=request.daily_token,
            ),
            params=LemonSliceParams(
                audio_in_enabled=True,
                audio_out_enabled=True,
                microphone_out_enabled=False,
            ),
        )

        stt = DeepgramSTTService(api_key=deepgram_api_key)
        llm = OpenAILLMService(
            api_key=openai_api_key,
            settings=OpenAILLMService.Settings(
                model=OPENAI_MODEL,
                system_instruction=(
                    "You are a helpful assistant in a voice conversation. "
                    "Keep answers brief and natural for spoken delivery."
                ),
                extra={"reasoning_effort": "none"},
            ),
        )
        tts = CartesiaTTSService(
            api_key=cartesia_api_key,
            sample_rate=AUDIO_OUT_SAMPLE_RATE,
            settings=CartesiaTTSService.Settings(voice=CARTESIA_VOICE_ID),
        )

        context = LLMContext()
        user_aggregator, assistant_aggregator = LLMContextAggregatorPair(
            context,
            user_params=LLMUserAggregatorParams(vad_analyzer=SileroVADAnalyzer()),
        )

        pipeline = Pipeline(
            [
                transport.input(),
                stt,
                user_aggregator,
                llm,
                tts,
                transport.output(),
                assistant_aggregator,
            ]
        )

        worker = PipelineWorker(
            pipeline,
            params=PipelineParams(
                audio_in_sample_rate=16000,
                audio_out_sample_rate=AUDIO_OUT_SAMPLE_RATE,
                enable_metrics=True,
                enable_usage_metrics=True,
            ),
            # A failed setup (e.g. the LemonSlice session couldn't be created) would
            # otherwise leave a pipeline running with no avatar.
            processor_unusable_policy=ProcessorUnusablePolicy.CANCEL,
        )

        runner = WorkerRunner(handle_sigint=False)
        await runner.add_workers(worker)
    except Exception:
        await http_session.close()
        raise

    loop = asyncio.get_running_loop()
    # Resolves to None once the pipeline has started, or to the setup error.
    started: asyncio.Future[str | None] = loop.create_future()

    @worker.event_handler("on_pipeline_started")
    async def on_pipeline_started(worker: PipelineWorker, frame: Any):
        if not started.done():
            started.set_result(None)

    @worker.event_handler("on_pipeline_error")
    async def on_pipeline_error(worker: PipelineWorker, frame: ErrorFrame):
        unusable = frame.processor is not None and not frame.processor.is_usable
        if not (frame.fatal or unusable):
            return
        logger.error(f"[{session_id}] Session failed: {frame.error}")
        if not started.done():
            started.set_result(frame.error)

    @transport.event_handler("on_client_connected")
    async def on_client_connected(transport: LemonSliceTransport, participant: Any):
        logger.info(f"[{session_id}] Client connected: {participant.get('id')}")

    @transport.event_handler("on_client_disconnected")
    async def on_client_disconnected(transport: LemonSliceTransport, participant: Any):
        logger.info(f"[{session_id}] Client disconnected: {participant.get('id')}")
        await worker.cancel(reason="client disconnected")

    @transport.event_handler("on_avatar_connected")
    async def on_avatar_connected(transport: LemonSliceTransport, participant: Any):
        logger.info(f"[{session_id}] Avatar connected: {participant.get('id')}")
        context.add_message(
            {"role": "developer", "content": "Start by greeting the user and ask how you can help."}
        )
        await worker.queue_frames([LLMRunFrame()])

    @transport.event_handler("on_avatar_disconnected")
    async def on_avatar_disconnected(
        transport: LemonSliceTransport, participant: Any, reason: str
    ):
        logger.info(f"[{session_id}] Avatar disconnected: {reason}")
        await worker.cancel(reason="avatar disconnected")

    runner_task = asyncio.create_task(_run_session(session_id, runner, http_session))
    session = Session(id=session_id, worker=worker, runner_task=runner_task, context=context)
    _sessions[session_id] = session

    # Wait for the LemonSlice session to exist and the bot to join the room, so a
    # setup failure reaches the caller instead of leaving the user ringing.
    done, _ = await asyncio.wait(
        {started, runner_task},
        timeout=SESSION_START_TIMEOUT_SECS,
        return_when=asyncio.FIRST_COMPLETED,
    )
    if started in done and started.result() is None:
        logger.info(f"[{session_id}] Session started")
        return session

    if started.done():
        error = started.result()
    elif runner_task in done:
        error = "Pipeline ended before it started"
    else:
        error = f"Session did not start within {SESSION_START_TIMEOUT_SECS} s"
    logger.error(f"[{session_id}] Failed to start session: {error}")
    await _stop_session(session)
    raise RuntimeError(error)


@app.get("/healthz")
async def healthcheck():
    return {"ok": True, "active_sessions": len(_sessions)}


@app.post("/session")
async def create_session(request: SessionRequest):
    try:
        session = await _create_session(request)
    except Exception as exc:
        logger.exception("Failed creating Pipecat session")
        raise HTTPException(status_code=502, detail=f"Failed creating session: {exc}") from exc
    return {"session_id": session.id, "room_url": request.daily_room_url}


@app.delete("/session/{session_id}")
async def stop_session(session_id: str):
    session = _sessions.get(session_id)
    if session is None:
        return {"stopped": False}
    await _stop_session(session)
    return {"stopped": True}


@app.post("/message")
async def send_message(request: MessageRequest):
    session = _sessions.get(request.session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Session not found or already ended")

    text = request.message.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Message cannot be empty")

    session.context.add_message({"role": "user", "content": text})
    await session.worker.queue_frames([LLMRunFrame()])
    return {"queued": True}
