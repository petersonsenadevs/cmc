// cmc — Claude Message Control. Author: Peterson Sena (r3v3rs3).
// The last exchange of another session, read from the end of its transcript, so
// the hub can show what that session is on without going to its terminal: what
// the person typed, what Claude answered (text only: no tools, no thinking), and
// the title Claude Code gave the session.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

/** How much of the end of a transcript is read: enough for several turns, whatever its size. */
export const TAIL_BYTES = 512 * 1024;
/** How much of one message is kept. */
export const TEXT_LENGTH = 600;

export interface TranscriptLine {
  role: 'you' | 'claude';
  text: string;
  at: string;
}

export interface TranscriptTail {
  /** The title Claude Code gave the session, when it has one. */
  title: string | null;
  lines: TranscriptLine[];
}

/** The end of a file, as text; the first line is dropped when the read starts inside it. */
export function readTail(path: string, bytes: number = TAIL_BYTES): string {
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - bytes);
    const buffer = Buffer.alloc(size - start);
    readSync(fd, buffer, 0, buffer.length, start);
    const text = buffer.toString('utf8');
    return start === 0 ? text : text.slice(text.indexOf('\n') + 1);
  } finally {
    closeSync(fd);
  }
}

function shorten(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > TEXT_LENGTH ? `${flat.slice(0, TEXT_LENGTH - 1)}…` : flat;
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((block): block is { type: 'text'; text: string } => typeof block === 'object' && block !== null && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

/**
 * The title and the last `count` messages of a transcript's text. A line that
 * is not JSON (a write in progress) is skipped.
 */
export function parseTail(text: string, count = 6): TranscriptTail {
  let title: string | null = null;
  const lines: TranscriptLine[] = [];
  for (const raw of text.split('\n')) {
    if (raw.trim() === '') continue;
    let entry: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) continue;
      entry = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    if (entry.type === 'ai-title' && typeof entry.aiTitle === 'string') title = entry.aiTitle;
    const message = entry.message as { role?: unknown; content?: unknown } | undefined;
    const at = typeof entry.timestamp === 'string' ? entry.timestamp : '';
    if (entry.type === 'user' && entry.isMeta !== true && entry.isSidechain !== true) {
      // What the person typed: not tool results, not what the engine added.
      const origin = entry.origin as { kind?: unknown } | undefined;
      if (origin !== undefined && origin.kind !== 'human') continue;
      const text = textOf(message?.content);
      if (text === '' || text.startsWith('<') || text.startsWith('[Request interrupted')) continue;
      lines.push({ role: 'you', text: shorten(text), at });
    } else if (entry.type === 'assistant' && entry.isSidechain !== true) {
      const text = textOf(message?.content);
      if (text.trim() === '') continue;
      // One answer comes in several entries: the text blocks of one turn read as one message.
      const last = lines.at(-1);
      if (last?.role === 'claude') last.text = shorten(`${last.text} ${text}`);
      else lines.push({ role: 'claude', text: shorten(text), at });
    }
  }
  return { title, lines: lines.slice(-count) };
}

/** The title and last messages of the transcript at `path`; empty when it cannot be read. */
export function transcriptTail(path: string, count = 6): TranscriptTail {
  try {
    return parseTail(readTail(path), count);
  } catch {
    return { title: null, lines: [] };
  }
}
