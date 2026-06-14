import { EmbedBuilder } from "discord.js";
import { db } from "../db";
import type { Command } from "./types";

const EMBED_COLOR = 0x5865f2;

const query = db.query<
  { message_id: bigint; channel_id: bigint; total: bigint },
  [bigint]
>(
  `SELECT message_id, channel_id, total FROM message_rxn
   WHERE guild_id = ?1 ORDER BY total DESC LIMIT 10`,
);

export const topmsg: Command = {
  name: "topmsg",
  describe: "most-reacted messages in this server",
  async run({ guild, reply }) {
    const rows = query.all(BigInt(guild.id));
    if (rows.length === 0) return void reply("no reacted messages yet");

    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle("Most-reacted messages")
      .setDescription(
        rows
          .map(
            (r, i) =>
              `${i + 1}. **${r.total}** reactions — [jump](https://discord.com/channels/${guild.id}/${r.channel_id}/${r.message_id})`,
          )
          .join("\n"),
      );

    await reply({ embeds: [embed] });
  },
};
