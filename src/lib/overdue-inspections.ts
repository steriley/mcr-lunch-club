import { formatDate } from '@/lib/dates';
import type { Venue } from '@/types';

/** Approved venues not inspected for this long are served an Overdue Sovereign Inspection Notice. */
const OVERDUE_AFTER_DAYS = 120;
/** The notice names at most this many venues, longest neglected first. */
const OVERDUE_LIMIT = 2;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface OverdueVenue {
  name: string;
  href: string;
  lastSeen: string;
}

/**
 * The Approved venues longest without an inspection, once past the cut-off. A
 * venue never inspected ("Awaiting Assessment") has no date and is left out.
 */
export function overdueVenues(venues: Venue[], now: number = Date.now()): OverdueVenue[] {
  const cutoff = now - OVERDUE_AFTER_DAYS * DAY_MS;
  return venues
    .filter((venue) => venue.tier === 'approved')
    .map((venue) => ({ venue, inspected: Date.parse(venue.lastInspectionDate) }))
    .filter(({ inspected }) => !Number.isNaN(inspected) && inspected < cutoff)
    .sort((a, b) => a.inspected - b.inspected)
    .slice(0, OVERDUE_LIMIT)
    .map(({ venue }) => ({
      name: venue.name,
      href: `/venues/${venue.slug}`,
      lastSeen: formatDate(venue.lastInspectionDate),
    }));
}
