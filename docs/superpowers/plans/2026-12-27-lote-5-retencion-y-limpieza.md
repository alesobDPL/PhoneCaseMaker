# Lote 5 · Retención de datos, índices, dependencias y limpieza · Plan de implementación

[Planes](README.md) · [Diseño](../specs/2026-12-27-retencion-de-datos-design.md) · [ADR-007](../../decisiones/ADR-007-retencion-y-borrado-de-archivos.md) · [Inicio](../../00-inicio.md)

Fecha: 2026-12-27 · Estado: **Aprobado** por el propietario (2026-12-27). Push, despliegue, migración en producción y borrado real exigen cada uno su propio sí.

Ejecución: un encargo por tarea, cada uno en su worktree y rama, sobre `feat/mejoras-l3-l4`. Ejecutor: Sonnet (excepción temporal D9; no hay Codex). El coordinador audita e integra cada lote completo antes de lanzar el siguiente.

> **Para el ejecutor:** sigue solo la tarea de tu encargo y las reglas de `AGENTS.md`. Prueba primero: escribe la prueba, mírala fallar, implementa, mírala pasar. No hagas commit: lo registra el coordinador.

**Goal:** Borrar cada día lo abandonado hace más de 30 días y los archivos que nadie usa, sin tocar nunca lo pagado, y cerrar los pendientes técnicos de la auditoría.

**Architecture:** Una ruta diaria (`/api/cron/retention`) ejecuta cuatro fases independientes: archivos en cola, pedidos, configuraciones y archivos sueltos. La base se borra primero y deja las claves en una cola (`UploadedFile`); UploadThing se vacía en la ejecución siguiente. Todo arranca en simulación.

**Tech Stack:** Next.js 15 (App Router), TypeScript, Prisma 5 + PostgreSQL, UploadThing 7, Stripe 17, Vercel Cron, Vitest (Testcontainers) y Playwright.

**Spec:** [2026-12-27-retencion-de-datos-design.md](../specs/2026-12-27-retencion-de-datos-design.md). El ejecutor lee las secciones que cita su tarea.

## Global Constraints

- Plazo: 30 días desde el último uso (`Order.updated`, `Configuration.updatedAt`).
- **Jamás se borra:** `isPaid = true`, `isSample = true`, un pedido con dirección, una configuración con pedidos, imágenes `/samples/…`, filas de `User`.
- Ante cualquier duda o error (Stripe, UploadThing, base), se conserva.
- Solo borra con `RETENTION_MODE=delete` **y** `VERCEL_ENV=production`. Los archivos sueltos necesitan además `RETENTION_ORPHANS=delete`. Cualquier otro valor es simulación.
- La simulación solo escribe en `RetentionRun` y `OrphanFile`, y nunca llama a `deleteFiles`.
- `UTApi.deleteFiles` se llama desde un solo archivo: `src/lib/retention/purge-files.ts`.
- Registros, respuestas y `RetentionRun` sin correos, ids de usuario, URL, claves, hashes ni nombres de archivo. Única excepción: el `orderId` de un cobro sin conciliar.
- Cuota por hora: 30 subidas por visitante y 300 en total, recortes incluidos. Siguen los límites de 10 y 200 diseños nuevos.
- Migración solo aditiva. Nadie la aplica en producción sin un sí específico.
- Kinde `2.4.6` y `jose` `5.4.1` no se tocan. Sin saltos de versión mayor.
- Ninguna prueba se conecta a Stripe, UploadThing, Neon ni Vercel reales.
- Textos visibles solo en `messages/{es,en}`; identificadores en inglés. `.env.example` solo con valores ficticios.
- La «garantía de impresión de 5 años» de la portada se queda como está (decisión del propietario, 2026-12-27).

## Review Focus

1. **Pago que llega mientras corre el borrado:** el pedido sobrevive. Prueba en Tarea 5.
2. **Imagen compartida** entre un pedido abandonado y otro pagado: la imagen sobrevive. Prueba en Tarea 6.
3. **Base vacía o de otro entorno:** no se borra ningún archivo suelto. Prueba en Tarea 6.
4. **Variable mal escrita** (`RETENTION_MODE=Delete`, `" delete"`, `true`): se queda en simulación. Prueba en Tarea 1.
5. **Usuario que vuelve a un diseño de hace 31 días y paga:** el pago renueva la fecha y nada se borra. Prueba en Tarea 5.

## Verificaciones comunes

Cada tarea las ejecuta además de las suyas:

| Comando | Resultado esperado |
| --- | --- |
| `npm run typecheck` | Sin errores |
| `npm run lint` | 0 errores |
| `npm run test:unit` | Todo en verde |
| `npm run test:integration` (Docker) | Todo en verde |

El coordinador ejecuta `npm run build` y `npm run test:e2e` tras integrar cada lote.

---

## Lote 0

### Tarea 1 · Base compartida: migración, índices y contratos

Cubre T5.1 (M19) y spec § 4, § 6, § 8 y § 12.

**Files:**
- Create: `prisma/migrations/20261228120000_retention_and_indexes/migration.sql`, `src/config/retention.ts`, `src/lib/retention/mode.ts`, `src/lib/retention/types.ts`, `src/lib/retention/file-keys.ts`, `src/lib/retention/file-queue.ts`, `tests/unit/retention-mode.test.ts`, `tests/unit/file-keys.test.ts`, `tests/integration/retention-base.test.ts`
- Modify: `prisma/schema.prisma`, `tests/helpers/db.ts`

**Interfaces · Produces:**

```ts
// src/config/retention.ts
export const RETENTION_DAYS = 30
export const FILE_GRACE_MS = 3_600_000
export const FILE_ALERT_ATTEMPTS = 5
export const ORPHAN_MIN_AGE_DAYS = 30
export const ORPHAN_REVIEW_DAYS = 7
export const NON_PRODUCTION_PREFIX = 'nonprod__'
export const RUN_BUDGET_MS = 45_000
export const RUN_LIMITS = { orders: 100, configurations: 100, files: 200, fileBatch: 100, orphans: 50 }
export const STRIPE_SESSION_LIMIT = 2_000
export const FILE_LISTING = { pageSize: 1_000, maxPages: 20 }

// src/lib/retention/mode.ts
export type RetentionMode = 'dry-run' | 'delete'
export function retentionMode(env: NodeJS.ProcessEnv): RetentionMode
export function orphanMode(env: NodeJS.ProcessEnv): RetentionMode // 'delete' exige también retentionMode 'delete'

// src/lib/retention/types.ts
export type PhaseContext = { db: PrismaClient; now: Date; mode: RetentionMode; deadline: number } // deadline: Date.now()
export type FileStore = Pick<UTApi, 'deleteFiles' | 'listFiles'>
export type RetentionErrorCode = 'stripe_unavailable' | 'stripe_too_many_sessions' | 'files_unavailable'
  | 'unparsed_url' | 'reference_mismatch' | 'listing_incomplete' | 'unexpected'

// src/lib/retention/file-keys.ts
export type ParsedFileUrl = { kind: 'key'; key: string } | { kind: 'local' } | { kind: 'unknown' }
export function parseFileUrl(url: string): ParsedFileUrl

// src/lib/retention/file-queue.ts
export type MarkedFile = { url: string | null; createdAt: Date }
export function markFilesForDeletion(tx: Prisma.TransactionClient, files: MarkedFile[], now: Date): Promise<void>
export function loadReferencedKeys(db: PrismaClient): Promise<{ keys: Set<string>; unparsed: number }>
```

**Decisiones de esta tarea**

- Modelos nuevos, con los campos de spec § 12. `OrphanFile.size` es `Int`. `RetentionRun`: `mode`, `orphanMode`, `startedAt`, `finishedAt?`, `errorCodes String[]` (vacío por defecto) y estos enteros con valor 0: `ordersEligible`, `ordersDeleted`, `ordersBlocked`, `configurationsEligible`, `configurationsDeleted`, `filesDue`, `filesDeleted`, `filesFailed`, `filesStillReferenced`, `orphansFound`, `orphansQueued`.
- El relleno `UPDATE "Configuration" SET "updatedAt" = "createdAt"` va entre `-- BACKFILL START` y `-- BACKFILL END`, como en la migración de ADR-005.
- `parseFileUrl`: `local` si empieza por `/samples/`. `key` para `https://utfs.io/f/<k>`, `https://<app>.ufs.sh/f/<k>`, `https://uploadthing.com/f/<k>` y `https://{utfs.io,ufs.sh}/a/<app>/<k>`, con la clave decodificada, sin `/` y de 1 a 300 caracteres. Todo lo demás, `unknown`.
- `markFilesForDeletion` hace *upsert* por clave con `deleteAfter = now + FILE_GRACE_MS`. Al crear, usa el `createdAt` recibido. Ignora nulos y URL que no sean `key`.
- `loadReferencedKeys` lee `imageUrl` y `croppedImageUrl` de `Configuration` y `Order`; `unparsed` cuenta las `unknown`.
- `resetDb` incluye las tres tablas nuevas.

**Pasos**

- [ ] Escribir `retention-mode.test.ts`: `delete` + `production` → `delete`; con `undefined`, `''`, `'Delete'`, `' delete'`, `'true'` o `VERCEL_ENV` `preview`/ausente → `dry-run`. `orphanMode` es `dry-run` si `RETENTION_MODE` no es `delete`.
- [ ] Escribir `file-keys.test.ts` con cada forma aceptada, una clave con `%20`, `/samples/case-1.jpg`, `https://example.com/f/x`, `http://utfs.io/f/x`, `https://utfs.io.evil.com/f/x`, `https://utfs.io/f/`, `https://utfs.io/f/a/b` y `'no es una url'`.
- [ ] Ejecutar `npx vitest run --project unit tests/unit/retention-mode.test.ts tests/unit/file-keys.test.ts`. Esperado: FALLA, módulos inexistentes.
- [ ] Implementar `retention.ts`, `mode.ts`, `types.ts` y `file-keys.ts`; repetir. Esperado: PASA.
- [ ] Escribir `retention-base.test.ts`: el bloque de relleno copia `createdAt` en `updatedAt`; `updateMany` sobre `Configuration` renueva `updatedAt`; marcar una clave ya registrada conserva su `createdAt`; `loadReferencedKeys` reúne claves de ambas tablas y cuenta las no interpretables. Esperado: FALLA.
- [ ] Escribir esquema, migración y `file-queue.ts`; `npx prisma generate`; repetir. Esperado: PASA.
- [ ] Con un PostgreSQL desechable: `npx prisma migrate deploy` en una base vacía y en otra con el seed aplicado antes de esta migración. Esperado: ambas terminan sin error y conservan sus filas.
- [ ] `npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code`. Esperado: código 0, sin diferencias.

**Criterios de aceptación**

1. La migración no contiene `DROP`, `RENAME`, `ALTER COLUMN` ni `NOT NULL` sin valor por defecto en tablas existentes.
2. Existen los índices de spec § 12, incluidos `Order(userId, isPaid, createdAt)`, `Order(configurationId)` y `Configuration(createdAt)`.
3. El código actual compila y pasa sus pruebas sin cambios.

---

## Lote 1

### Tarea 2 · Registro de subidas y cuota con recortes

Cubre M17, M34 (`ufsUrl`) y spec § 6 y § 11.

**Files:**
- Modify: `src/app/api/uploadthing/core.ts`, `src/lib/configurations/handle-upload.ts`, `src/lib/configurations/upload-quota.ts`
- Test: crear `tests/integration/upload-files.test.ts`; modificar `tests/integration/upload-quota.test.ts`, `tests/integration/upload-ownership.test.ts`, `tests/integration/user-provisioning.test.ts`

**Interfaces**
- Consumes: `markFilesForDeletion`, `FILE_GRACE_MS`, `NON_PRODUCTION_PREFIX`.
- Produces:

```ts
export const OWNER_HOURLY_FILES = 30
export const GLOBAL_HOURLY_FILES = 300
export function checkFileQuota(owner: { userId: string | null; tokenHash: string | null }, now: Date): Promise<void>
export function completeUpload(metadata: UploadMetadata, file: { key: string; url: string }): Promise<{ configId: string }>
```

**Decisiones de esta tarea**

- `checkUploadQuota` no cambia. `prepareUpload` llama a `checkFileQuota` siempre: en un recorte, después de comprobar el dueño. Rechaza con `FORBIDDEN` al alcanzar el límite.
- El conteo por visitante es un `OR` de `ownerTokenHash` y `userId`, solo con los que existan.
- `completeUpload`: (1) *upsert* de la fila con `deleteAfter = ahora + 1 h`, sin cambiar una existente; (2) descarga y validación actuales; (3) una transacción que guarda la configuración y pone `deleteAfter = null`. En un recorte, la transacción lee antes `croppedImageUrl` con `SELECT … FOR UPDATE`, y marca la clave anterior si es distinta. Si no hay fila editable, `NOT_FOUND` y la transacción se deshace: la fila del paso 1 queda marcada.
- `core.ts` pasa `{ key: file.key, url: file.ufsUrl }`. Fuera de producción devuelve además `[UTFiles]` con el nombre `nonprod__<original>`; en producción no lo incluye.

**Pasos**

- [ ] Escribir `upload-files.test.ts`: imagen válida → fila con `deleteAfter` nulo; imagen ilegible, descarga fallida y configuración pagada entre medias → fila con `deleteAfter` a 1 h y sin cambios en `Configuration`; recorte sustituido → clave anterior marcada y nueva viva; dos `completeUpload` simultáneos sobre la misma configuración → una sola clave de recorte sin marcar; repetir la misma notificación no marca el archivo vivo; el middleware añade el prefijo fuera de producción y no en producción; se guarda la URL `ufsUrl`.
- [ ] En `upload-quota.test.ts`, sustituir «allows an owned crop replacement without querying the quota» por: la subida 30 se admite y la 31 se rechaza, mezclando originales y recortes; la 300 global se admite y la 301 no; las de hace más de una hora no cuentan; con sesión y otra cookie, cuenta el `userId`.
- [ ] Adaptar la firma de `completeUpload` en las otras dos pruebas, sin cambiar lo que comprueban.
- [ ] Ejecutar `npx vitest run --project integration tests/integration/upload-files.test.ts tests/integration/upload-quota.test.ts`. Esperado: FALLA.
- [ ] Implementar y repetir. Esperado: PASA.

**Criterios de aceptación**

1. Todo archivo cuya notificación llega queda registrado, también si se rechaza.
2. `git grep -n "file\.url" src` no devuelve nada; las imágenes antiguas de `utfs.io` siguen permitidas en `next.config.mjs`.
3. Un recorte ajeno sigue dando `NOT_FOUND`, sin revelar la cuota.

### Tarea 3 · Accesibilidad pendiente (N7, N8 y `OrdersSkeleton`)

**Files:**
- Modify: `src/app/[locale]/configure/upload/page.tsx`, `src/app/global-error.tsx`, `src/components/orders/OrdersSkeleton.tsx`, `messages/es/configure.json`, `messages/en/configure.json`
- Test: modificar `e2e/upload.spec.ts`, `e2e/orders.spec.ts`, `tests/unit/global-error.test.ts`

**Decisiones de esta tarea**

- **N7:** `upload.dropzoneAria` pasa a «Haz clic para subir o arrastra y suelta el archivo» / "Click to upload or drag and drop", igual al texto visible. El párrafo de formatos recibe `id="upload-formats"`, y la zona, `aria-describedby="upload-formats"` mientras ese párrafo exista (no durante `isPending`). El aspecto no cambia.
- **N8:** `global-error.tsx` añade `<head><title>{t.title}</title></head>` y la fuente `Recursive` en `<body>`, como `not-found.tsx`.
- **`OrdersSkeleton`:** quitar `aria-busy`. Nada más.

**Pasos**

- [ ] `global-error.test.ts`: simular `next/font/google` con `Recursive: () => ({ className: 'font-recursive' })`; comprobar `<title>` en ambos idiomas y `<body class="font-recursive"`. Ejecutar `npx vitest run --project unit tests/unit/global-error.test.ts`. Esperado: FALLA.
- [ ] `upload.spec.ts`: la zona tiene `toHaveAccessibleDescription(configure.upload.supportedFormats)` y su nombre contiene `configure.upload.clickToUpload`.
- [ ] `orders.spec.ts:80`: `not.toHaveAttribute('aria-busy')`; se mantiene el nombre accesible.
- [ ] Implementar. `npx vitest run --project unit tests/unit/global-error.test.ts tests/unit/messages.test.ts` y `npx playwright test e2e/upload.spec.ts e2e/orders.spec.ts`. Esperado: PASA.

**Criterios de aceptación**

1. El nombre accesible de la zona contiene el texto visible (WCAG 2.5.3) y los formatos se anuncian como descripción.
2. La pantalla de error global sigue sin mostrar `message` ni `digest`.
3. Teclado, arrastre y bloqueo del segundo archivo siguen en verde.

### Tarea 4 · Limpieza de código y Dependabot (T5.3 y N9)

**Files:**
- Modify: `src/lib/orders/order-snapshot.ts`, `src/lib/uploadthing.ts`, `tailwind.config.ts`, `.github/dependabot.yml`
- Test: modificar `tests/unit/order-snapshot.test.ts`

**Decisiones de esta tarea**

- Eliminar `sameSnapshot` y sus dos comprobaciones; las de `snapshotFromConfiguration` se quedan.
- `uploadthing.ts` exporta solo `useUploadThing`. `tailwind.config.ts` pierde la importación de `next/dist/build/swc`.
- **N9:** la documentación de GitHub confirma que `ignore` también bloquea las propuestas de **seguridad**. Kinde y `jose` pasan a llevar `update-types: [version-update:semver-major, version-update:semver-minor, version-update:semver-patch]`. La misma documentación dice, en el apartado `allow`, que `update-types` solo afecta a versiones; no lo aclara para `ignore`. Por eso se siguen revisando a mano las alertas de esos dos paquetes.
- `progress` se quita en la Tarea 8, que es dueña de `package.json`.

**Pasos**

- [ ] Hacer los cambios.
- [ ] `git grep -nE "sameSnapshot|uploadFiles|next/dist/build/swc" -- src tests e2e tailwind.config.ts`. Esperado: sin resultados.
- [ ] `npx vitest run --project unit tests/unit/order-snapshot.test.ts`. Esperado: PASA.

**Criterios de aceptación**

1. Sin cambios de comportamiento ni de estilos: `npm run build` termina bien.
2. `dependabot.yml` es YAML válido y sigue excluyendo versiones mayores para todos los paquetes.

---

## Lote 2

### Tarea 5 · Borrado de pedidos y configuraciones

Cubre spec § 4.1, § 4.2 y § 5.

**Files:**
- Create: `src/lib/retention/stripe-guard.ts`, `src/lib/retention/purge-orders.ts`, `src/lib/retention/purge-configurations.ts`, `tests/integration/retention-rows.test.ts`
- Modify: `src/app/[locale]/configure/preview/actions.ts`; prueba `tests/integration/checkout-stripe-session.test.ts`

**Interfaces**
- Consumes: `PhaseContext`, `RUN_LIMITS`, `RETENTION_DAYS`, `STRIPE_SESSION_LIMIT`, `markFilesForDeletion`.
- Produces:

```ts
export type StripeSessions = Pick<Stripe.Checkout.SessionsResource, 'list' | 'retrieve'>
export function purgeOrders(ctx: PhaseContext & { sessions: StripeSessions }): Promise<{
  eligible: number; deleted: number; blocked: number; clearedOrderIds: string[]; errorCode?: RetentionErrorCode }>
export function purgeConfigurations(ctx: PhaseContext & { clearedOrderIds: string[] }): Promise<{ eligible: number; deleted: number }>
```

**Decisiones de esta tarea**

- `clearedOrderIds`: los borrados o, en simulación, los que se borrarían. Así la simulación cuenta las configuraciones cuyos pedidos desaparecerían todos.
- `stripe-guard.ts` hace las dos listas (`complete` desde el `createdAt` más antiguo de los candidatos, y `open`) y protege por `metadata.orderId`. Si una lista supera `STRIPE_SESSION_LIMIT`, `stripe_too_many_sessions`; si falla, `stripe_unavailable`. En ambos casos no se borra ningún pedido.
- Con `stripeSessionId`, solo `retrieve` con `status === 'expired'` libera el pedido. Sin él, bastan las listas.
- Los candidatos se recorren por `updated` e `id` en páginas de 100, hasta borrar 100 o agotar `deadline`.
- Cada borrado es una transacción: `deleteMany` con todas las condiciones de § 4 y, solo si `count === 1`, `markFilesForDeletion`.
- Un pedido sin pagar con sesión `complete` registra `console.error('Paid checkout without a paid order', { orderId })`.
- **Checkout:** tras obtener la copia de fabricación, `configuration.updateMany` con `ownerWhere(owner)` pone `updatedAt`; si `count === 0`, `not_found`. Al reutilizar un pedido, se actualiza `updated` dentro de la transacción existente.

**Pasos**

- [ ] Escribir `retention-rows.test.ts` con una tabla de casos. **Se conservan** con 400 días: pagado, `isSample`, con dirección, imagen `/samples/`, configuración con un pedido pagado. **Se conservan** con 29 días: pedido y configuración. **Se borran** con 31 días: pedido `expired`, pedido sin sesión que no sale en las listas, configuración anónima, configuración de usuario sin pedidos.
- [ ] Añadir los casos de protección: sesión `open`, `complete`, `retrieve` que lanza, y pedido sin `stripeSessionId` presente solo en la lista por `metadata.orderId`.
- [ ] Añadir las carreras: el simulador de `retrieve` marca pagado el pedido antes de devolver `expired`, y otro renueva `updated`. Esperado: ambos sobreviven y ninguna clave queda marcada.
- [ ] Añadir: 100 pedidos protegidos no impiden borrar el 101; la simulación deja iguales `Order`, `Configuration` y `UploadedFile`, y sus conteos coinciden con los de la ejecución real; `deadline` vencido no borra nada.
- [ ] En `checkout-stripe-session.test.ts`: un diseño y un pedido con fecha de hace 31 días, tras `createCheckoutSession`, ya no son borrables; si el diseño se borra antes, devuelve `not_found`.
- [ ] Ejecutar `npx vitest run --project integration tests/integration/retention-rows.test.ts tests/integration/checkout-stripe-session.test.ts`. Esperado: FALLA.
- [ ] Implementar y repetir. Esperado: PASA, y también `tests/integration/checkout.test.ts`.

**Criterios de aceptación**

1. Todas las condiciones de § 4.1 y § 4.2 aparecen en la sentencia de borrado, no solo en la selección.
2. Ningún error de Stripe termina en un borrado.
3. El pago normal no cambia para el comprador.

### Tarea 6 · Cola de archivos y archivos sueltos

Cubre M18 y spec § 4.3, § 6 y § 6.1.

**Files:**
- Create: `src/lib/retention/purge-files.ts`, `src/lib/retention/orphan-files.ts`, `tests/integration/retention-files.test.ts`

**Interfaces**
- Consumes: `PhaseContext`, `FileStore`, `loadReferencedKeys` y las constantes de archivos.
- Produces:

```ts
export function purgeFiles(ctx: PhaseContext & { files: FileStore }): Promise<{
  due: number; deleted: number; failed: number; stillReferenced: number; errorCode?: RetentionErrorCode }>
export function reconcileOrphans(ctx: PhaseContext & { files: FileStore; orphanMode: RetentionMode }): Promise<{
  found: number; queued: number; errorCode?: RetentionErrorCode }>
```

**Decisiones de esta tarea**

- `purgeFiles`: llama a `loadReferencedKeys` justo antes de cada llamada a UploadThing. Con `unparsed > 0`, `unparsed_url` y no borra. Las referenciadas vuelven a `deleteAfter = null`. Las filas con `attempts = 0` van en grupos de hasta 100; las que ya fallaron, de una en una, como máximo 20. Si la llamada lanza o devuelve `success: false`, sube `attempts`; desde 5, `console.error` con el conteo. Con `success: true`, borra las filas aunque `deletedCount` sea menor y registra la diferencia.
- `reconcileOrphans`: lista completa en memoria antes de escribir nada. Página vacía con `hasMore`, o más de 20 páginas: `listing_incomplete`. Si la base no tiene referencias o aparecen menos de la mitad: `reference_mismatch`. Con cualquier error, ni el inventario ni la cola cambian.
- `uploadedAt < 1e12` se interpreta en segundos. Fuera del intervalo de 2020-01-01 a `now`, no es candidato.
- El inventario conserva `firstSeenAt` y `keep` de las filas existentes y elimina las que ya no son candidatas.
- Pasar a la cola es una transacción: crear `UploadedFile` con `createdAt = uploadedAt` y `deleteAfter = now`, y borrar la fila de `OrphanFile`. Antes se repite `loadReferencedKeys`.

**Pasos**

- [ ] Escribir la parte de cola: borra una clave vencida y su fila; conserva la imagen que comparten un pedido borrado y otro pagado; reintenta al día siguiente tras un fallo; repetir la ejecución no falla; `deletedCount` menor se acepta; una URL no interpretable detiene la fase; en simulación `deleteFiles` no se llama y las filas no cambian.
- [ ] Escribir la parte de archivos sueltos. **No son candidatos:** referenciado, registrado, `nonprod__foto.png`, de 29 días, estados `Uploading`, `Failed` y `Deletion Pending`, y fechas de 1970 o futuras. **No pasa a la cola:** visto hace 6 días, con `keep`, con `orphanMode` en simulación.
- [ ] Añadir: `uploadedAt` en segundos y en milisegundos dan la misma fecha; base vacía, un tercio de referencias encontradas, `listFiles` que lanza y listado incompleto dejan `OrphanFile` y `UploadedFile` intactas; el segundo día conserva `firstSeenAt`; máximo de 50 por ejecución.
- [ ] Ejecutar `npx vitest run --project integration tests/integration/retention-files.test.ts`. Esperado: FALLA.
- [ ] Implementar y repetir. Esperado: PASA.

**Criterios de aceptación**

1. `git grep -n "deleteFiles" src` solo muestra `purge-files.ts` y el tipo de `types.ts`.
2. Un archivo suelto necesita al menos dos ejecuciones para borrarse, después de 7 días en el inventario.
3. Ningún registro contiene nombres ni claves.

---

## Lote 3

### Tarea 7 · Ejecución diaria, ruta y configuración

Cubre spec § 7 y § 8.

**Files:**
- Create: `src/lib/retention/run-retention.ts`, `src/app/api/cron/retention/route.ts`, `vercel.json`, `tests/integration/retention-run.test.ts`, `tests/integration/retention-route.test.ts`
- Modify: `.env.example`, `README.md`, `README.es.md`

**Interfaces**
- Consumes: las cuatro funciones de las Tareas 5 y 6, `retentionMode` y `orphanMode`.
- Produces:

```ts
export function runRetention(deps: {
  db: PrismaClient; sessions: StripeSessions; files: FileStore; env: NodeJS.ProcessEnv; now: Date
}): Promise<RetentionRun> // la fila guardada
```

**Decisiones de esta tarea**

- Orden: archivos en cola, pedidos, configuraciones, archivos sueltos. Si una fase lanza, se anota `unexpected` y siguen las demás. La fila se crea al empezar y se completa al terminar: una ejecución cortada queda con `finishedAt` nulo.
- Ruta: `GET`, `dynamic = 'force-dynamic'`, `maxDuration = 60`. Compara con `timingSafeEqual` los SHA-256 de la cabecera `Authorization` y de `Bearer ${CRON_SECRET}`. Sin secreto o sin coincidencia, 401 antes de tocar la base. Responde 200, o 500 si hay algún `errorCodes`, con el modo y los conteos.
- `vercel.json` con el contenido de spec § 7.
- `.env.example`: `CRON_SECRET=example-cron-secret`, `RETENTION_MODE=dry-run`, `RETENTION_ORPHANS=dry-run`, con un comentario en español.
- Los dos README: un punto en decisiones de ingeniería (qué se borra, comprobación con Stripe, simulación por defecto) y las variables nuevas en la ejecución local. Mismo contenido en ambos.

**Pasos**

- [ ] `retention-run.test.ts`: la segunda ejecución real borra los archivos de lo que borró la primera; un fallo de Stripe no impide las demás fases; en simulación todas las tablas salvo `RetentionRun` y `OrphanFile` quedan idénticas; ni la fila ni la salida de consola contienen el correo, la URL, la clave, el hash ni el nombre de archivo sembrados.
- [ ] `retention-route.test.ts`: 401 sin `CRON_SECRET`, sin cabecera, con otro valor y con el secreto sin `Bearer`, sin crear `RetentionRun`; 200 con el correcto; 500 con una fase fallida.
- [ ] Ejecutar `npx vitest run --project integration tests/integration/retention-run.test.ts tests/integration/retention-route.test.ts`. Esperado: FALLA.
- [ ] Implementar y repetir. Esperado: PASA.
- [ ] `npm run build`. Esperado: la ruta aparece como dinámica (`ƒ /api/cron/retention`).

**Criterios de aceptación**

1. Sin ninguna variable nueva configurada, la ruta responde 401 y no se borra nada.
2. Desplegar esta tarea no borra ningún diseño, pedido ni archivo.

---

## Lote 4

### Tarea 8 · Dependencias (T5.2)

Va sola para poder atribuir cualquier fallo a la actualización.

**Files:**
- Modify: `package.json`, `package-lock.json`

**Decisiones de esta tarea**

- Actualizar a la última versión **dentro del rango actual** (parches y menores) lo que muestra `npm outdated` en la columna *Wanted*, incluidas `next` y `eslint-config-next` a la misma versión, y `prisma` y `@prisma/client` a la misma versión.
- **Sin cambios:** `@kinde-oss/kinde-auth-nextjs` `2.4.6`, `jose` `5.4.1` y `stripe`, que se fija en `17.4.0`. Los tipos de Stripe exigen la versión de API exacta de cada menor; subirlo obligaría a cambiar la versión de API de los pagos.
- Quitar `progress`. Ajustar en `allowScripts` las versiones de los paquetes que cambien.
- Si un paquete rompe una prueba, vuelve a su versión anterior y se anota. No se modifica código para acomodarlo.

**Pasos**

- [ ] Guardar la salida de `npm outdated` y de `npm audit --omit=dev` de antes.
- [ ] Actualizar y ejecutar `npm ci` desde cero. Esperado: termina sin scripts bloqueados y con el cliente de Prisma generado.
- [ ] `npm ls next eslint-config-next prisma @prisma/client stripe jose @kinde-oss/kinde-auth-nextjs`. Esperado: versiones según lo decidido, sin `invalid`.
- [ ] Suite completa: verificaciones comunes, `npm run build`, `npx playwright install chromium`, `npm run test:e2e` y `npm run screenshots`. Esperado: todo en verde.
- [ ] Entregar la tabla de versiones y los avisos de `npm audit` restantes, cada uno con su motivo.

**Criterios de aceptación**

1. Ningún salto de versión mayor y ninguna dependencia nueva directa.
2. Las capturas en los tres viewports no muestran diferencias visibles frente a las anteriores.

---

## Lote 5 · Activación (espera un sí específico)

### Tarea 9 · Texto de privacidad

**Files:**
- Modify: `messages/es/privacy.json`, `messages/en/privacy.json`

- [ ] Sustituir `retention.body` por los textos exactos de spec § 10.
- [ ] `npx vitest run --project unit tests/unit/messages.test.ts` y `npx playwright test e2e/privacy.spec.ts`. Esperado: PASA.

**Criterios de aceptación:** los textos coinciden palabra por palabra con el spec. **No se integra** hasta que el propietario autorice el borrado real: antes sería falso.

---

## Lotes

| Lote | Tareas | Archivos que tocan | Pruebas existentes que cambia | Depende de |
| --- | --- | --- | --- | --- |
| 0 | T1 base compartida | `prisma/schema.prisma`, migración nueva, `src/config/retention.ts`, `src/lib/retention/{mode,types,file-keys,file-queue}.ts`, `tests/helpers/db.ts` | `tests/helpers/db.ts` | — |
| 1 | T2 subidas y cuota · T3 accesibilidad · T4 limpieza | T2: `src/app/api/uploadthing/core.ts`, `src/lib/configurations/{handle-upload,upload-quota}.ts` · T3: `src/app/[locale]/configure/upload/page.tsx`, `src/app/global-error.tsx`, `src/components/orders/OrdersSkeleton.tsx`, `messages/{es,en}/configure.json` · T4: `src/lib/orders/order-snapshot.ts`, `src/lib/uploadthing.ts`, `tailwind.config.ts`, `.github/dependabot.yml` | T2: `tests/integration/upload-quota.test.ts`, `tests/integration/upload-ownership.test.ts`, `tests/integration/user-provisioning.test.ts` · T3: `e2e/upload.spec.ts`, `e2e/orders.spec.ts`, `tests/unit/global-error.test.ts` · T4: `tests/unit/order-snapshot.test.ts` | Lote 0 |
| 2 | T5 pedidos y configuraciones · T6 archivos | T5: `src/lib/retention/{stripe-guard,purge-orders,purge-configurations}.ts`, `src/app/[locale]/configure/preview/actions.ts` · T6: `src/lib/retention/{purge-files,orphan-files}.ts` | T5: `tests/integration/checkout-stripe-session.test.ts` | Lote 1 |
| 3 | T7 ejecución diaria | `src/lib/retention/run-retention.ts`, `src/app/api/cron/retention/route.ts`, `vercel.json`, `.env.example`, `README.md`, `README.es.md` | — | Lote 2 |
| 4 | T8 dependencias | `package.json`, `package-lock.json` | — | Lote 3 |
| 5 | T9 texto de privacidad | `messages/{es,en}/privacy.json` | — | Lote 4 desplegado, 7 días de simulación y sí del propietario |

## Puesta en marcha (coordinador y propietario)

Cada paso necesita su sí específico. Detalle en spec § 9.

1. Antes del despliegue, comprobar **fuera de producción** con una subida de desarrollo: qué responde `deleteFiles` al repetir una clave ya borrada, la unidad de `uploadedAt` y que el prefijo `nonprod__` se ve en `listFiles`. Si algo difiere de lo supuesto, se corrige la Tarea 6 antes de seguir.
2. Merge a `main`, migración en producción, `CRON_SECRET` en Vercel, push y despliegue en simulación.
3. Siete ejecuciones con `finishedAt` y sin `errorCodes`. El propietario ve los conteos y revisa `OrphanFile`.
4. Copia manual en Neon, `RETENTION_MODE=delete`, `RETENTION_ORPHANS=delete` si aprueba la lista, y Tarea 9, en un mismo despliegue.
5. Revisar las dos primeras ejecuciones reales. Eliminar la copia a los 7 días.

Al cerrar el lote, Claude actualiza `docs/arquitectura/README.md`, que describe un estado anterior a F2, además del estado y la hoja de ruta.

## Dependencias nuevas

—
