import { notFound } from 'next/navigation'

// Any unknown path under the portal (e.g. /u/<name>/nope) lands on the portal's
// own not-found boundary, inside the SPACES layout, rather than the root 404.
// Static tab routes always win over this catch-all.
export default function MissingPortalRoute() {
  notFound()
}
