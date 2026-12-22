/**
 * What a page shows when a venue photo won't load. The Content-Security-Policy blocks inline
 * `onerror` attributes, so images opt in with `data-image-fallback` and Layout.astro runs this:
 *
 * - `placeholder`: marks the parent `is-placeholder`, which shows the crest behind the photo;
 * - `remove`: takes the image off the page.
 *
 * Vue components handle `@error` themselves.
 */
function fallBack(image: HTMLImageElement): void {
  if (image.dataset.imageFallback === 'remove') image.remove();
  else image.parentElement?.classList.add('is-placeholder');
}

export function watchForBrokenImages(): void {
  // `error` doesn't bubble, so listen in the capture phase.
  document.addEventListener(
    'error',
    (event) => {
      const target = event.target;
      if (target instanceof HTMLImageElement && target.dataset.imageFallback) fallBack(target);
    },
    true
  );
  // Images that had already failed before this script ran. A lazy image not yet asked for isn't
  // `complete`.
  document.querySelectorAll<HTMLImageElement>('img[data-image-fallback]').forEach((image) => {
    if (image.complete && image.naturalWidth === 0) fallBack(image);
  });
}
