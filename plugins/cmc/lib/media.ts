// cmc — Claude Message Control. Author: Peterson Sena (r3v3rs3).
// Images and documents pasted into a held or dispatched message. A hook can read
// their bytes while the prompt is submitted, but nothing can put them back in the
// prompt box, so they are kept as files of the session and the message names them:
// the agent opens each one with its Read tool when the message reaches it.
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CmcError } from './errors.ts';

/** The kinds kept, by MIME type, and the extension each is saved with (the Read tool goes by it). */
export const MEDIA_TYPES: ReadonlyMap<string, string> = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp'],
  ['application/pdf', 'pdf'],
]);

/** The largest item kept, decoded: what Claude Code itself sends is far smaller. */
export const MAX_MEDIA_BYTES = 20 * 1024 * 1024;

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** The folder of a session that holds its kept items. */
export function mediaDir(sessionFolder: string): string {
  return join(sessionFolder, 'media');
}

/**
 * Saves one item, given as base64, and returns its absolute path.
 * @throws CmcError BAD_MEDIA for a type not kept, bytes that are not base64, or an item too large.
 */
export function saveMedia(sessionFolder: string, mediaType: string, base64: string): string {
  const extension = MEDIA_TYPES.get(mediaType.toLowerCase());
  if (extension === undefined) throw new CmcError('BAD_MEDIA', `cmc does not keep items of type "${mediaType}".`);
  const clean = base64.replace(/\s+/g, '');
  if (clean === '' || !BASE64.test(clean)) throw new CmcError('BAD_MEDIA', 'The item is not base64.');
  const bytes = Buffer.from(clean, 'base64');
  if (bytes.length > MAX_MEDIA_BYTES) throw new CmcError('BAD_MEDIA', `The item is larger than ${MAX_MEDIA_BYTES / 1024 / 1024} MiB.`);
  const dir = mediaDir(sessionFolder);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(4).toString('hex')}.${extension}`);
  writeFileSync(path, bytes, { mode: 0o600 });
  return path;
}
