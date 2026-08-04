import { Loading } from "./_components/ui";

/**
 * Route-level fallback: shown while a segment's code and server payload are still
 * arriving, before the page can mount and start its own fetches. Skeletons take
 * over from there — this only covers the navigation gap.
 */
export default function RouteLoading() {
  return <Loading />;
}
