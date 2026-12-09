import type { MetadataRoute } from 'next'
import { PROJECT_CONFIG } from '@repo/lib/config/getProjectConfig'

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: '/private/',
    },
    sitemap: `${PROJECT_CONFIG.appUrl}/sitemap.xml`,
  }
}
