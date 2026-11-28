'use server'

import { CaseColor, CaseFinish, CaseMaterial, PhoneModel } from '@prisma/client'
import { z } from 'zod'
import { db } from '@/db'
import { editableWhere, getConfigurationOwner } from '@/lib/configurations/owner'

const saveConfigInput = z.object({
  configId: z.string().cuid(),
  color: z.nativeEnum(CaseColor),
  finish: z.nativeEnum(CaseFinish),
  material: z.nativeEnum(CaseMaterial),
  model: z.nativeEnum(PhoneModel),
})

export type SaveConfigArgs = z.infer<typeof saveConfigInput>

export async function saveConfig(args: SaveConfigArgs) {
  const parsed = saveConfigInput.safeParse(args)
  if (!parsed.success) throw new Error('Cannot save configuration')

  const { configId, ...data } = parsed.data
  const owner = await getConfigurationOwner()
  const { count } = await db.configuration.updateMany({
    where: { id: configId, ...editableWhere(owner) },
    data,
  })
  if (count === 0) throw new Error('Cannot save configuration')
}
