import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ContentSnapshot {
  slug: string;
  title: string;
  body: string;
  updatedAt: string;
}

/** Build time only (server components): the page saved by scripts/snapshot-content.mjs, or undefined when there is none (e.g. `next dev`). */
export function contentSnapshot(slug: string): ContentSnapshot | undefined {
  try {
    return JSON.parse(readFileSync(join(process.cwd(), '.content', `${slug}.json`), 'utf8')) as ContentSnapshot;
  } catch {
    return undefined;
  }
}
