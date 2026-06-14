import { commandList, PREFIX } from "./index";
import type { Command } from "./types";

export const help: Command = {
  name: "help",
  describe: "list available commands",
  async run({ reply }) {
    await reply(
      commandList.map((c) => `${PREFIX}${c.name} — ${c.describe}`).join("\n"),
    );
  },
};
