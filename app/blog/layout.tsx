/**
 * ISR for all public guide / blog pages.
 * Without this, city guides and similar routes have no segment revalidate and
 * can miss CDN-friendly caching behavior under traffic spikes.
 */
export const revalidate = 3600

export default function BlogLayout({ children }: { children: React.ReactNode }) {
  return children
}
