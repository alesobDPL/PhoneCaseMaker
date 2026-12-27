"use client"

import { Progress } from '@/components/ui/progress'
import { useToast } from '@/hooks/use-toast'
import { getUploadErrorKey } from '@/lib/upload-errors'
import { useUploadThing } from '@/lib/uploadthing'
import { cn } from '@/lib/utils'
import { Image, Loader2, MousePointerSquareDashed } from 'lucide-react'
import { useRouter } from '@/i18n/navigation'
import { useTranslations } from 'next-intl'
import React, { useRef, useState, useTransition } from 'react'
import Dropzone, { type FileRejection } from 'react-dropzone'

const acceptedTypes = {
    'image/png': ['.png'],
    'image/jpeg': ['.jpeg', '.jpg'],
    'image/webp': ['.webp'],
}
// UploadThing reads the server limit "4MB" as 4 * 1024 * 1024 bytes.
const MAX_FILE_SIZE = 4 * 1024 * 1024

const Page = () => {
    const t = useTranslations('configure')

    const { toast } = useToast()
    const [isDragOver, setIsDragOver] = useState<boolean>(false)
    const [uploadProgress, setUploadProgress] = useState<number>(0);
    const [isPending, startTransition] = useTransition();
    // Synchronous guard: a second file can arrive before the next render marks the page as busy.
    const isBusyRef = useRef(false)
    const router = useRouter()

    const { startUpload, isUploading } = useUploadThing('imageUploader', {
        onClientUploadComplete: ([data]) => {

          const configId = data.serverData.configId
          startTransition(() => {
            router.push(`/configure/design?id=${configId}`)
          })
        },
        onUploadError: handleUploadError,
        onUploadProgress(p) {
          setUploadProgress(p)
        },
      })
    const isBusy = isUploading || isPending

    function showUploadError(error: unknown) {
        setIsDragOver(false)
        const key = getUploadErrorKey(error)
        toast({
            title: t(`uploadErrors.${key}.title`),
            description: t(`uploadErrors.${key}.description`),
            variant: 'destructive',
        })
    }

    function handleUploadError(error: unknown) {
        isBusyRef.current = false
        setUploadProgress(0)
        showUploadError(error)
    }

    const onDropRejected = (rejections: FileRejection[]) => {
        const codes = rejections.flatMap(file => file.errors.map(error => error.code))
        if (codes.includes('too-many-files')) {
            showUploadError({ code: 'TOO_MANY_FILES' })
        } else if (codes.includes('file-invalid-type')) {
            setIsDragOver(false)
            toast({
                title: t('uploadErrors.unsupportedType.title'),
                description: t('uploadErrors.unsupportedType.description'),
                variant: 'destructive',
            })
        } else {
            showUploadError({ code: 'TOO_LARGE' })
        }
    }
    const onDropAccepted = (acceptedFiles: File[]) => {
        setIsDragOver(false)
        if (isBusyRef.current) return
        isBusyRef.current = true
        void startUpload(acceptedFiles, { configId: undefined }).catch(handleUploadError)
    }

  return(
    <div className='flex flex-1 flex-col w-full my-16 gap-6'>
        <h1 className='text-center text-3xl font-bold tracking-tight text-zinc-900'>{t('upload.heading')}</h1>
        <div
            onDragOver={isBusy ? event => event.preventDefault() : undefined}
            onDrop={isBusy ? event => event.preventDefault() : undefined}
            className={cn(
                "relative h-full flex-1 w-full rounded-xl bg-gray-900/5 p-2 ring-1 ring-inset ring-gray-900/10 lg:rounded-2xl flex justify-center flex-col items-center",
                {
                'ring-blue-900/25 bg-blue-900/10': isDragOver},
            )}>
                <div className='relative flex flex-1 items-stretch justify-center w-full'>
                    <Dropzone
                        onDropRejected={onDropRejected}
                        onDropAccepted={onDropAccepted}
                        accept={acceptedTypes}
                        maxSize={MAX_FILE_SIZE}
                        multiple={false}
                        // The native input keeps one picker for mouse and keyboard, and tests can observe it.
                        useFsAccessApi={false}
                        disabled={isBusy}
                        onDragEnter={()=> setIsDragOver(true)}
                        onDragLeave={()=> setIsDragOver(false)}
                    >
                        {({getRootProps,getInputProps})=>(
                            <div
                                className={cn(
                                    'w-full flex-1 flex flex-col items-center justify-center rounded-lg',
                                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                                    isBusy ? 'cursor-not-allowed' : 'cursor-pointer',
                                )}
                                {...getRootProps({
                                    role: 'button',
                                    'aria-label': t('upload.dropzoneAria'),
                                    'aria-describedby': isPending ? undefined : 'upload-formats',
                                    'aria-disabled': isBusy,
                                    // Keeps the keyboard position while an upload is running.
                                    tabIndex: 0,
                                })}>

                                <input {...getInputProps()}/>

                                {isDragOver? (
                                    <MousePointerSquareDashed aria-hidden='true' className='h-6 w-6 text-zinc-500 mb-2'/>
                                ): isBusy ?  (
                                <Loader2 aria-hidden='true' className='animate-spin h-6 w-6 text-zinc-500 mb-2'/>
                                ) : (
                                    <Image aria-hidden='true' className='h-6 w-6 text-zinc-500 mb-2'/>
                            )}

                            {isBusy ? null : (
                                <div className='flex flex-col justify-center mb-2 text-sm text-zinc-700'>
                                    {isDragOver ? (
                                        <p>
                                        <span className='font-semibold'>{t('upload.dropFile')}</span>{' '}
                                        {t('upload.toUpload')}
                                        </p>
                                    ) :(
                                    <p>
                                        <span className='font-semibold'>{t('upload.clickToUpload')}</span>{' '}
                                        {t('upload.orDragAndDrop')}
                                    </p>
                                        )}
                                </div>
                            )}

                            {isPending ? null : <p id='upload-formats' className='text-xs text-zinc-500'>{t('upload.supportedFormats')}</p>}
                            </div>
                        )}
                    </Dropzone>
                </div>

                <div className={cn('flex flex-col items-center text-sm text-zinc-700', { 'mb-4': isBusy })}>
                    <p role='status'>{isUploading ? t('upload.uploading') : isPending ? t('upload.redirecting') : null}</p>
                    {isUploading ? (
                        <Progress
                            value={uploadProgress}
                            aria-label={t('upload.progressAria')}
                            className='mt-2 w-40 h-2 bg-gray-300'/>
                    ) : null}
                </div>
            </div>
        </div>
        )
}

export default Page
