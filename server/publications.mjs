import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { writeState } from './rooms.mjs';

const file = fileURLToPath(new URL('./data/publications.json', import.meta.url));

export function readPublications() {
  try {
    const records = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!records || typeof records !== 'object' || Array.isArray(records) ||
        Object.values(records).some(p => !Number.isFinite(p?.publishedAt) || typeof p.publishedBy !== 'string')) {
      throw new Error('Invalid publications data');
    }
    return new Map(Object.entries(records));
  } catch (error) {
    if (error.code === 'ENOENT') return new Map();
    throw error;
  }
}

export function publish(slug, publishedBy) {
  const records = readPublications();
  if (records.has(slug)) return records.get(slug).publishedAt;
  const publishedAt = Date.now();
  records.set(slug, { publishedAt, publishedBy });
  writeState(file, Object.fromEntries(records));
  return publishedAt;
}

export function unpublish(slug) {
  const records = readPublications();
  if (records.delete(slug)) writeState(file, Object.fromEntries(records));
}
