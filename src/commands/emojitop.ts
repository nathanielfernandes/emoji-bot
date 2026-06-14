import { EmbedBuilder } from "discord.js";
import { db } from "../db";
import { parseContent, type IsGuildEmoji } from "../emoji";
import type { Command } from "./types";

const EMBED_COLOR = 0x5865f2;

const query = db.query<
  { user_id: bigint; msg_count: bigint; rxn_count: bigint },
  [bigint, bigint]
>(
  `SELECT user_id, msg_count, rxn_count FROM user_emoji_stat
   WHERE guild_id = ?1 AND emoji_id = ?2
   ORDER BY (msg_count + rxn_count) DESC LIMIT 15`,
);

export const emojitop: Command = {
  name: "emojitop",
  describe: "top users of a given emoji (usage: emojitop <emoji>)",
  async run({ guild, args, reply }) {
    const isGuildEmoji: IsGuildEmoji = (id) =>
      guild.emojis.cache.has(String(id));
    const ref = parseContent(args.join(" "), isGuildEmoji)[0];
    if (ref === undefined) return void reply("give me an emoji to look up");

    const rows = query.all(BigInt(guild.id), ref);
    if (rows.length === 0) return void reply(`no usage data for ${args[0]} yet`);

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle(`Top users of ${args[0]}`)
      .setDescription(
        rows
          .map(
            (r, i) =>
              `${i + 1}. <@${r.user_id}> — **${r.msg_count + r.rxn_count}** \`m ${r.msg_count}\` \`r ${r.rxn_count}\``,
          )
          .join("\n"),
      );

    await reply({ embeds: [embed] });
  },
};
