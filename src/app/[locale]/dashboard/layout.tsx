import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { getPageMetadata } from '@/lib/seo'

type LayoutProps = {
  children: ReactNode
  params: Promise<{ locale: string }>
}

export async function generateMetadata({ params }: Pick<LayoutProps, 'params'>): Promise<Metadata> {
  const { locale } = await params

  return getPageMetadata(locale, 'dashboard', { noindex: true })
}

export default function DashboardLayout({ children }: Pick<LayoutProps, 'children'>) {
  return children
}
