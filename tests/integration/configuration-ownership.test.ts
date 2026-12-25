import { mockKindeUser } from '../helpers/auth'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notFound, redirect } from 'next/navigation'
import { saveConfig, type SaveConfigArgs } from '@/app/[locale]/configure/design/actions'
import DesignPage from '@/app/[locale]/configure/design/page'
import PreviewPage from '@/app/[locale]/configure/preview/page'
import { db } from '@/db'
import { getConfigurationOwner, hashOwnerToken, ownerWhere } from '@/lib/configurations/owner'
import { newOwnerToken } from '@/lib/configurations/owner-cookie'
import { createConfiguration, createOrder, createUser, resetDb } from '../helpers/db'

const cookieStore = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => cookieStore }))
vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => { throw new Error('not found') }),
  redirect: vi.fn(() => { throw new Error('redirect') }),
}))
vi.mock('@/app/[locale]/configure/design/DesignConfigurator', () => ({ default: vi.fn() }))
vi.mock('@/app/[locale]/configure/preview/DesignPreview', () => ({ default: vi.fn() }))

const changes = { color: 'blue', model: 'iphone13', finish: 'textured', material: 'polycarbonate' } as const
const token = newOwnerToken()
const guestTokenHash = hashOwnerToken(token)

describe('configuration ownership', () => {
  beforeEach(async () => {
    await resetDb()
    mockKindeUser(null)
    cookieStore.get.mockReset()
  })
  afterEach(() => vi.restoreAllMocks())

  it.each(['other cookie', 'no identity', 'other user with matching cookie'])(
    'denies reads and edits for %s', async identity => {
      const user = await createUser()
      const configuration = await createConfiguration({ userId: user.id, guestTokenHash })
      if (identity === 'other cookie') cookieStore.get.mockReturnValue({ value: newOwnerToken() })
      if (identity === 'other user with matching cookie') {
        mockKindeUser(await createUser())
        cookieStore.get.mockReturnValue({ value: token })
      }
      const where = ownerWhere(await getConfigurationOwner())
      expect(await db.configuration.findFirst({ where: { id: configuration.id, ...where } })).toBeNull()
      await expect(saveConfig({ ...changes, configId: configuration.id })).rejects.toThrow()
      expect(await db.configuration.findUniqueOrThrow({ where: { id: configuration.id } })).toEqual(configuration)
    },
  )

  it.each(['anonymous guest', 'guest after claim', 'signed-in owner'])(
    'allows reads and edits for %s', async identity => {
      const user = await createUser()
      const configuration = await createConfiguration({
        userId: identity === 'anonymous guest' ? null : user.id, guestTokenHash,
      })
      if (identity === 'signed-in owner') mockKindeUser(user)
      else cookieStore.get.mockReturnValue({ value: token })
      const where = ownerWhere(await getConfigurationOwner())
      expect(await db.configuration.findFirst({ where: { id: configuration.id, ...where } })).toEqual(configuration)
      await saveConfig({ ...changes, configId: configuration.id })
      expect(await db.configuration.findUniqueOrThrow({ where: { id: configuration.id } })).toMatchObject(changes)
    },
  )

  it.each([true, false])('gates edits by payment status (isPaid=%s)', async isPaid => {
    const configuration = await createConfiguration({ guestTokenHash })
    cookieStore.get.mockReturnValue({ value: token })
    await createOrder({ configurationId: configuration.id, isPaid })
    const save = saveConfig({ ...changes, configId: configuration.id })
    if (isPaid) {
      await expect(save).rejects.toThrow()
      expect(await db.configuration.findUniqueOrThrow({ where: { id: configuration.id } })).toEqual(configuration)
    } else {
      await save
      expect(await db.configuration.findUniqueOrThrow({ where: { id: configuration.id } })).toMatchObject(changes)
    }
  })

  it.each(['model', 'color', 'configId'])('rejects invalid %s before accessing the database', async field => {
    const configId = (await createConfiguration({ guestTokenHash })).id
    const args = { ...changes, configId, [field]: 'invalid' } as SaveConfigArgs
    const operations = (['findFirst', 'findUnique', 'update', 'updateMany'] as const)
      .map(operation => vi.spyOn(db.configuration, operation))
    await expect(saveConfig(args)).rejects.toThrow()
    for (const operation of operations) expect(operation).not.toHaveBeenCalled()
  })

  it.each([DesignPage, PreviewPage])('returns not found for a private page %#', async page => {
    const { id } = await createConfiguration({ guestTokenHash })
    await expect(page({ params: Promise.resolve({ locale: 'es' }), searchParams: Promise.resolve({ id }) }))
      .rejects.toThrow('not found')
    expect(notFound).toHaveBeenCalled()
  })

  it.each(['en', 'es'])('redirects the paid design to its %s preview', async locale => {
    const { id } = await createConfiguration({ guestTokenHash })
    await createOrder({ configurationId: id, isPaid: true })
    cookieStore.get.mockReturnValue({ value: token })
    await expect(DesignPage({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({ id }) }))
      .rejects.toThrow('redirect')
    expect(redirect).toHaveBeenCalledWith(`/${locale}/configure/preview?id=${id}`)
  })

  describe('preview page', () => {
    beforeEach(() => { vi.mocked(redirect).mockClear() })
    const incomplete = [
      ['croppedImageUrl', { croppedImageUrl: null }],
      ['model', { model: null }],
      ['color', { color: null }],
      ['material', { material: null }],
      ['finish', { finish: null }],
    ] as const
    const preview = (id: string, locale = 'es') =>
      PreviewPage({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({ id }) })

    it.each(incomplete.flatMap(([field, data]) => ['es', 'en'].map(locale => [field, data, locale] as const)))(
      'redirects to design when %s is missing (%s)', async (_field, data, locale) => {
        const { id } = await createConfiguration({ guestTokenHash, ...data })
        cookieStore.get.mockReturnValue({ value: token })
        await expect(preview(id, locale)).rejects.toThrow('redirect')
        expect(redirect).toHaveBeenCalledWith(`/${locale}/configure/design?id=${id}`)
      },
    )

    it('returns not found for an incomplete configuration with a paid order', async () => {
      const { id } = await createConfiguration({ guestTokenHash, croppedImageUrl: null })
      await createOrder({ configurationId: id, isPaid: true })
      cookieStore.get.mockReturnValue({ value: token })
      await expect(preview(id)).rejects.toThrow('not found')
      expect(redirect).not.toHaveBeenCalled()
    })

    it('returns not found, not a redirect, for a non-owner of an incomplete configuration', async () => {
      const { id } = await createConfiguration({ guestTokenHash, croppedImageUrl: null })
      cookieStore.get.mockReturnValue({ value: newOwnerToken() })
      await expect(preview(id)).rejects.toThrow('not found')
      expect(redirect).not.toHaveBeenCalled()
    })

    it('passes only the preview fields to the client component', async () => {
      const user = await createUser()
      const configuration = await createConfiguration({ guestTokenHash, userId: user.id })
      mockKindeUser(user)
      const element = await preview(configuration.id) as { props: { configuration: Record<string, unknown> } }
      const { id, color, model, finish, material, croppedImageUrl } = configuration
      expect(element.props.configuration).toEqual({ id, color, model, finish, material, croppedImageUrl })
      const serialized = JSON.stringify(element.props)
      expect(serialized).not.toContain('guestTokenHash')
      expect(serialized).not.toContain(guestTokenHash)
      expect(serialized).not.toContain('userId')
      expect(serialized).not.toContain(user.id)
    })
  })
})
