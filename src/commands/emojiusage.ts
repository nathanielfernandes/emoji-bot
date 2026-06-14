import { EmbedBuilder } from "discord.js";
import { db } from "../db";
import type { Command, CommandContext } from "./types";

const EMBED_COLOR = 0x5865f2;

// stats for every custom emoji interned for this guild, keyed by discord snowflake
const statQuery = db.query<
  { discord_id: bigint; msg_count: bigint; rxn_count: bigint },
  [bigint]
>(
  `SELECT e.discord_id, s.msg_count, s.rxn_count
   FROM emoji_stat s JOIN emoji e ON e.id = s.emoji_id
   WHERE s.guild_id = ?1 AND e.kind = 1 AND e.discord_id IS NOT NULL`,
);

type Usage = {
  render: string;
  name: string;
  msg: bigint;
  rxn: bigint;
  total: bigint;
};

// discord caps a single embed description at 4096 chars; stay well under
const PAGE_BUDGET = 3800;

const paginate = (lines: string[]): string[] => {
  const pages: string[] = [];
  let buf = "";
  for (const line of lines) {
    if (buf.length + line.length + 1 > PAGE_BUDGET) {
      pages.push(buf);
      buf = "";
    }
    buf += (buf ? "\n" : "") + line;
  }
  if (buf) pages.push(buf);
  return pages;
};

export const emojiusage: Command = {
  name: "emojiusage",
  aliases: ["pruneemoji"],
  describe: "all server custom emojis by usage, least-used first (prune list)",
  async run(ctx: CommandContext) {
    const guildId = BigInt(ctx.guild.id);

    const stats = new Map<bigint, { msg: bigint; rxn: bigint }>();
    for (const row of statQuery.all(guildId))
      stats.set(row.discord_id, { msg: row.msg_count, rxn: row.rxn_count });

    // source the full set from the guild itself so unused emojis still appear
    const usages: Usage[] = ctx.guild.emojis.cache.map((emoji) => {
      const s = stats.get(BigInt(emoji.id)) ?? { msg: 0n, rxn: 0n };
      return {
        render: emoji.toString(),
        name: emoji.name ?? String(emoji.id),
        msg: s.msg,
        rxn: s.rxn,
        total: s.msg + s.rxn,
      };
    });

    if (usages.length === 0)
      return void ctx.reply(`${ctx.guild.name} has no custom emojis`);

    // least-used first: those are the prune candidates
    usages.sort((a, b) => Number(b.total - a.total));

    const lines = usages.map(
      (u, i) =>
        `${i + 1}. ${u.render} \`:${u.name}:\` — **${u.total}** \`m ${u.msg}\` \`r ${u.rxn}\``,
    );
    const pages = paginate(lines);

    for (let i = 0; i < pages.length; i++) {
      const embed = new EmbedBuilder()
        .setColor(EMBED_COLOR)
        .setDescription(pages[i]!);
      if (i === 0)
        embed.setTitle(
          `Emoji usage in ${ctx.guild.name} (${usages.length}, least used first)`,
        );
      if (pages.length > 1)
        embed.setFooter({ text: `page ${i + 1}/${pages.length}` });

      if (i === 0) await ctx.reply({ embeds: [embed] });
      else await ctx.channel.send({ embeds: [embed] });
    }
  },
};
