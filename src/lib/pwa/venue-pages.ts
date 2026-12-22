/**
 * Keeping the venue pages saved for offline use up to date (src/sw/sw.ts). The build gives each
 * page a revision and the worker stamps it on every copy it saves, so after a new build it fetches
 * again only the pages that changed. Free of browser APIs, so it is unit tested.
 */

/** The header a saved copy carries: the revision of the page when it was saved. */
export const REVISION_HEADER = 'x-mcr-revision';

/** Venue page path (`/venues/foo`) to revision, for the build a worker belongs to. */
export type VenueRevisions = Readonly<Record<string, string>>;

/**
 * The part of a page its revision is made from: all of it but the build time, which every page
 * carries and every build changes. The asset URLs count, so a page is fetched again when the
 * styles or scripts it asks for are replaced.
 */
export function revisionSource(html: string): string {
  return html.replace(/<meta name="mcr-built-at"[^>]*>/, '');
}

/** Whether a saved copy (null when there is none) must be fetched again. */
export function needsRefresh(savedRevision: string | null, current: string): boolean {
  return savedRevision !== current;
}

/**
 * Whether a page saved under an earlier build is worth keeping when a new worker takes over. Only
 * current venue pages are: they open offline until the refresh replaces them. The new build's
 * precache has fresher copies of the shell pages, and an old copy of anything else may ask for
 * styles and scripts that are gone.
 */
export function keepAfterUpdate(pathname: string, revisions: VenueRevisions): boolean {
  return Object.hasOwn(revisions, pathname);
}
