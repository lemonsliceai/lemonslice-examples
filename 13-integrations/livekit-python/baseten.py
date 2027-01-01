from livekit import agents
from livekit.agents import Agent, AgentSession
from livekit.plugins import baseten, cartesia, deepgram, lemonslice, silero

async def entrypoint(ctx: agents.JobContext):
    await ctx.connect()

    session = AgentSession(
        stt=deepgram.STT(model="nova-3"),
        llm=baseten.LLM(model="openai/gpt-oss-120b"),
        tts=cartesia.TTS(),
        vad=silero.VAD.load(),
    )

    avatar = lemonslice.AvatarSession(
        # Publicly accessible image URL for the avatar
        agent_image_url="https://example.com/avatar.jpg",
        # Prompt to guide the avatar's demeanor while speaking
        agent_prompt="a person talking",
    )

    # Start the avatar and wait for it to join
    await avatar.start(session, room=ctx.room)

    # Start your agent session with the user
    await session.start(room=ctx.room, agent=Agent(instructions="You are a friendly assistant."))
    await session.generate_reply(instructions="Greet the user in one short sentence.")

if __name__ == "__main__":
    agents.cli.run_app(agents.WorkerOptions(entrypoint_fnc=entrypoint))
