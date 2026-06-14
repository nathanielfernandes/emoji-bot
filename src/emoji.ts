import emojiRegex from "emoji-regex";
import { stmt } from "./db";

export type EmojiRef = bigint;
export type IsGuildEmoji = (id: bigint) => boolean;

const unicodeCache = new Map<string, EmojiRef>();
const customCache = new Map<bigint, EmojiRef>();

const SKIN_TONE = /[\u{1F3FB}-\u{1F3FF}]/gu;
const VARIATION = /️/g;

// strip skin-tone + variation selectors, keep zwj sequences intact
const baseKey = (grapheme: string): string =>
  grapheme.replace(SKIN_TONE, "").replace(VARIATION, "");

export function internUnicode(grapheme: string): EmojiRef {
  const key = baseKey(grapheme);
  const cached = unicodeCache.get(key);
  if (cached !== undefined) return cached;
  const id = stmt.emojiInsertUnicode.get(key)!.id;
  unicodeCache.set(key, id);
  return id;
}

export function internCustom(
  discordId: bigint,
  name: string,
  animated: boolean,
  isExternal: boolean,
): EmojiRef {
  const cached = customCache.get(discordId);
  if (cached !== undefined) return cached;
  const id = stmt.emojiInsertCustom.get(
    discordId,
    name,
    +animated,
    +isExternal,
  )!.id;
  customCache.set(discordId, id);
  return id;
}

const UNICODE_RE = emojiRegex();
const CUSTOM_RE = /<(a?):(\w+):(\d+)>/g;

// one ref per occurrence
export function parseContent(
  content: string,
  isGuildEmoji: IsGuildEmoji,
): EmojiRef[] {
  const refs: EmojiRef[] = [];

  for (const m of content.matchAll(CUSTOM_RE)) {
    const id = BigInt(m[3]!);
    refs.push(internCustom(id, m[2]!, m[1] === "a", !isGuildEmoji(id)));
  }
  for (const m of content.matchAll(UNICODE_RE)) {
    refs.push(internUnicode(m[0]));
  }

  return refs;
}
