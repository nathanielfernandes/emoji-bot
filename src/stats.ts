import { db, stmt } from "./db";
import {
  internCustom,
  internUnicode,
  parseContent,
  type EmojiRef,
  type IsGuildEmoji,
} from "./emoji";

const LEADERBOARD_BUFFER = Number(process.env.LEADERBOARD_BUFFER ?? 500);

export type ReactionEmoji = {
  id: string | null;
  name: string | null;
  animated: boolean | null;
};

export function internReactionEmoji(
  emoji: ReactionEmoji,
  isGuildEmoji: IsGuildEmoji,
): EmojiRef | null {
  if (emoji.id) {
    const id = BigInt(emoji.id);
    return internCustom(
      id,
      emoji.name ?? "",
      !!emoji.animated,
      !isGuildEmoji(id),
    );
  }
  if (emoji.name) return internUnicode(emoji.name);
  return null;
}

// collapse occurrences to per-emoji counts
const tally = (refs: EmojiRef[]): Map<EmojiRef, number> => {
  const counts = new Map<EmojiRef, number>();
  for (const ref of refs) counts.set(ref, (counts.get(ref) ?? 0) + 1);
  return counts;
};

const writeContent = (
  guildId: bigint,
  channelId: bigint,
  userId: bigint,
  refs: EmojiRef[],
) => {
  for (const [ref, n] of tally(refs)) {
    stmt.bumpEmojiMsg.run(guildId, ref, n);
    stmt.bumpChannelMsg.run(guildId, channelId, ref, n);
    stmt.bumpUserMsg.run(guildId, userId, ref, n);
  }
};

const writeContentTxn = db.transaction(writeContent);

export function recordMessage(
  guildId: bigint,
  channelId: bigint,
  userId: bigint,
  content: string,
  isGuildEmoji: IsGuildEmoji,
): void {
  const refs = parseContent(content, isGuildEmoji);
  if (refs.length > 0) writeContentTxn(guildId, channelId, userId, refs);
}

export const recordReactionAdd = db.transaction(
  (
    guildId: bigint,
    userId: bigint,
    channelId: bigint,
    messageId: bigint,
    authorId: bigint,
    ref: EmojiRef,
  ) => {
    stmt.bumpEmojiRxn.run(guildId, ref, 1);
    stmt.bumpChannelRxn.run(guildId, channelId, ref, 1);
    stmt.bumpUserRxn.run(guildId, userId, ref);
    stmt.bumpMessageRxn.run(messageId, guildId, channelId, authorId, 1);
  },
);

export interface BackfillMessage {
  id: bigint;
  authorId: bigint;
  authorBot: boolean;
  channelId: bigint;
  content: string;
  reactions: Array<{ ref: EmojiRef; count: number }>;
}

// page + cursor commit atomically, so a crash never double-counts
export const backfillBatch = db.transaction(
  (
    guildId: bigint,
    channelId: bigint,
    messages: BackfillMessage[],
    cursor: bigint | null,
    done: number,
    isGuildEmoji: IsGuildEmoji,
  ) => {
    for (const msg of messages) {
      if (msg.authorBot) continue;

      writeContent(
        guildId,
        msg.channelId,
        msg.authorId,
        parseContent(msg.content, isGuildEmoji),
      );

      let total = 0;
      for (const { ref, count } of msg.reactions) {
        stmt.bumpEmojiRxn.run(guildId, ref, count);
        stmt.bumpChannelRxn.run(guildId, msg.channelId, ref, count);
        total += count;
      }
      if (total > 0)
        stmt.bumpMessageRxn.run(
          msg.id,
          guildId,
          msg.channelId,
          msg.authorId,
          total,
        );
    }
    stmt.progressSet.run(guildId, channelId, cursor, done);
  },
);

const pruneStmt = db.query<null, [bigint, number]>(
  `DELETE FROM message_rxn
   WHERE guild_id = ?1 AND message_id NOT IN (
     SELECT message_id FROM message_rxn WHERE guild_id = ?1 ORDER BY total DESC LIMIT ?2
   )`,
);

export const pruneLeaderboard = (guildId: bigint): void =>
  void pruneStmt.run(guildId, LEADERBOARD_BUFFER);
