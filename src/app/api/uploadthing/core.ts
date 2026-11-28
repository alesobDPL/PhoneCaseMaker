import { createUploadthing, type FileRouter } from 'uploadthing/next'
import { UploadThingError } from 'uploadthing/server'
import { z } from 'zod'
import { completeUpload, prepareUpload } from '@/lib/configurations/handle-upload'

const f = createUploadthing()
const limit = { maxFileSize: '4MB', maxFileCount: 1 } as const

export const ourFileRouter = {
  imageUploader: f({ 'image/png': limit, 'image/jpeg': limit, 'image/webp': limit })
    .input(z.object({ configId: z.string().optional() }))
    .middleware(async ({ input, files }) => {
      if (files.length !== 1) throw new UploadThingError({ code: 'BAD_REQUEST' })
      return prepareUpload(input)
    })
    .onUploadComplete(({ metadata, file }) => completeUpload(metadata, file.url)),
} satisfies FileRouter

export type OurFileRouter = typeof ourFileRouter
