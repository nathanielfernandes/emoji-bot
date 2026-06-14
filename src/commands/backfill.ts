import { backfillChannel, backfillStatus, stopBackfills } from "../backfill";
import type { Command } from "./types";

export const backfill: Command = {
  name: "backfill",
  describe: "index past messages in this channel (subcommands: status, stop)",
  async run({ guild, channel, args, reply }) {
    switch (args[0]?.toLowerCase()) {
      case "status": {
        const { channels, processed } = backfillStatus();
        await reply(
          channels === 0
            ? "no backfill running"
            : `backfilling ${channels} channel(s), ${processed} messages so far`,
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
