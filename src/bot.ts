import { Client, Events, GatewayIntentBits, Partials } from "discord.js";
import { handleCommand } from "./commands";
import { internReactionEmoji, recordMessage, recordReactionAdd } from "./stats";
import { resumeBackfills } from "./backfill";
import { type IsGuildEmoji } from "./emoji";

const bot = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions,
  ],
  partials: [Partials.Message, Partials.Reaction, Partials.User],
});

const guildEmojis =
  (emojis: { cache: { has: (id: string) => boolean } }): IsGuildEmoji =>
  (id) =>
    emojis.cache.has(String(id));

bot.once(Events.ClientReady, (c) => {
  console.log(`ready, logged in as ${c.user.tag}`);
  resumeBackfills(c).catch((err) => console.error("resume error:", err));
});

bot.on(Events.MessageCreate, async (message) => {
  if (message.author.bot || !message.inGuild()) return;
  recordMessage(
    BigInt(message.guildId),
    BigInt(message.channelId),
    BigInt(message.author.id),
    message.content,
    guildEmojis(message.guild.emojis),
  );
  await handleCommand(message).catch((err) =>
    console.error("command error:", err),
  );
});

bot.on(Events.MessageReactionAdd, async (reaction, user) => {
  try {
    if (user.bot) return;
    if (reaction.partial) reaction = await reaction.fetch();
    const msg = reaction.message.partial
      ? await reaction.message.fetch()
      : reaction.message;
    const { guild, author } = msg;
    if (!guild || !author || author.bot) return;

    const ref = internReactionEmoji(reaction.emoji, guildEmojis(guild.emojis));
    if (ref === null) return;

    recordReactionAdd(
      BigInt(guild.id),
      BigInt(user.id),
      BigInt(msg.channelId),
      BigInt(msg.id),
      BigInt(author.id),
      ref,
    );
  } catch (err) {
    console.error("reaction error:", err);
  }
});

bot.login(process.env.DISCORD_TOKEN);
