"use client"

import { AspectRatio } from "@/components/ui/aspect-ratio"
import { cn } from "@/lib/utils"
import {Rnd} from "react-rnd"
import NextImage from "next/image"
import HandleComponent from "@/components/HandleComponent"
import { ScrollArea } from "@/components/ui/scroll-area"
import { RadioGroup } from "@headlessui/react"
import { COLORS, FINISHES, MATERIALS, MODELS } from "@/validators/option-validators"
import { useCallback, useEffect, useRef, useState } from "react"
import { Label } from "@/components/ui/label"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Button } from "@/components/ui/button"
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, ChevronsUpDown, RotateCcw, ZoomIn, ZoomOut } from "lucide-react"
import type { Currency } from "@/config/currencies"
import { PRICE_LIST } from "@/config/products"
import { formatMoney } from "@/lib/money"
import {
  computeCropDraw,
  fitImageToCanvas,
  FRAME_BORDER,
  MAX_EXPORT_BYTES,
  MOVE_STEP,
  MOVE_STEP_LARGE,
  moveFrame,
  OUTPUT_SIZE,
  shrinkOutputSize,
  zoomFrame,
  ZOOM_FACTOR,
  type Frame,
  type Size,
} from "@/lib/configurations/crop"
import { calculatePrice } from "@/lib/pricing"
import { getUploadErrorKey } from "@/lib/upload-errors"
import { useUploadThing } from "@/lib/uploadthing"
import { useToast } from "@/hooks/use-toast"
import { useMutation } from "@tanstack/react-query"
import { saveConfig as _saveConfig,
     SaveConfigArgs } from "./actions"
import { useRouter } from "@/i18n/navigation"
import { useLocale, useTranslations } from "next-intl"

interface DesignConfiguratorProps {
  configId: string
  currency: Currency
  imageUrl: string
  imageDimensions: { width: number; height: number }
  savedOptions: {
    color: string | null
    model: string | null
    material: string | null
    finish: string | null
  }
}

class CropUploadError extends Error {}
class ImageLoadError extends Error {}

type ControlAction = 'up' | 'down' | 'left' | 'right' | 'zoomIn' | 'zoomOut' | 'reset'

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new ImageLoadError())
    image.src = url
  })
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))
}

const DesignConfigurator = ({
  configId,
  currency,
  imageUrl,
  imageDimensions,
  savedOptions,
}: DesignConfiguratorProps) => {
  const locale = useLocale()
  const t = useTranslations('configure')
  const { toast } = useToast()
  const router = useRouter()

  const { mutate: saveConfig, isPending } = useMutation({
    mutationKey: ['save-config'],
    mutationFn: async (args: SaveConfigArgs) => {
      await Promise.all([
        saveConfiguration().catch((cause: unknown) => {
          if (cause instanceof ImageLoadError) throw cause
          throw new CropUploadError(undefined, { cause })
        }),
        _saveConfig(args),
      ])
    },
    onError: (error) => {
      const key = error instanceof ImageLoadError
        ? 'design.imageLoadError' as const
        : error instanceof CropUploadError
          ? `uploadErrors.${getUploadErrorKey(error.cause)}` as const
          : 'design.saveError'
      toast({ title: t(`${key}.title`), description: t(`${key}.description`), variant: 'destructive' })
    },
    onSuccess: () => {
      router.push(`/configure/preview?id=${configId}`)
    },
  })

  const [options, setOptions] = useState<{
    color: (typeof COLORS)[number]
    model: (typeof MODELS.options)[number]
    material: (typeof MATERIALS.options)[number]
    finish: (typeof FINISHES.options)[number]
  }>({
    color: COLORS.find(({ value }) => value === savedOptions.color) ?? COLORS[0],
    model: MODELS.options.find(({ value }) => value === savedOptions.model) ?? MODELS.options[0],
    material: MATERIALS.options.find(({ value }) => value === savedOptions.material) ?? MATERIALS.options[0],
    finish: FINISHES.options.find(({ value }) => value === savedOptions.finish) ?? FINISHES.options[0],
  })

  const prices = PRICE_LIST[currency]
  const optionGroups = [
    {
      name: MATERIALS.name,
      options: MATERIALS.options.map((option) => ({ option, price: prices.material[option.value] })),
    },
    {
      name: FINISHES.name,
      options: FINISHES.options.map((option) => ({ option, price: prices.finish[option.value] })),
    },
  ]
  const total = calculatePrice({ material: options.material.value, finish: options.finish.value }, currency).amount

  const { width: imageWidth, height: imageHeight } = imageDimensions
  const [frame, setFrame] = useState<Frame | null>(null)
  const initialFrameRef = useRef<Frame | null>(null)
  // `Rnd` reports and expects positions from the outer edge of the container border;
  // `frame` and `crop.ts` use the inner edge (clientLeft / clientTop).
  const [containerBorder, setContainerBorder] = useState({ left: 0, top: 0 })
  const [imageFailed, setImageFailed] = useState(false)
  const [imageAttempt, setImageAttempt] = useState(0)

  const phoneCaseRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  const getCanvasSize = useCallback((): Size => ({
    width: containerRef.current!.clientWidth,
    height: containerRef.current!.clientHeight,
  }), [])

  // The initial frame depends on the real canvas size, so it is measured after mounting.
  useEffect(() => {
    const initial = fitImageToCanvas({ width: imageWidth, height: imageHeight }, getCanvasSize())
    initialFrameRef.current = initial
    setContainerBorder({ left: containerRef.current!.clientLeft, top: containerRef.current!.clientTop })
    setFrame(initial)
  }, [imageWidth, imageHeight, getCanvasSize])

  function applyControl(action: ControlAction, large = false) {
    const step = large ? MOVE_STEP_LARGE : MOVE_STEP
    const canvas = getCanvasSize()
    setFrame((current) => {
      if (!current) return current
      switch (action) {
        case 'up': return moveFrame(current, 0, -step, canvas)
        case 'down': return moveFrame(current, 0, step, canvas)
        case 'left': return moveFrame(current, -step, 0, canvas)
        case 'right': return moveFrame(current, step, 0, canvas)
        case 'zoomIn': return zoomFrame(current, ZOOM_FACTOR, canvas)
        case 'zoomOut': return zoomFrame(current, 1 / ZOOM_FACTOR, canvas)
        case 'reset': return initialFrameRef.current ?? current
      }
    })
  }

  function onImageKeyDown(event: React.KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const actions: Record<string, ControlAction> = {
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowLeft: 'left',
      ArrowRight: 'right',
      '+': 'zoomIn',
      '=': 'zoomIn',
      '-': 'zoomOut',
      '_': 'zoomOut',
      '0': 'reset',
    }
    const action = actions[event.key]
    if (!action) return
    event.preventDefault()
    applyControl(action, event.shiftKey)
  }

  const { startUpload } = useUploadThing('imageUploader', {
    onUploadError(error) {
      throw error
    },
  })

  async function renderDesign(userImage: HTMLImageElement, output: Size) {
    const { left: caseLeft, top: caseTop, width, height } = phoneCaseRef.current!.getBoundingClientRect()
    const container = containerRef.current!
    const { left: containerLeft, top: containerTop } = container.getBoundingClientRect()

    const draw = computeCropDraw({
      frame: frame!,
      frameBorder: FRAME_BORDER,
      containerOrigin: { left: containerLeft, top: containerTop },
      containerBorder: { left: container.clientLeft, top: container.clientTop },
      caseRect: { left: caseLeft, top: caseTop, width, height },
      output,
    })

    const canvas = document.createElement('canvas')
    canvas.width = output.width
    canvas.height = output.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas is not available')
    ctx.drawImage(userImage, draw.x, draw.y, draw.width, draw.height)

    // PNG first; lossless WebP (keeps transparency) when a photo makes the PNG too heavy.
    const png = await canvasToBlob(canvas, 'image/png')
    if (png && png.size <= MAX_EXPORT_BYTES) return png
    const webp = await canvasToBlob(canvas, 'image/webp', 1)
    if (webp && webp.type === 'image/webp' && webp.size <= MAX_EXPORT_BYTES) return webp
    return null
  }

  async function saveConfiguration() {
    if (!frame) throw new Error('The design is not ready')
    const userImage = await loadImage(imageUrl)

    let blob: Blob | null = null
    for (let output: Size | null = OUTPUT_SIZE; output && !blob; output = shrinkOutputSize(output)) {
      blob = await renderDesign(userImage, output)
    }
    if (!blob) throw new Error('Cannot export the design within the size limit')

    const file = new File([blob], blob.type === 'image/webp' ? 'design.webp' : 'design.png', { type: blob.type })

    const uploaded = await startUpload([file], { configId })
    if (uploaded === undefined) {
      throw new Error()
    }
  }

  const controls: { action: ControlAction; label: string; Icon: typeof ArrowUp }[] = [
    { action: 'up', label: t('design.controls.moveUp'), Icon: ArrowUp },
    { action: 'down', label: t('design.controls.moveDown'), Icon: ArrowDown },
    { action: 'left', label: t('design.controls.moveLeft'), Icon: ArrowLeft },
    { action: 'right', label: t('design.controls.moveRight'), Icon: ArrowRight },
    { action: 'zoomIn', label: t('design.controls.zoomIn'), Icon: ZoomIn },
    { action: 'zoomOut', label: t('design.controls.zoomOut'), Icon: ZoomOut },
    { action: 'reset', label: t('design.controls.reset'), Icon: RotateCcw },
  ]

  return (
    <div className='relative mt-20 grid grid-cols-1 lg:grid-cols-3 mb-20 pb-20'>
      <div className='col-span-2 w-full max-w-4xl flex flex-col gap-3'>
      <div
        ref={containerRef}
        data-testid='design-canvas'
        className='relative h-[37.5rem] overflow-hidden w-full flex items-center justify-center rounded-lg border-2 border-dashed border-gray-300 p-12 text-center focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2'>
        <div className='relative w-60 bg-opacity-50 pointer-events-none aspect-[896/1831]'>
          <AspectRatio
            ref={phoneCaseRef}
            ratio={896 / 1831}
            className='pointer-events-none relative z-50 aspect-[896/1831] w-full'>
            <NextImage
              fill
              alt={t('design.phoneTemplateAlt')}
              src='/phone-template.png'
              className='pointer-events-none z-50 select-none'
            />
          </AspectRatio>
          <div className='absolute z-40 inset-0 left-[3px] top-px right-[3px] bottom-px rounded-[32px] shadow-[0_0_0_99999px_rgba(229,231,235,0.6)]' />
          <div
            className={cn(
              'absolute inset-0 left-[3px] top-px right-[3px] bottom-px rounded-[32px]',
              `bg-${options.color.tw}`
            )}
          />
        </div>

        {frame ? (
          <Rnd
            position={{ x: frame.x + containerBorder.left, y: frame.y + containerBorder.top }}
            size={{ width: frame.width, height: frame.height }}
            onResizeStop={(_, __, ref, ___, { x, y }) => {
              setFrame({
                x: x - containerBorder.left,
                y: y - containerBorder.top,
                width: parseFloat(ref.style.width),
                height: parseFloat(ref.style.height),
              })
            }}
            onDragStop={(_, { x, y }) => {
              setFrame((current) => current && { ...current, x: x - containerBorder.left, y: y - containerBorder.top })
            }}
            className='absolute z-20 border-[3px] border-primary'
            lockAspectRatio={imageDimensions.width / imageDimensions.height}
            lockAspectRatioExtraWidth={2 * FRAME_BORDER}
            lockAspectRatioExtraHeight={2 * FRAME_BORDER}
            resizeHandleComponent={{
              bottomRight: <HandleComponent />,
              bottomLeft: <HandleComponent />,
              topRight: <HandleComponent />,
              topLeft: <HandleComponent />,
            }}>
            <div
              role='group'
              tabIndex={0}
              aria-label={t('design.uploadedImageAlt')}
              onKeyDown={onImageKeyDown}
              className='relative w-full h-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'>
              <NextImage
                key={imageAttempt}
                src={imageUrl}
                fill
                alt={t('design.uploadedImageAlt')}
                className='pointer-events-none'
                onError={() => setImageFailed(true)}
              />
            </div>
          </Rnd>
        ) : null}
      </div>

      {imageFailed ? (
        <div
          role='alert'
          className='flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/50 p-3 text-sm text-destructive'>
          <div>
            <p className='font-medium'>{t('design.imageLoadError.title')}</p>
            <p>{t('design.imageLoadError.description')}</p>
          </div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => {
              setImageFailed(false)
              setImageAttempt((attempt) => attempt + 1)
            }}>
            {t('design.imageLoadError.retry')}
          </Button>
        </div>
      ) : null}

      <div
        role='group'
        aria-label={t('design.controls.label')}
        className='flex flex-wrap items-center justify-center gap-2'>
        {controls.map(({ action, label, Icon }) => (
          <Button
            key={action}
            type='button'
            variant='outline'
            size='icon'
            aria-label={label}
            title={label}
            disabled={!frame}
            onClick={() => applyControl(action)}>
            <Icon aria-hidden='true' className='h-4 w-4' />
          </Button>
        ))}
      </div>
      </div>

      <div className='h-[37.5rem] w-full col-span-full lg:col-span-1 flex flex-col bg-white'>
        <ScrollArea className='relative flex-1 overflow-auto'>
          <div
            aria-hidden='true'
            className='absolute z-10 inset-x-0 bottom-0 h-12 bg-gradient-to-t from-white pointer-events-none'
          />

          <div className='px-8 pb-12 pt-8'>
            <h2 className='tracking-tight font-bold text-3xl'>
              {t('design.title')}
            </h2>

            <div className='w-full h-px bg-zinc-200 my-6' />

            <div className='relative mt-4 h-full flex flex-col justify-between'>
              <div className='flex flex-col gap-6'>
                <RadioGroup
                  value={options.color}
                  onChange={(val) => {
                    setOptions((prev) => ({
                      ...prev,
                      color: val,
                    }))
                  }}>
                  <Label>{t('design.selectedColor', { color: t(`options.color.${options.color.value}`) })}</Label>
                  <div className='mt-3 flex items-center space-x-3'>
                    {COLORS.map((color) => (
                      <RadioGroup.Option
                        key={color.value}
                        value={color}
                        aria-label={t(`options.color.${color.value}`)}
                        className={({ active, checked }) =>
                          cn(
                            'relative -m-0.5 flex cursor-pointer items-center justify-center rounded-full p-0.5 active:ring-0 focus:ring-0 active:outline-none focus:outline-none border-2 border-transparent',
                            {
                              [`border-${color.tw}`]: active || checked,
                            }
                          )
                        }>
                        <span
                          className={cn(
                            `bg-${color.tw}`,
                            'h-8 w-8 rounded-full border border-black border-opacity-10'
                          )}
                        />
                      </RadioGroup.Option>
                    ))}
                  </div>
                </RadioGroup>

                <div className='relative flex flex-col gap-3 w-full'>
                  <Label>{t('design.model')}</Label>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant='outline'
                        role='combobox'
                        className='w-full justify-between'>
                        {options.model.label}
                        <ChevronsUpDown aria-hidden='true' className='ml-2 h-4 w-4 shrink-0 opacity-50' />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      {MODELS.options.map((model) => (
                        <DropdownMenuItem
                          key={model.label}
                          className={cn(
                            'flex text-sm gap-1 items-center p-1.5 cursor-default hover:bg-zinc-100',
                            {
                              'bg-zinc-100':
                                model.label === options.model.label,
                            }
                          )}
                          onClick={() => {
                            setOptions((prev) => ({ ...prev, model }))
                          }}>
                          <Check
                            aria-hidden='true'
                            className={cn(
                              'mr-2 h-4 w-4',
                              model.label === options.model.label
                                ? 'opacity-100'
                                : 'opacity-0'
                            )}
                          />
                          {model.label}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                {optionGroups.map(
                  ({ name, options: selectableOptions }) => (
                    <RadioGroup
                      key={name}
                      value={options[name]}
                      onChange={(val) => {
                        setOptions((prev) => ({
                          ...prev,
                          [name]: val,
                        }))
                      }}>
                      <Label>
                        {t(`design.${name}`)}
                      </Label>
                      <div className='mt-3 space-y-4'>
                        {selectableOptions.map(({ option, price }) => (
                          <RadioGroup.Option
                            key={option.value}
                            value={option}
                            className={({ active, checked }) =>
                              cn(
                                'relative block cursor-pointer rounded-lg bg-white px-6 py-4 shadow-sm border-2 border-zinc-200 focus:outline-none ring-0 focus:ring-0 outline-none sm:flex sm:justify-between',
                                {
                                  'border-primary': active || checked,
                                }
                              )
                            }>
                            <span className='flex items-center'>
                              <span className='flex flex-col text-sm'>
                                <RadioGroup.Label
                                  className='font-medium text-gray-900'
                                  as='span'>
                                  {t(`options.${name}.${option.value}`)}
                                </RadioGroup.Label>

                                {option.description ? (
                                  <RadioGroup.Description
                                    as='span'
                                    className='text-gray-500'>
                                    <span className='block sm:inline'>
                                      {t(`options.descriptions.${option.value}`)}
                                    </span>
                                  </RadioGroup.Description>
                                ) : null}
                              </span>
                            </span>

                            <RadioGroup.Description
                              as='span'
                              className='mt-2 flex text-sm sm:ml-4 sm:mt-0 sm:flex-col sm:text-right'>
                              <span className='font-medium text-gray-900'>
                                {formatMoney(price, currency, locale)}
                              </span>
                            </RadioGroup.Description>
                          </RadioGroup.Option>
                        ))}
                      </div>
                    </RadioGroup>
                  )
                )}
              </div>
            </div>
          </div>
        </ScrollArea>

        <div className='w-full px-8 h-16 bg-white'>
          <div className='h-px w-full bg-zinc-200' />
          <div className='w-full h-full flex justify-end items-center'>
            <div className='w-full flex gap-6 items-center'>
              <p className='font-medium whitespace-nowrap'>
                {formatMoney(total, currency, locale)}
              </p>
              <Button
                isLoading={isPending}
                disabled={isPending}
                loadingText={t('design.saving')}
                onClick={() =>
                  saveConfig({
                    configId,
                    color: options.color.value,
                    finish: options.finish.value,
                    material: options.material.value,
                    model: options.model.value,
                  })
                }
                size='sm'
                className='w-full'>
                {t('design.continue')}
                <ArrowRight aria-hidden='true' className='h-4 w-4 ml-1.5 inline' />
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export default DesignConfigurator
