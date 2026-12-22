import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * The Content-Security-Policy blocks inline event handlers (`onerror="…"`), and only in the built
 * site, so one fails silently. Use a script or a Vue listener; for photos, `data-image-fallback`
 * (src/lib/image-fallback.ts).
 */
describe('inline event handlers', () => {
  it('has none in Astro templates', () => {
    const offenders = readdirSync('src', { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.astro'))
      .filter((file) => /\son[a-z]+=["'{`]/.test(readFileSync(path.join('src', file), 'utf8')));
    assert.deepEqual(offenders, []);
  });
});
