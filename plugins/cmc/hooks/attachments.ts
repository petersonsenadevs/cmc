// cmc — Claude Message Control. Author: Peterson Sena (r3v3rs3).
// The text of a message that carried pasted images or documents: they are kept as
// files of the session (lib/media.ts, through `cmc media`) and the message names
// each path. Runs in the plugin engine as well as in Node: no `node:` imports.

/** What a kept item, or one that could not be kept, is called in the message. */
export interface KeptItem {
  type: 'image' | 'audio' | 'document';
  /** Absolute path of the file; absent when the item could not be kept. */
  path?: string;
}

const IMAGE_PLACEHOLDER = /\[Image #\d+\]/g;

/**
 * Writes the kept items into the message text. The prompt names each pasted
 * image "[Image #N]"; those markers are filled in order with the paths, and
 * whatever has no marker is listed at the end. A line tells the agent how to
 * see them.
 */
export function placeItems(text: string, items: readonly KeptItem[]): string {
  if (items.length === 0) return text;
  const name = (item: KeptItem): string => (item.type === 'image' ? 'Image' : item.type === 'document' ? 'Document' : 'Audio');
  const describe = (item: KeptItem, label: string): string =>
    item.path === undefined ? `[${label}: it could not be kept]` : `[${label}: ${item.path}]`;
  const images = items.filter((item) => item.type === 'image');
  let used = 0;
  let placed = text.replace(IMAGE_PLACEHOLDER, (marker) => {
    const item = images[used];
    if (item === undefined) return marker;
    used += 1;
    return describe(item, marker.slice(1, -1));
  });
  const rest = items.filter((item) => item.type !== 'image' || images.indexOf(item) >= used);
  const lines = rest.map((item) => describe(item, name(item)));
  if (lines.length > 0) placed = `${placed.trimEnd()}\n${lines.join('\n')}`;
  if (!items.some((item) => item.path !== undefined)) return placed;
  return `${placed}\n(cmc: the attachments of this message were saved as files; open each path with the Read tool to see it.)`;
}
