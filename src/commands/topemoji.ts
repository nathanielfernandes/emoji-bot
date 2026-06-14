import { EmbedBuilder, type Guild, type User } from "discord.js";
import { db } from "../db";
import type { Command, CommandContext } from "./types";

type EmojiRow = {
  kind: bigint;
  ukey: string | null;
  name: string | null;
  discord_id: bigint | null;
  animated: bigint;
  msg_count: bigint;
  rxn_count: bigint;
};

const project = `e.kind, e.ukey, e.name, e.discord_id, e.animated, s.msg_count, s.rxn_count`;
const order = `ORDER BY (s.msg_count + s.rxn_count) DESC LIMIT 50`;

const serverQuery = db.query<EmojiRow, [bigint]>(
  `SELECT ${project} FROM emoji_stat s JOIN emoji e ON e.id = s.emoji_id
   WHERE s.guild_id = ?1 ${order}`,
);
const channelQuery = db.query<EmojiRow, [bigint, bigint]>(
  `SELECT ${project} FROM channel_emoji_stat s JOIN emoji e ON e.id = s.emoji_id
   WHERE s.guild_id = ?1 AND s.channel_id = ?2 ${order}`,
);
const userQuery = db.query<EmojiRow, [bigint, bigint]>(
  `SELECT ${project} FROM user_emoji_stat s JOIN emoji e ON e.id = s.emoji_id
   WHERE s.guild_id = ?1 AND s.user_id = ?2 ${order}`,
);

const TOP = 15;
const EXTERNAL_CAP = 15;

const total = (row: EmojiRow): bigint => row.msg_count + row.rxn_count;

// a custom emoji renders only if it lives in the requesting guild; unicode always does
const displayable = (row: EmojiRow, guild: Guild): boolean =>
  row.kind === 0n || guild.emojis.cache.has(String(row.discord_id));

const render = (row: EmojiRow): string =>
  row.kind === 0n
    ? (row.ukey ?? "?")
    : `<${row.animated ? "a" : ""}:${row.name}:${row.discord_id}>`;

const scope = (ctx: CommandContext): { rows: EmojiRow[]; label: string } => {
  const guildId = BigInt(ctx.guild.id);
  const arg = ctx.args[0]?.toLowerCase();

  if (arg === "here")
    return {
      rows: channelQuery.all(guildId, BigInt(ctx.channel.id)),
      label: `#${ctx.channel.name}`,
    };

  const target: User | undefined =
    ctx.message.mentions.users.first() ??
    (arg === "me" ? ctx.message.author : undefined);
  if (target)
    return {
      rows: userQuery.all(guildId, BigInt(target.id)),
      label: target.username,
    };

  return { rows: serverQuery.all(guildId), label: ctx.guild.name };
};

const EMBED_COLOR = 0x5865f2;

const rankLine = (row: EmojiRow, i: number): string =>
  `${i + 1}. ${render(row)} — **${total(row)}** \`m ${row.msg_count}\` \`r ${row.rxn_count}\``;

export const topemoji: Command = {
  name: "topemoji",
  describe: "most-used emojis (scope: here, me, @user)",
  async run(ctx) {
    const { rows, label } = scope(ctx);
    if (rows.length === 0)
      return void ctx.reply(`no emoji data for ${label} yet`);

    const shown = rows.filter((r) => displayable(r, ctx.guild)).slice(0, TOP);
    const external = rows
      .filter((r) => !displayable(r, ctx.guild))
      .slice(0, EXTERNAL_CAP);

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle(`Top emojis in ${label}`)
      .setDescription(
        shown.length > 0
          ? shown.map(rankLine).join("\n")
          : "no displayable emojis",
      );

    if (external.length > 0)
      embed.addFields({
        name: "external",
        value: external.map((r) => `\`:${r.name}:\` ${total(r)}`).join("  "),
      });

    await ctx.reply({ embeds: [embed] });
  },
};
