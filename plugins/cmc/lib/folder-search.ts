// cmc — Claude Message Control. Author: Peterson Sena (r3v3rs3).
// The search of the hub's "New session" browser: folders whose name holds what
// the person typed, under the folder they are in, so a session can be opened in
// any of them without clicking down to it. Bounded: a few levels deep, folders
// no project lives in left out, and a cap on what is looked at and returned.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Folders never searched into: they hold no project, and some hold a great many folders. */
const SKIPPED: ReadonlySet<string> = new Set(['node_modules', 'vendor', 'dist', 'build', 'target', '__pycache__', 'System Volume Information', 'Windows', 'AppData']);

export interface FolderSearchOptions {
  /** How many levels below the start are searched. */
  depth?: number;
  /** How many folders are returned at most. */
  limit?: number;
  /** How many folders are looked at at most, whatever is found. */
  budget?: number;
}

export interface FoundFolder {
  path: string;
  name: string;
}

function isSkipped(name: string): boolean {
  return name.startsWith('.') || name.startsWith('$') || SKIPPED.has(name);
}

/**
 * Folders under `root` whose name holds `query` (any case), nearest first,
 * then by name.
 */
export function findFolders(root: string, query: string, { depth = 4, limit = 30, budget = 6000 }: FolderSearchOptions = {}): FoundFolder[] {
  const wanted = query.trim().toLowerCase();
  if (wanted === '') return [];
  const found: FoundFolder[] = [];
  let looked = 0;
  // Breadth first: the nearest matches are found first, and the budget is spent level by level.
  let level: string[] = [root];
  for (let current = 0; current <= depth && level.length > 0 && found.length < limit; current += 1) {
    const next: string[] = [];
    for (const folder of level) {
      let names: string[];
      try {
        names = readdirSync(folder, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && !isSkipped(entry.name))
          .map((entry) => entry.name)
          .sort((a, b) => a.localeCompare(b));
      } catch {
        continue;
      }
      for (const name of names) {
        looked += 1;
        if (looked > budget) return found;
        const path = join(folder, name);
        if (name.toLowerCase().includes(wanted)) {
          found.push({ path, name });
          if (found.length === limit) return found;
        }
        next.push(path);
      }
    }
    level = next;
  }
  return found;
}
