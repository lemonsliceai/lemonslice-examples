import asyncio
import os

import aiohttp
from pipecat.audio.vad.silero import SileroVADAnalyzer
from pipecat.frames.frames import LLMRunFrame
from pipecat.pipeline.pipeline import Pipeline
from pipecat.pipeline.worker import PipelineWorker
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.processors.aggregators.llm_response_universal import (
    LLMContextAggregatorPair,
    LLMUserAggregatorParams,
)
from pipecat.services.cartesia.tts import CartesiaTTSService
from pipecat.services.openai.llm import OpenAILLMService
from pipecat.services.speechmatics.stt import SpeechmaticsSTTService
from pipecat.transports.lemonslice.transport import (
    LemonSliceNewSessionRequest,
    LemonSliceTransport,
)
from pipecat.workers.runner import WorkerRunner

INSTRUCTIONS = "You are a friendly assistant. Keep replies short."


async def main():
    async with aiohttp.ClientSession() as session:
        transport = LemonSliceTransport(
            bot_name="Pipecat",
            api_key=os.getenv("LEMONSLICE_API_KEY"),
            session=session,
            session_request=LemonSliceNewSessionRequest(
                agent_image_url="https://example.com/avatar.jpg",
            ),
        )
        stt = SpeechmaticsSTTService(api_key=os.getenv("SPEECHMATICS_API_KEY"))
        llm = OpenAILLMService(
            api_key=os.getenv("OPENAI_API_KEY"),
            settings=OpenAILLMService.Settings(model="gpt-5.4-mini", system_instruction=INSTRUCTIONS),
        )
        tts = CartesiaTTSService(
            api_key=os.getenv("CARTESIA_API_KEY"),
            settings=CartesiaTTSService.Settings(voice="9626c31c-bec5-4cca-baa8-f8ba9e84c8bc"),
        )

        context = LLMContext()
        user, assistant = LLMContextAggregatorPair(
            context, user_params=LLMUserAggregatorParams(vad_analyzer=SileroVADAnalyzer())
        )
        worker = PipelineWorker(Pipeline([transport.input(), stt, user, llm, tts, transport.output(), assistant]))

        @transport.event_handler("on_avatar_connected")
        async def on_avatar_connected(transport, participant):
            context.add_message({"role": "developer", "content": "Greet the user in one short sentence."})
            await worker.queue_frames([LLMRunFrame()])

        await WorkerRunner().run(worker)


if __name__ == "__main__":
    asyncio.run(main())
