import { type JobContext, ServerOptions, cli, defineAgent, voice } from '@livekit/agents';
import * as baseten from '@livekit/agents-plugin-baseten';
import * as cartesia from '@livekit/agents-plugin-cartesia';
import * as deepgram from '@livekit/agents-plugin-deepgram';
import * as lemonslice from '@livekit/agents-plugin-lemonslice';
import * as silero from '@livekit/agents-plugin-silero';
import { fileURLToPath } from 'node:url';

export default defineAgent({
  entry: async (ctx: JobContext) => {
    await ctx.connect();

    const session = new voice.AgentSession({
      stt: new deepgram.STT({ model: 'nova-3' }),
      llm: new baseten.LLM({ model: 'openai/gpt-oss-120b' }),
      tts: new cartesia.TTS(),
      vad: await silero.VAD.load(),
    });

    const avatar = new lemonslice.AvatarSession({
      // Publicly accessible image URL for the avatar
      agentImageUrl: 'https://example.com/avatar.jpg',
      // Prompt to guide the avatar's demeanor while speaking
      agentPrompt: 'a person talking',
    });

    // Start the avatar and wait for it to join
    await avatar.start(session, ctx.room);

    // Start your agent session with the user
    await session.start({
      room: ctx.room,
      agent: new voice.Agent({ instructions: 'You are a friendly assistant.' }),
    });
    session.generateReply({ instructions: 'Greet the user in one short sentence.' });
  },
});

cli.runApp(new ServerOptions({ agent: fileURLToPath(import.meta.url) }));
