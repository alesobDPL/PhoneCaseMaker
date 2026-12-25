import { Prisma } from '@prisma/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ensureSessionUser } from '@/lib/auth/ensure-user'

const mocks = vi.hoisted(() => ({
  getSessionUser: vi.fn(),
  upsert: vi.fn(),
  findUnique: vi.fn(),
}))
vi.mock('@/lib/auth/session', () => ({ getSessionUser: mocks.getSessionUser }))
vi.mock('@/db', () => ({ db: { user: { upsert: mocks.upsert, findUnique: mocks.findUnique } } }))

const sessionUser = { id: 'kp_1', email: 'a@example.com' }
const uniqueError = () => new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
  code: 'P2002',
  clientVersion: 'test',
})

describe('ensureSessionUser', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.getSessionUser.mockResolvedValue(sessionUser)
    mocks.upsert.mockResolvedValue(undefined)
  })

  it('returns null without touching the database when there is no session', async () => {
    mocks.getSessionUser.mockResolvedValue(null)
    expect(await ensureSessionUser()).toBeNull()
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('returns null without touching the database when the token has no email', async () => {
    mocks.getSessionUser.mockResolvedValue({ id: 'kp_1', email: null })
    expect(await ensureSessionUser()).toBeNull()
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('upserts by the verified id and never overwrites the stored row', async () => {
    expect(await ensureSessionUser()).toEqual(sessionUser)
    expect(mocks.upsert).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'kp_1' }, create: sessionUser, update: {},
    })
  })

  it('accepts a unique-constraint race when the row exists', async () => {
    mocks.upsert.mockRejectedValue(uniqueError())
    mocks.findUnique.mockResolvedValue({ id: 'kp_1' })
    expect(await ensureSessionUser()).toEqual(sessionUser)
  })

  it('rethrows other database errors', async () => {
    mocks.upsert.mockRejectedValue(new Error('connection lost'))
    await expect(ensureSessionUser()).rejects.toThrow('connection lost')
    expect(mocks.findUnique).not.toHaveBeenCalled()
  })
})
