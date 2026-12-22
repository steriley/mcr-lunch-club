import { adminRoute } from '@/lib/admin-api';
import { db } from '@/lib/db';
import { mapOutcome } from '@/lib/outcome';
import { venueLifecycle } from '@/lib/venue-lifecycle';
import { photoStore } from '@/lib/venue-image-storage';
import { venueUpdateSchema } from '@/lib/venue-schema';
import { routeWarning } from '@/lib/walking-route';
import { serializeVenue } from '@/lib/venues';

export const prerender = false;

export const PUT = adminRoute(
  {
    action: 'Update venue',
    params: { id: 'venue_not_found' },
    body: venueUpdateSchema,
  },
  async ({ params, body: { expectedUpdatedAt, ...input }, actor }) =>
    mapOutcome(
      await venueLifecycle.updateVenue(db, params.id, input, actor, expectedUpdatedAt),
      ({ venue, route, timelineEntry }) => ({
        venue: serializeVenue(venue),
        routeWarning: routeWarning(route),
        timelineEntry,
      })
    )
);

export const DELETE = adminRoute(
  { action: 'Delete venue', params: { id: 'venue_not_found' } },
  async ({ params }) =>
    mapOutcome(await venueLifecycle.deleteVenue(db, photoStore(), params.id), () => ({ ok: true }))
);
