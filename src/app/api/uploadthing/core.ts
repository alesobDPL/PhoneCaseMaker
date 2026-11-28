import { createUploadthing, type FileRouter } from 'uploadthing/next'
import { z } from 'zod'
import { completeUpload, prepareUpload } from '@/lib/configurations/handle-upload'

const f = createUploadthing()

export const ourFileRouter = {
  imageUploader: f({ image: { maxFileSize: '4MB' } })
    .input(z.object({ configId: z.string().optional() }))
    .middleware(({ input }) => prepareUpload(input))
    .onUploadComplete(({ metadata, file }) => completeUpload(metadata, file.url)),
} satisfies FileRouter

export type OurFileRouter = typeof ourFileRouter
