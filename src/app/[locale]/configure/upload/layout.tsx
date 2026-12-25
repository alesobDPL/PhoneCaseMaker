import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { getPageMetadata } from '@/lib/seo'

type UploadLayoutProps = {
  children: ReactNode
  params: Promise<{ locale: string }>
}

export async function generateMetadata({ params }: Pick<UploadLayoutProps, 'params'>): Promise<Metadata> {
  const { locale } = await params

  return getPageMetadata(locale, 'upload', { pathname: '/configure/upload' })
}

export default function UploadLayout({ children }: Pick<UploadLayoutProps, 'children'>) {
  return children
}
