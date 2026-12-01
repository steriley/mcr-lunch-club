import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { overdueVenues } from './overdue-inspections';
import type { Venue } from '@/types';

const venue = (slug: string, overrides: Partial<Venue> = {}): Venue => ({
  id: slug,
  slug,
  name: slug.toUpperCase(),
  tier: 'approved',
  lat: 53.48,
  lng: -2.25,
  distanceMiles: 0.4,
  walkingTimeMin: 9,
  cost: '££',
  cuisine: 'British',
  eatLikeUs: '',
  lastInspectionDate: '2026-11-20',
  address: '',
  mapSearchLink: '',
  ...overrides,
});

const NOW = Date.parse('2026-12-01T12:00:00Z');

describe('overdueVenues', () => {
  it('names Approved venues past 120 days, longest neglected first, two at most', () => {
    const venues = [
      venue('recent'),
      venue('old', { lastInspectionDate: '2026-06-01' }),
      venue('older', { lastInspectionDate: '2026-03-01' }),
      venue('oldest', { lastInspectionDate: '2025-12-01' }),
    ];
    assert.deepEqual(
      overdueVenues(venues, NOW).map((v) => v.href),
      ['/venues/oldest', '/venues/older']
    );
  });

  it('leaves out other tiers and venues never inspected', () => {
    const venues = [
      venue('held', { tier: 'under_consideration', lastInspectionDate: '2025-01-01' }),
      venue('new', { lastInspectionDate: 'Awaiting Assessment' }),
    ];
    assert.deepEqual(overdueVenues(venues, NOW), []);
  });

  it('carries the name, the venue page and a readable last-seen date', () => {
    const [overdue] = overdueVenues([venue('a', { lastInspectionDate: '2026-03-01' })], NOW);
    assert.equal(overdue.name, 'A');
    assert.equal(overdue.href, '/venues/a');
    assert.equal(overdue.lastSeen.length > 0, true);
  });
});
