import type { MetadataRoute } from 'next'
import { buildSitemap, getSiteUrl } from '@/lib/seo'

export default function sitemap(): MetadataRoute.Sitemap {
  return buildSitemap(getSiteUrl())
}
