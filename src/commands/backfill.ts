import {
  backfillChannel,
  backfillStatus,
  stopBackfills,
  type ChannelProgress,
} from "../backfill";
import type { Command } from "./types";

// discord timestamp markup: <t:seconds:R> renders in each reader's own timezone
const ts = (ms: number, style: "R" | "D"): string =>
  `<t:${Math.floor(ms / 1000)}:${style}>`;

const fmtLine = (p: ChannelProgress): string => {
  const reached =
    p.reachedMs === null
      ? "starting"
      : `back to ${ts(p.reachedMs, "D")} (${ts(p.reachedMs, "R")})`;
  return `<#${p.channelId}>: ${p.processed} messages, ${reached} · channel created ${ts(p.createdMs, "R")}`;
};

export const backfill: Command = {
  name: "backfill",
  describe: "index past messages in this channel (subcommands: status, stop)",
  async run({ guild, channel, args, reply }) {
    switch (args[0]?.toLowerCase()) {
      case "status": {
        const live = backfillStatus();
        await reply(
          live.length === 0
            ? "no backfill running"
            : `backfilling ${live.length} channel(s):\n${live.map(fmtLine).join("\n")}`,
        );
        return;
      }
      case "stop": {
        const n = stopBackfills();
        await reply(n ? `pausing ${n} channel backfill(s)` : "nothing to stop");
        return;
      }
      default: {
        await reply("backfilling this channel");
        const n = await backfillChannel(guild, channel);
        await reply(`indexed ${n} messages in this channel`);
      }
    }
  },
};
