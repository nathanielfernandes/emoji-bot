import { Database } from "bun:sqlite";

// safeIntegers: snowflakes exceed 2^53, so all integer columns bind/return as bigint
export const db = new Database(process.env.DB_PATH ?? "data/emoji-bot.sqlite", {
  create: true,
  strict: true,
  safeIntegers: true,
});
db.run("PRAGMA journal_mode = WAL");
db.run("PRAGMA synchronous = NORMAL");
db.run("PRAGMA busy_timeout = 5000");
db.run("PRAGMA foreign_keys = OFF");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS emoji (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        INTEGER NOT NULL,            -- 0=unicode, 1=custom
  ukey        TEXT,                         -- normalized unicode, kind=0
  discord_id  INTEGER,                      -- custom snowflake, kind=1
  name        TEXT,                         -- custom name, latest seen
  animated    INTEGER NOT NULL DEFAULT 0,
  is_external INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_emoji_uni    ON emoji(ukey)       WHERE kind=0;
CREATE UNIQUE INDEX IF NOT EXISTS ux_emoji_custom ON emoji(discord_id) WHERE kind=1;

CREATE TABLE IF NOT EXISTS emoji_stat (
  guild_id  INTEGER NOT NULL,
  emoji_id  INTEGER NOT NULL,
  msg_count INTEGER NOT NULL DEFAULT 0,
  rxn_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, emoji_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS user_emoji_stat (
  guild_id  INTEGER NOT NULL,
  user_id   INTEGER NOT NULL,
  emoji_id  INTEGER NOT NULL,
  msg_count INTEGER NOT NULL DEFAULT 0,
  rxn_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, user_id, emoji_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS channel_emoji_stat (
  guild_id   INTEGER NOT NULL,
  channel_id INTEGER NOT NULL,
  emoji_id   INTEGER NOT NULL,
  msg_count  INTEGER NOT NULL DEFAULT 0,
  rxn_count  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, channel_id, emoji_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS message_rxn (
  message_id INTEGER PRIMARY KEY,
  guild_id   INTEGER NOT NULL,
  channel_id INTEGER NOT NULL,
  author_id  INTEGER NOT NULL,
  total      INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS ix_msgrxn_top ON message_rxn(guild_id, total DESC);

CREATE TABLE IF NOT EXISTS backfill_progress (
  guild_id        INTEGER NOT NULL,
  channel_id      INTEGER NOT NULL,
  last_message_id INTEGER,
  done            INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, channel_id)
) WITHOUT ROWID;
`;
db.exec(SCHEMA);

// upsert returns the interned id whether inserted or already present
export const stmt = {
  emojiInsertUnicode: db.query<{ id: bigint }, [string]>(
    `INSERT INTO emoji (kind, ukey) VALUES (0, ?1)
     ON CONFLICT(ukey) WHERE kind=0 DO UPDATE SET ukey=ukey
     RETURNING id`,
  ),
  emojiInsertCustom: db.query<{ id: bigint }, [bigint, string, number, number]>(
    `INSERT INTO emoji (kind, discord_id, name, animated, is_external)
     VALUES (1, ?1, ?2, ?3, ?4)
     ON CONFLICT(discord_id) WHERE kind=1 DO UPDATE SET name=excluded.name
     RETURNING id`,
  ),

  bumpEmojiMsg: db.query<null, [bigint, bigint, number]>(
    `INSERT INTO emoji_stat (guild_id, emoji_id, msg_count) VALUES (?1, ?2, ?3)
     ON CONFLICT(guild_id, emoji_id) DO UPDATE SET msg_count = msg_count + excluded.msg_count`,
  ),
  bumpEmojiRxn: db.query<null, [bigint, bigint, number]>(
    `INSERT INTO emoji_stat (guild_id, emoji_id, rxn_count) VALUES (?1, ?2, ?3)
     ON CONFLICT(guild_id, emoji_id) DO UPDATE SET rxn_count = rxn_count + excluded.rxn_count`,
  ),

  bumpUserMsg: db.query<null, [bigint, bigint, bigint, number]>(
    `INSERT INTO user_emoji_stat (guild_id, user_id, emoji_id, msg_count) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(guild_id, user_id, emoji_id) DO UPDATE SET msg_count = msg_count + excluded.msg_count`,
  ),
  bumpUserRxn: db.query<null, [bigint, bigint, bigint]>(
    `INSERT INTO user_emoji_stat (guild_id, user_id, emoji_id, rxn_count) VALUES (?1, ?2, ?3, 1)
     ON CONFLICT(guild_id, user_id, emoji_id) DO UPDATE SET rxn_count = rxn_count + 1`,
  ),

  bumpChannelMsg: db.query<null, [bigint, bigint, bigint, number]>(
    `INSERT INTO channel_emoji_stat (guild_id, channel_id, emoji_id, msg_count) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(guild_id, channel_id, emoji_id) DO UPDATE SET msg_count = msg_count + excluded.msg_count`,
  ),
  bumpChannelRxn: db.query<null, [bigint, bigint, bigint, number]>(
    `INSERT INTO channel_emoji_stat (guild_id, channel_id, emoji_id, rxn_count) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(guild_id, channel_id, emoji_id) DO UPDATE SET rxn_count = rxn_count + excluded.rxn_count`,
  ),

  bumpMessageRxn: db.query<null, [bigint, bigint, bigint, bigint, number]>(
    `INSERT INTO message_rxn (message_id, guild_id, channel_id, author_id, total) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(message_id) DO UPDATE SET total = total + excluded.total`,
  ),

  // done: 0=in-progress, 1=complete, 2=paused
  progressGet: db.query<
    { last_message_id: bigint | null; done: bigint },
    [bigint, bigint]
  >(
    `SELECT last_message_id, done FROM backfill_progress WHERE guild_id=?1 AND channel_id=?2`,
  ),
  progressSet: db.query<null, [bigint, bigint, bigint | null, number]>(
    `INSERT INTO backfill_progress (guild_id, channel_id, last_message_id, done) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(guild_id, channel_id) DO UPDATE SET last_message_id=excluded.last_message_id, done=excluded.done`,
  ),
  pendingBackfills: db.query<{ guild_id: bigint; channel_id: bigint }, []>(
    `SELECT guild_id, channel_id FROM backfill_progress WHERE done = 0`,
  ),
};
