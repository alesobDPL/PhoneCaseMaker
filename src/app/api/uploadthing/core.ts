import { createUploadthing, type FileRouter } from 'uploadthing/next'
import { UploadThingError, UTFiles } from 'uploadthing/server'
import { z } from 'zod'
import { NON_PRODUCTION_PREFIX } from '@/config/retention'
import { completeUpload, prepareUpload } from '@/lib/configurations/handle-upload'

const f = createUploadthing()
const limit = { maxFileSize: '4MB', maxFileCount: 1 } as const

export const ourFileRouter = {
  imageUploader: f({ 'image/png': limit, 'image/jpeg': limit, 'image/webp': limit })
    .input(z.object({ configId: z.string().optional() }))
    .middleware(async ({ input, files }) => {
      if (files.length !== 1) throw new UploadThingError({ code: 'BAD_REQUEST' })
      const metadata = await prepareUpload(input)
      if (process.env.VERCEL_ENV === 'production') return metadata
      // Development and previews share the UploadThing app: the prefix keeps their files out of the orphan cleanup.
      const renamed = files.map(file => ({ ...file, name: `${NON_PRODUCTION_PREFIX}${file.name}` }))
      return { ...metadata, [UTFiles]: renamed }
    })
    .onUploadComplete(({ metadata, file }) => completeUpload(metadata, { key: file.key, url: file.ufsUrl })),
} satisfies FileRouter

export type OurFileRouter = typeof ourFileRouter
