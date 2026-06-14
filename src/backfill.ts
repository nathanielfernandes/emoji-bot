import {
  ChannelType,
  Collection,
  type Client,
  type Guild,
  type GuildBasedChannel,
  type Message,
  type TextBasedChannel,
} from "discord.js";
import { stmt } from "./db";
import {
  backfillBatch,
  internReactionEmoji,
  pruneLeaderboard,
  type BackfillMessage,
} from "./stats";
import { type IsGuildEmoji } from "./emoji";
import { limited } from "./limiter";

const PAGE = 100;
const DONE = { running: 0, complete: 1, paused: 2 } as const;

const running = new Set<string>();
const stopping = new Set<string>();
const key = (guildId: string, channelId: string) => `${guildId}:${channelId}`;

// snowflakes encode creation time, so the cursor tells us how far back we've reached
const DISCORD_EPOCH = 1420070400000n;
const snowflakeMs = (id: bigint): number => Number((id >> 22n) + DISCORD_EPOCH);

type Live = {
  channelId: string;
  spanStart: number; // channel creation, the far end of the walk
  cursor: bigint | null; // oldest message reached so far
  processed: number;
};
const progress = new Map<string, Live>();

type FetchableChannel = TextBasedChannel & { messages: any; id: string };

function isFetchable(
  ch: GuildBasedChannel | null,
): ch is GuildBasedChannel & FetchableChannel {
  if (!ch) return false;
  return (
    ch.type === ChannelType.GuildText ||
    ch.type === ChannelType.GuildAnnouncement ||
    ch.isThread()
  );
}

function toBackfillMessage(
  m: Message,
  isGuildEmoji: IsGuildEmoji,
): BackfillMessage {
  const reactions: BackfillMessage["reactions"] = [];
  for (const r of m.reactions.cache.values()) {
    const ref = internReactionEmoji(r.emoji, isGuildEmoji);
    if (ref !== null) reactions.push({ ref, count: r.count });
  }
  return {
    id: BigInt(m.id),
    authorId: BigInt(m.author.id),
    authorBot: m.author.bot,
    channelId: BigInt(m.channelId),
    content: m.content,
    reactions,
  };
}

// walk a channel backward from its resume cursor until exhausted or stopped
export async function backfillChannel(
  guild: Guild,
  channel: GuildBasedChannel,
): Promise<number> {
  if (!isFetchable(channel)) return 0;
  const id = key(guild.id, channel.id);
  if (running.has(id)) return 0;

  const guildId = BigInt(guild.id);
  const channelId = BigInt(channel.id);
  const prog = stmt.progressGet.get(guildId, channelId);
  if (prog?.done === BigInt(DONE.complete)) return 0;

  running.add(id);
  stopping.delete(id);
  progress.set(id, {
    channelId: channel.id,
    spanStart: snowflakeMs(channelId),
    cursor: prog?.last_message_id ?? null,
    processed: 0,
  });
  // mark in-progress synchronously, so an abrupt shutdown leaves a resumable marker
  stmt.progressSet.run(
    guildId,
    channelId,
    prog?.last_message_id ?? null,
    DONE.running,
  );

  const isGuildEmoji: IsGuildEmoji = (eid) =>
    guild.emojis.cache.has(String(eid));
  let before = prog?.last_message_id ? String(prog.last_message_id) : undefined;
  let processed = 0;
  try {
    for (;;) {
      const batch = (await limited(() =>
        channel.messages.fetch({ limit: PAGE, before }),
      )) as Collection<string, Message>;

      const messages = batch.map((m) => toBackfillMessage(m, isGuildEmoji));
      const oldest = messages.at(-1)?.id ?? (before ? BigInt(before) : null);
      const exhausted = batch.size < PAGE;
      const paused = stopping.has(id);
      const done = exhausted
        ? DONE.complete
        : paused
          ? DONE.paused
          : DONE.running;

      backfillBatch(guildId, channelId, messages, oldest, done, isGuildEmoji);
      processed += messages.length;
      const live = progress.get(id);
      if (live) {
        live.processed = processed;
        live.cursor = oldest;
      }
      if (exhausted || paused) break;
      before = String(oldest);
    }
    pruneLeaderboard(guildId);
  } finally {
    running.delete(id);
    stopping.delete(id);
    progress.delete(id);
  }
  return processed;
}

// signal in-flight backfills to pause after their current batch
export function stopBackfills(): number {
  for (const id of running) stopping.add(id);
  return running.size;
}

// resume channels left in-progress by a prior shutdown
export async function resumeBackfills(client: Client): Promise<void> {
  const byGuild = new Map<string, string[]>();
  for (const { guild_id, channel_id } of stmt.pendingBackfills.all()) {
    const g = String(guild_id);
    (byGuild.get(g) ?? byGuild.set(g, []).get(g)!).push(String(channel_id));
  }

  await Promise.all(
    [...byGuild].map(async ([guildId, channelIds]) => {
      const guild = await client.guilds.fetch(guildId).catch(() => null);
      if (!guild) return;
      await guild.channels.fetch();
      await Promise.all(
        channelIds.map((cid) => {
          const ch = guild.channels.cache.get(cid);
          return ch ? backfillChannel(guild, ch) : Promise.resolve(0);
        }),
      );
    }),
  );
}

export const isBackfilling = (): boolean => running.size > 0;

export type ChannelProgress = {
  channelId: string;
  processed: number;
  reachedMs: number | null; // creation time of the oldest message reached
  createdMs: number; // channel creation, the far end of the walk
};

// message density isn't uniform, so report concrete dates instead of a guessed eta
export const backfillStatus = (): ChannelProgress[] =>
  [...progress.values()].map((live) => ({
    channelId: live.channelId,
    processed: live.processed,
    reachedMs: live.cursor ? snowflakeMs(live.cursor) : null,
    createdMs: live.spanStart,
  }));
