import { type JobContext, ServerOptions, cli, defineAgent, voice } from '@livekit/agents';
import * as google from '@livekit/agents-plugin-google';
import * as lemonslice from '@livekit/agents-plugin-lemonslice';
import { fileURLToPath } from 'node:url';

export default defineAgent({
  entry: async (ctx: JobContext) => {
    await ctx.connect();

    const session = new voice.AgentSession({
      llm: new google.realtime.RealtimeModel(),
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
