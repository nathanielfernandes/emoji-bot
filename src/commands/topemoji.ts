import { EmbedBuilder, type Guild, type User } from "discord.js";
import { db } from "../db";
import type { Command, CommandContext } from "./types";

type EmojiRow = {
  emoji_id: bigint;
  kind: bigint;
  ukey: string | null;
  name: string | null;
  discord_id: bigint | null;
  animated: bigint;
  msg_count: bigint;
  rxn_count: bigint;
};

const project = `s.emoji_id, e.kind, e.ukey, e.name, e.discord_id, e.animated, s.msg_count, s.rxn_count`;

const topUserQuery = db.query<{ user_id: bigint }, [bigint, bigint]>(
  `SELECT user_id FROM user_emoji_stat WHERE guild_id = ?1 AND emoji_id = ?2
   ORDER BY (msg_count + rxn_count) DESC LIMIT 1`,
);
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

// re-add the variation selector we stripped when interning, so text-default emoji (e.g. ☹) render in color
const displayUnicode = (key: string): string =>
  [...key].length === 1 ? key + "️" : key;

const render = (row: EmojiRow): string =>
  row.kind === 0n
    ? displayUnicode(row.ukey ?? "?")
    : `<${row.animated ? "a" : ""}:${row.name}:${row.discord_id}>`;

// topUser is shown only when the scope isn't already a single user
type Scope = { rows: EmojiRow[]; label: string; topUser: boolean };

const scope = (ctx: CommandContext): Scope => {
  const guildId = BigInt(ctx.guild.id);
  const arg = ctx.args[0]?.toLowerCase();

  if (arg === "here")
    return {
      rows: channelQuery.all(guildId, BigInt(ctx.channel.id)),
      label: `#${ctx.channel.name}`,
      topUser: true,
    };

  const target: User | undefined =
    ctx.message.mentions.users.first() ??
    (arg === "me" ? ctx.message.author : undefined);
  if (target)
    return {
      rows: userQuery.all(guildId, BigInt(target.id)),
      label: target.username,
      topUser: false,
    };

  return { rows: serverQuery.all(guildId), label: ctx.guild.name, topUser: true };
};

const EMBED_COLOR = 0x5865f2;

const rankLine = (row: EmojiRow, i: number, guildId: bigint, topUser: boolean): string => {
  const base = `${i + 1}. ${render(row)} — **${total(row)}** \`m ${row.msg_count}\` \`r ${row.rxn_count}\``;
  if (!topUser) return base;
  const top = topUserQuery.get(guildId, row.emoji_id);
  return top ? `${base} · <@${top.user_id}>` : base;
};

export const topemoji: Command = {
  name: "topemoji",
  describe: "most-used emojis (scope: here, me, @user)",
  async run(ctx) {
    const { rows, label, topUser } = scope(ctx);
    if (rows.length === 0)
      return void ctx.reply(`no emoji data for ${label} yet`);

    const guildId = BigInt(ctx.guild.id);
    const shown = rows.filter((r) => displayable(r, ctx.guild)).slice(0, TOP);
    const external = rows
      .filter((r) => !displayable(r, ctx.guild))
      .slice(0, EXTERNAL_CAP);

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle(`Top emojis in ${label}`)
      .setDescription(
        shown.length > 0
          ? shown.map((r, i) => rankLine(r, i, guildId, topUser)).join("\n")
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
