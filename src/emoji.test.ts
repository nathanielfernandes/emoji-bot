import { test, expect } from "bun:test";
import { db } from "./db";
import { parseContent } from "./emoji";
import { recordMessage, backfillBatch, pruneLeaderboard } from "./stats";

const GUILD = 111n;
const USER = 222n;
const CHANNEL = 333n;
const noGuildEmoji = () => false;
const yesGuildEmoji = (id: bigint) => id === 999n;

test("counts every unicode occurrence", () => {
  const refs = parseContent("😂😂😂 hi", noGuildEmoji);
  expect(refs.length).toBe(3);
  expect(new Set(refs).size).toBe(1); // same interned id
});

test("normalizes skin tone + variation selector to one base", () => {
  const a = parseContent("👍", noGuildEmoji);
  const b = parseContent("👍🏽", noGuildEmoji);
  const c = parseContent("👍️", noGuildEmoji); // with FE0F
  expect(a[0]).toBe(b[0]!);
  expect(a[0]).toBe(c[0]!);
});

test("keeps ZWJ sequences distinct from base", () => {
  const family = parseContent("👨‍👩‍👧", noGuildEmoji);
  const man = parseContent("👨", noGuildEmoji);
  expect(family[0]).not.toBe(man[0]!);
});

test("custom emoji external flag depends on guild membership", () => {
  parseContent("<:foo:999>", yesGuildEmoji); // internal
  parseContent("<:bar:1000>", yesGuildEmoji); // external
  const rows = db
    .query<
      { discord_id: bigint; is_external: bigint },
      []
    >("SELECT discord_id, is_external FROM emoji WHERE kind=1 ORDER BY discord_id")
    .all();
  const map = new Map(rows.map((r) => [r.discord_id, r.is_external]));
  expect(map.get(999n)).toBe(0n);
  expect(map.get(1000n)).toBe(1n);
});

test("recordMessage upserts aggregate + per-channel + per-user msg counts", () => {
  recordMessage(GUILD, CHANNEL, USER, "🎉🎉", noGuildEmoji);
  recordMessage(GUILD, CHANNEL, USER, "🎉", noGuildEmoji);
  const agg = db
    .query<{ msg_count: bigint }, [bigint]>(
      `SELECT s.msg_count FROM emoji_stat s JOIN emoji e ON e.id=s.emoji_id
       WHERE s.guild_id=?1 AND e.ukey='🎉'`,
    )
    .get(GUILD);
  expect(agg?.msg_count).toBe(3n);

  const chan = db
    .query<{ msg_count: bigint }, [bigint, bigint]>(
      `SELECT s.msg_count FROM channel_emoji_stat s JOIN emoji e ON e.id=s.emoji_id
       WHERE s.guild_id=?1 AND s.channel_id=?2 AND e.ukey='🎉'`,
    )
    .get(GUILD, CHANNEL);
  expect(chan?.msg_count).toBe(3n);

  const usr = db
    .query<{ msg_count: bigint }, [bigint, bigint]>(
      `SELECT s.msg_count FROM user_emoji_stat s JOIN emoji e ON e.id=s.emoji_id
       WHERE s.guild_id=?1 AND s.user_id=?2 AND e.ukey='🎉'`,
    )
    .get(GUILD, USER);
  expect(usr?.msg_count).toBe(3n);
});

test("backfill batch records reaction totals + leaderboard, advances cursor", () => {
  const refParty = parseContent("🥳", noGuildEmoji)[0]!;
  backfillBatch(
    GUILD,
    555n /*channel*/,
    [
      {
        id: 1n,
        authorId: USER,
        authorBot: false,
        channelId: 555n,
        content: "🥳",
        reactions: [{ ref: refParty, count: 5 }],
      },
      {
        id: 2n,
        authorId: USER,
        authorBot: true,
        channelId: 555n,
        content: "🥳",
        reactions: [],
      }, // bot ignored
    ],
    1n,
    0,
    noGuildEmoji,
  );

  const rxn = db
    .query<{ rxn_count: bigint }, [bigint]>(
      `SELECT s.rxn_count FROM emoji_stat s JOIN emoji e ON e.id=s.emoji_id
       WHERE s.guild_id=?1 AND e.ukey='🥳'`,
    )
    .get(GUILD);
  expect(rxn?.rxn_count).toBe(5n);

  const chanRxn = db
    .query<{ rxn_count: bigint }, [bigint, bigint]>(
      `SELECT s.rxn_count FROM channel_emoji_stat s JOIN emoji e ON e.id=s.emoji_id
       WHERE s.guild_id=?1 AND s.channel_id=?2 AND e.ukey='🥳'`,
    )
    .get(GUILD, 555n);
  expect(chanRxn?.rxn_count).toBe(5n);

  const lb = db
    .query<
      { total: bigint },
      [bigint]
    >("SELECT total FROM message_rxn WHERE message_id=?1")
    .get(1n);
  expect(lb?.total).toBe(5n);

  const prog = db
    .query<
      { last_message_id: bigint },
      [bigint]
    >("SELECT last_message_id FROM backfill_progress WHERE channel_id=?1")
    .get(555n);
  expect(prog?.last_message_id).toBe(1n);
});

test("prune keeps only the buffer of top messages", () => {
  process.env.LEADERBOARD_BUFFER; // noop ref
  for (let i = 100; i < 110; i++) {
    backfillBatch(
      777n,
      888n,
      [
        {
          id: BigInt(i),
          authorId: USER,
          authorBot: false,
          channelId: 888n,
          content: "",
          reactions: [{ ref: parseContent("🔥", noGuildEmoji)[0]!, count: i }],
        },
      ],
      BigInt(i),
      0,
      noGuildEmoji,
    );
  }
  // buffer defaults to 500, so all 10 survive
  pruneLeaderboard(777n);
  const n = db
    .query<
      { c: bigint },
      [bigint]
    >("SELECT COUNT(*) c FROM message_rxn WHERE guild_id=?1")
    .get(777n);
  expect(n?.c).toBe(10n);
});

test("only in-progress channels are pending for resume", () => {
  backfillBatch(900n, 1n, [], null, 0, noGuildEmoji); // in-progress
  backfillBatch(900n, 2n, [], null, 1, noGuildEmoji); // complete
  backfillBatch(900n, 3n, [], null, 2, noGuildEmoji); // paused
  const pending = db
    .query<
      { channel_id: bigint },
      [bigint]
    >("SELECT channel_id FROM backfill_progress WHERE guild_id=?1 AND done=0")
    .all(900n);
  expect(pending.map((r) => r.channel_id)).toEqual([1n]);
});
