import type {
  Guild,
  GuildTextBasedChannel,
  Message,
  MessageReplyOptions,
} from "discord.js";

export interface CommandContext {
  message: Message<true>;
  guild: Guild;
  channel: GuildTextBasedChannel;
  args: string[];
  reply: (content: string | MessageReplyOptions) => Promise<unknown>;
}

export interface Command {
  name: string;
  describe: string;
  aliases?: string[];
  run: (ctx: CommandContext) => Promise<void>;
}
