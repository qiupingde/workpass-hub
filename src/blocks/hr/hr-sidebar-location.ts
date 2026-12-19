/** Native replaceState is not always reflected in the router snapshot. A native
 * observation only overrides the router revision it was captured against; when
 * the router publishes another location, its new revision takes precedence. */
export function sidebarLocationHref(
  routerHref: string,
  native: { routerHref: string; href: string } | null
): string {
  return native?.routerHref === routerHref ? native.href : routerHref;
}
