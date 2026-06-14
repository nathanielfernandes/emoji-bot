import type { Message } from "discord.js";
import type { Command, CommandContext } from "./types";
import { backfill } from "./backfill";
import { topemoji } from "./topemoji";
import { topmsg } from "./topmsg";
import { emojitop } from "./emojitop";
import { emojiusage } from "./emojiusage";
import { help } from "./help";

export const PREFIX = "$";

// register a command by adding it here
export const commandList: Command[] = [help, backfill, topemoji, topmsg, emojitop, emojiusage];

const registry = new Map<string, Command>();
for (const command of commandList) {
  for (const name of [command.name, ...(command.aliases ?? [])])
    registry.set(name, command);
}

export async function handleCommand(message: Message): Promise<void> {
  if (!message.inGuild() || !message.content.startsWith(PREFIX)) return;
  const [name, ...args] = message.content
    .slice(PREFIX.length)
    .trim()
    .split(/\s+/);
  const command = registry.get(name?.toLowerCase() ?? "");
  if (!command) return;

  const ctx: CommandContext = {
    message,
    guild: message.guild,
    channel: message.channel,
    args,
    reply: (content) => message.reply(content),
  };
  await command.run(ctx);
}
