import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { keepAfterUpdate, needsRefresh, revisionSource } from './venue-pages';

const page = (builtAt: string, css: string, verdict: string) =>
  `<head><meta name="mcr-built-at" content="${builtAt}"><link href="/_astro/${css}"></head><h1>${verdict}</h1>`;

describe('saved venue pages', () => {
  it('ignores the build time, but not the content or the assets', () => {
    const before = revisionSource(page('2026-12-01', 'a.css', 'Approved'));
    assert.equal(revisionSource(page('2026-12-08', 'a.css', 'Approved')), before);
    assert.notEqual(revisionSource(page('2026-12-08', 'b.css', 'Approved')), before);
    assert.notEqual(revisionSource(page('2026-12-08', 'a.css', 'Rejected')), before);
  });

  it('fetches a page that is missing, unstamped or from another build', () => {
    assert.ok(needsRefresh(null, 'r2'));
    assert.ok(needsRefresh('r1', 'r2'));
    assert.ok(!needsRefresh('r2', 'r2'));
  });

  it('keeps only current venue pages when a new worker takes over', () => {
    const revisions = { '/venues/chip-shop': 'r2' };
    assert.ok(keepAfterUpdate('/venues/chip-shop', revisions));
    for (const path of ['/', '/contact', '/venues/long-gone', 'constructor'])
      assert.ok(!keepAfterUpdate(path, revisions), path);
  });
});
