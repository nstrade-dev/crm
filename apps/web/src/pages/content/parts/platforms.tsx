import type { ReactNode } from 'react'
import type { Format, Platform } from '@/lib/types'

/** How each platform is shown in the studio, and what can be made for it. */
export const PLATFORMS: Record<Platform, { label: string; layout: 'grid' | 'tall' | 'timeline'; formats: Format[]; limit?: number }> = {
  instagram: { label: 'Instagram', layout: 'grid', formats: ['reel', 'image', 'carousel'] },
  tiktok: { label: 'TikTok', layout: 'tall', formats: ['video'] },
  youtube: { label: 'YouTube Shorts', layout: 'tall', formats: ['video'] },
  x: { label: 'X', layout: 'timeline', formats: ['post', 'thread'], limit: 280 },
  threads: { label: 'Threads', layout: 'timeline', formats: ['post', 'thread'], limit: 500 },
}

export const PLATFORM_KEYS = Object.keys(PLATFORMS) as Platform[]

export const FORMAT_LABEL: Record<Format, string> = { reel: 'Reel', image: 'Image', carousel: 'Carousel', post: 'Post', thread: 'Thread', video: 'Video' }

const MARKS: Record<Platform, ReactNode> = {
  instagram: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="5.5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.3" cy="6.7" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  tiktok: (
    <>
      <path d="M13.5 3v11.8a4 4 0 1 1-4-4" />
      <path d="M13.5 3c.4 3 2.4 4.9 5.5 5.2" />
    </>
  ),
  youtube: (
    <>
      <rect x="2.5" y="5.5" width="19" height="13" rx="4" />
      <path d="m10.2 9.3 4.8 2.7-4.8 2.7z" fill="currentColor" />
    </>
  ),
  x: <path d="M4.5 4.5l15 15M19.5 4.5l-15 15" />,
  threads: (
    <>
      <circle cx="12" cy="12" r="3.6" />
      <path d="M15.6 8.4v4.8a2.7 2.7 0 0 0 5.4 0V12a9 9 0 1 0-3.6 7.2" />
    </>
  ),
}

export function PlatformMark({ platform, size = 16 }: { platform: Platform; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-label={PLATFORMS[platform].label}>
      {MARKS[platform]}
    </svg>
  )
}
