# Diseño · Retención de datos y cuota de recortes (lote 5)

[Volver al inicio](../../00-inicio.md) · [ADR-007](../../decisiones/ADR-007-retencion-y-borrado-de-archivos.md) · [ADR-004](../../decisiones/ADR-004-pedido-inmutable-en-monto-y-moneda.md) · [ADR-005](../../decisiones/ADR-005-configuracion-con-dueno-y-copia-en-pedido.md)

Estado del spec: **Propuesto** (2026-12-27). No autoriza escribir el plan, implementar ni borrar nada.

**Aprobado** por el propietario (2026-12-27): que el lote 5 incluya la retención, es decir, borrar los pedidos sin pagar, las configuraciones anónimas y sus archivos tras 30 días. Todo lo demás de este documento es **Propuesto**, incluidos los supuestos de § 2.

## 1. Intención

La demo guarda sin límite imágenes, diseños y pedidos que nadie terminó. Se quiere borrar lo abandonado sin tocar nunca lo pagado, y que ningún archivo se quede en UploadThing cuando ya nada lo usa.

- **Objetivos:** borrado diario automático; sin archivos huérfanos nuevos; límite de subidas que cuente también los recortes; `/privacy` dice lo que de verdad ocurre.
- **No objetivos:** borrar pedidos pagados, usuarios o direcciones; borrar cuentas a petición; limpiar los huérfanos anteriores a este cambio; panel de administración de la retención.
- **Sería un fracaso:** borrar un pedido cobrado, un dato de muestra o un archivo que alguien todavía ve; o activar el borrado real sin haber visto antes qué se borraría.

## 2. Supuestos que el propietario debe confirmar

| # | Supuesto (**Propuesto**) | Si la respuesta es no |
| --- | --- | --- |
| S1 | También se borran los diseños **de usuarios con sesión** que no tengan ningún pedido, con el mismo plazo. Iniciar el pago asigna el diseño al usuario; sin esta regla, al borrar un pedido sin pagar su imagen quedaría para siempre | Se añade `userId: null` a la regla de § 4.2 y cambia el texto de `/privacy` |
| S2 | Los 30 días cuentan desde la **última actividad**, no desde la creación | Se usa `createdAt`; se podría borrar un diseño editado ayer |
| S3 | Cuota de subidas por hora, originales más recortes: 30 por visitante y 300 en total | Se cambian dos constantes |
| S4 | El borrado real se activa tras 7 ejecuciones diarias simuladas correctas y con un sí específico | Se ajusta § 9 |
| S5 | Los pedidos pagados, sus direcciones y las cuentas se conservan sin plazo, y `/privacy` lo dice | Necesita otro diseño |

## 3. Punto de partida (código actual)

- `Configuration` tiene `createdAt`, pero no fecha de última modificación. `Order` tiene `createdAt` y `updated` (`@updatedAt`).
- La cookie del visitante anónimo dura 30 días y no se renueva. Un diseño anónimo con más de 30 días ya es inaccesible para quien lo creó.
- Las configuraciones anteriores a ADR-005 recibieron como `createdAt` el momento de esa migración. Por eso **vencerán todas a la vez**, unos 30 días después de ella: la primera simulación puede mostrar un número alto.
- `Order.configurationId` es `ON DELETE RESTRICT`: PostgreSQL impide borrar una configuración que tenga pedidos.
- El pedido copia las URL de los archivos de la configuración (ADR-005): **un mismo archivo puede tener varias referencias**.
- `createCheckoutSession` reutiliza un pedido sin pagar equivalente, sea cual sea su antigüedad. `stripeSessionId` guarda solo la última sesión, y es nulo en los pedidos anteriores a esa columna.
- El webhook, si no encuentra el pedido, responde `ignored`: un pago de un pedido borrado se perdería.
- `completeUpload` recibe solo la URL. Un archivo rechazado o un recorte sustituido no deja registro.
- El seed crea configuraciones y pedidos pagados `isSample` con imágenes `/samples/…`, que son archivos del repositorio, no de UploadThing.

## 4. Qué se borra y qué jamás

### 4.1 Pedidos

Un pedido es borrable solo si cumple **todo**:

1. `isPaid = false`, `isSample = false`, `Status = awaiting_shipment`, sin dirección de envío ni de facturación.
2. `updated` anterior a hace 30 días.
3. Stripe confirma que no hay cobro ni sesión viva (§ 5).

### 4.2 Configuraciones

Una configuración es borrable solo si cumple **todo**:

1. No tiene ningún pedido, pagado o no.
2. `updatedAt` (columna nueva) anterior a hace 30 días.
3. Ni `imageUrl` ni `croppedImageUrl` empiezan por `/samples/`.

### 4.3 Archivos

Un archivo se borra solo si está marcado en la tabla `UploadedFile` (§ 6), su espera venció y, en ese momento, **ninguna** configuración ni pedido lo referencia, comparando por clave y no por URL completa.

### 4.4 Jamás

- Pedidos pagados, sus configuraciones, sus archivos y sus direcciones.
- Datos de muestra (`isSample`, `/samples/…`).
- Filas de `User`.
- Archivos que la base de datos no conoce. **La tarea no usa `listFiles` para decidir borrados:** si la misma aplicación de UploadThing se usa en desarrollo o en otra base, sus archivos parecerían huérfanos.

Las reglas valen igual con `DEMO_MODE` activado o no.

## 5. Carrera con Stripe

Las sesiones de Checkout duran 24 horas por defecto y como máximo; el código no fija `expires_at`. Un pedido sin actividad durante 30 días no debería tener una sesión viva, pero sí puede tener un **cobro cuyo webhook falló**. Por eso se pregunta a Stripe antes de borrar.

Por cada ejecución, con los pedidos candidatos:

1. `checkout.sessions.list({ status: 'complete', created: { gte: <createdAt más antiguo de los candidatos> } })`. Protege todo pedido cuyo id aparezca en `metadata.orderId`. Cubre los pedidos sin `stripeSessionId` y las sesiones que fueron sustituidas.
2. `checkout.sessions.list({ status: 'open' })`. Misma protección.
3. Para cada candidato con `stripeSessionId`, `checkout.sessions.retrieve`. Solo `status === 'expired'` permite borrar.

Ante la duda, **no se borra**: error de red, sesión inexistente (por ejemplo, claves de otra cuenta), estado desconocido o más de 20 páginas de 100 en una lista. Un fallo en las listas cancela la fase de pedidos de esa ejecución; un fallo en un `retrieve` protege solo ese pedido.

Un pedido con sesión `complete` y `isPaid = false` es un cobro sin conciliar: se conserva, se cuenta en `ordersBlocked` y se registra un error con su `orderId`. La tarea no lo marca como pagado.

**Cierre de la carrera en la base de datos:**

- El borrado es una sola sentencia que repite las condiciones: `DELETE … WHERE id = ? AND isPaid = false AND isSample = false AND updated < corte`. Si el webhook gana, PostgreSQL vuelve a evaluar la condición tras esperar el bloqueo y no borra.
- **Cambio en `createCheckoutSession`:** al reutilizar un pedido, dentro de la transacción que ya existe, se actualiza `updated`. Al empezar, se actualiza `updatedAt` de la configuración con la misma condición de dueño; si no afecta a ninguna fila, devuelve `not_found`. Así, un pago iniciado un instante antes hace fallar la condición del borrado.
- Si el borrado gana, el comprador recibe `not_found` o vuelve a crear el pedido. Nunca hay una sesión pagable de un pedido borrado: el código actual ya expira la sesión y no entrega su URL cuando no puede guardarla en el pedido.

## 6. Archivos: registro, marca y borrado

Tabla nueva `UploadedFile`: una fila por archivo que nuestra aplicación recibió. Resuelve a la vez la cuota, los archivos rechazados, los recortes sustituidos y la cola de borrado.

| Momento | Qué se escribe |
| --- | --- |
| Llega `onUploadComplete`, antes de validar | Fila con la clave, el dueño y `deleteAfter = ahora + 1 h` |
| Imagen válida y guardada en la configuración | En la misma transacción, `deleteAfter = null` |
| Imagen rechazada, configuración ya no editable o corte a mitad | Nada más: la fila ya está marcada |
| Recorte sustituido | En la misma transacción, con la configuración bloqueada (`SELECT … FOR UPDATE`), se marca la clave anterior |
| Se borra un pedido o una configuración | En la misma transacción, se marcan las claves de sus imágenes (se crea la fila si el archivo es anterior a la tabla) |

- La espera de 1 hora cubre un pago que ya leyó la configuración con el recorte antiguo y aún no creó su pedido.
- **Claves de archivos antiguos:** se extraen de `https://utfs.io/f/<clave>` y `https://<app>.ufs.sh/f/<clave>`. Cualquier otra URL se ignora.
- `core.ts` pasa `{ key: file.key, url: file.ufsUrl }`. Absorbe la parte de T5.3 que toca `core.ts`, para no editar el archivo dos veces.
- **Límite conocido:** si UploadThing nunca llega a llamar a `onUploadComplete`, el archivo no queda registrado.

### Orden y fallos parciales

Primero la base de datos y después UploadThing, nunca al revés: un fallo deja como mucho un archivo sobrante y anotado, no un diseño con la imagen rota.

En cada ejecución:

1. **Archivos** vencidos (normalmente marcados el día anterior): comprobar referencias, llamar a `UTApi.deleteFiles` y borrar las filas.
2. **Pedidos** borrables: una transacción corta por pedido.
3. **Configuraciones** borrables: una transacción corta por configuración.

| Fallo | Resultado |
| --- | --- |
| UploadThing da error o `success: false` | Las filas quedan, `attempts` sube y se reintenta al día siguiente, de una en una. Desde 5 intentos se registra un error |
| UploadThing borra, pero falla la base | Al día siguiente se repite la petición |
| `deletedCount` menor que lo pedido con `success: true` | Se da por borrado y se registra la diferencia |
| El archivo vuelve a tener referencias | `deleteAfter = null`; no se borra |
| Stripe no responde | Se omiten los pedidos; el resto sigue |
| La función se corta | Cada paso es atómico; la siguiente ejecución continúa |

Vercel no reintenta y puede repetir u omitir una ejecución. No hace falta un bloqueo: todos los pasos son condicionales y repetirlos no cambia el resultado.

## 7. Programación y protección

- `vercel.json` nuevo: `{ "crons": [{ "path": "/api/cron/retention", "schedule": "0 6 * * *" }] }`. En el plan Hobby se ejecuta una vez al día, en algún momento de esa hora (UTC), y solo en producción.
- Ruta `src/app/api/cron/retention/route.ts`: `GET`, `dynamic = 'force-dynamic'`, `maxDuration = 60`. El middleware de idiomas ya excluye `/api`.
- **Secreto:** `CRON_SECRET`, que Vercel envía como `Authorization: Bearer …`. Sin variable configurada, o si no coincide, responde 401 sin cuerpo útil y sin tocar la base. Se compara el hash SHA-256 de ambos valores con `timingSafeEqual`. El propietario lo genera y lo guarda en Vercel; `.env.example` lleva un valor ficticio.
- **Respuesta:** 200 con el modo y los conteos; 500 si falló alguna fase.
- **Límites por ejecución** (constantes en `src/config/retention.ts`): 100 pedidos borrados, 100 configuraciones y 200 archivos en llamadas de hasta 100. Presupuesto interno de 45 s: al agotarse no se empieza otro elemento. Los pedidos se recorren por páginas, de modo que los protegidos no impidan llegar a los siguientes.

## 8. Simulación y registros

`RETENTION_MODE` admite `dry-run` y `delete`. **Cualquier otro valor, o su ausencia, es simulación.** El borrado real exige además `VERCEL_ENV === 'production'`, para que una copia local de las variables no pueda borrar.

- La simulación ejecuta las mismas consultas y las mismas comprobaciones de Stripe, que son de solo lectura. No borra filas ni archivos, no llama a `deleteFiles` y no cambia marcas ni intentos. Solo escribe su resumen.
- Una configuración cuyos pedidos se borrarían todos en esa ejecución cuenta como candidata.
- Las marcas de § 6 que hace la aplicación al subir archivos se escriben en ambos modos: marcar no es borrar.

Tabla nueva `RetentionRun`, una fila por ejecución. Es necesaria porque Vercel Hobby conserva los registros solo 1 hora. Guarda el modo, el inicio, el fin, los conteos (candidatos, borrados, protegidos, fallidos) y un código de error. **Sin** correos, ids de usuario, URL, claves de archivo, hashes ni direcciones. El registro de consola lleva los mismos conteos; la única excepción es el `orderId` de un cobro sin conciliar (§ 5), igual que ya hace el webhook.

## 9. Paso a producción

Cada paso necesita un sí específico del propietario.

1. Migración en producción, antes del código.
2. `CRON_SECRET` en Vercel y despliegue en simulación. `/privacy` no cambia todavía: sigue siendo cierto que no hay borrado automático.
3. Siete ejecuciones simuladas sin error. Claude presenta los conteos y explica cualquier número inesperado y cualquier `ordersBlocked`.
4. Una copia manual (snapshot) en Neon. El plan gratuito incluye una, y su historial de restauración es de solo 6 horas. **Los archivos no se pueden recuperar.** La copia contiene los datos borrados: se elimina a los 7 días.
5. En un mismo despliegue: `RETENTION_MODE=delete` y el texto nuevo de `/privacy`. En Vercel, cambiar una variable exige volver a desplegar.
6. Revisar las dos primeras ejecuciones reales: filas el primer día, archivos el segundo.

**Freno:** *Disable Cron Jobs* en Vercel detiene la tarea sin desplegar. Antes de cambiar de cuenta o de claves de Stripe hay que volver a simulación.

## 10. Texto de `/privacy`

Sustituye a `retention.body` en el paso 5 de § 9 (con S1 y S5 confirmados):

- **es:** «Los diseños sin compra y los pedidos sin pagar se borran automáticamente tras 30 días sin actividad; sus imágenes, normalmente uno o dos días después. Los pedidos de prueba pagados, con su nombre y direcciones, y tu cuenta (identificador y correo) se conservan mientras la demo esté en línea.»
- **en:** "Designs without a purchase and unpaid orders are deleted automatically after 30 days without activity; their images, usually one or two days later. Paid test orders, with their name and addresses, and your account (user ID and email) are kept while the demo is online."

Si S1 es no, «Los diseños sin compra» pasa a «Los diseños creados sin iniciar sesión».

## 11. Cuota de subidas

- Se mantiene el límite actual de diseños nuevos: 10 por visitante y 200 en total por hora.
- Se añade un límite sobre `UploadedFile` para **toda** subida, también la de recortes: 30 por visitante y 300 en total por hora (S3). El visitante se identifica por el hash de su cookie o, con sesión, también por su `userId`.
- Se rechaza con el mismo `FORBIDDEN` y el mismo mensaje genérico de hoy.
- **Límites conocidos:** se cuenta al completar la subida, así que varias simultáneas pueden superar un poco el tope; y borrar la cookie reinicia el conteo por visitante, no el total. El almacenamiento gratuito de UploadThing es de 2 GB compartidos entre las aplicaciones de la cuenta.

## 12. Migración

Una sola migración **aditiva**, junto a los índices de T5.1, para tocar `schema.prisma` una vez. El código actual sigue funcionando con ella.

| Tabla | Cambio |
| --- | --- |
| `Configuration` | `updatedAt DateTime @default(now()) @updatedAt`; relleno `updatedAt = createdAt`; índices `createdAt` (T5.1) y `updatedAt` |
| `Order` | Índices `(userId, isPaid, createdAt)` y `configurationId` (T5.1), y `(isPaid, updated)` |
| `UploadedFile` | `key` (PK), `ownerTokenHash?`, `userId?` (sin clave foránea), `createdAt`, `deleteAfter?`, `attempts` (0). Índices `(ownerTokenHash, createdAt)`, `(userId, createdAt)`, `createdAt` y `deleteAfter` |
| `RetentionRun` | `id`, `mode`, `startedAt`, `finishedAt?`, conteos enteros con valor 0, `errorCode?` |

Sin el relleno, todas las filas parecerían recién modificadas y la simulación no mostraría nada durante 30 días. Las ediciones hechas entre la migración y el despliegue no actualizan `updatedAt`; el paso por simulación da margen de sobra. No se rellena `UploadedFile`: los archivos antiguos se registran al marcarlos.

## 13. Alternativas

| Opción | A favor | En contra |
| --- | --- | --- |
| **A. Vercel Cron + tabla de archivos (recomendada)** | Sin servicios nuevos; reintentos y cuota con una sola tabla; solo corre en producción | Una vez al día en Hobby; Vercel la llama función heredada (*legacy*) y anuncia su migración a Schedules, sin fecha en lo consultado |
| B. Vercel Schedules | Historial, pausa y ejecución manual por tarea | En beta. La ruta sería la misma: se puede migrar cambiando `vercel.json` y conservando `GET` |
| C. GitHub Actions programado | Independiente de Vercel | El secreto vive en dos sitios y depende del repositorio |
| D. Sin tabla: comparar `listFiles` con la base | Encuentra también huérfanos antiguos | Puede borrar archivos de otro entorno; la documentación desaconseja usar `listFiles` como fuente principal |
| E. Borrar primero en UploadThing | No necesita cola | Un fallo intermedio deja diseños con la imagen rota |

## 14. Pruebas

**Unitarias:** extracción de la clave (`utfs.io`, `*.ufs.sh`, `/samples/…`, otros dominios, URL inválida); modo (ausente, mal escrito, `delete` fuera de producción); comparación del secreto.

**Integración** (PostgreSQL real; Stripe y UploadThing simulados):

- Se conservan, aunque tengan años: pedido pagado con su configuración y sus archivos, muestras del seed, pedido con dirección, y filas con 29 días.
- Se borran con más de 30 días: pedido sin pagar con sesión `expired`, configuración anónima y, con S1, la de un usuario sin pedidos.
- Se protege el pedido con sesión `open`, `complete`, inexistente o con error de red, y el que solo aparece en la lista por `metadata.orderId`.
- Carrera: el webhook marca pagado entre la selección y el borrado; el pago reutiliza el pedido entre ambos. El pedido sobrevive.
- Archivo compartido entre un pedido borrado y otro pagado: no se borra.
- `deleteFiles` falla y al día siguiente funciona; ejecución repetida; corte tras el borrado en UploadThing.
- **La simulación deja idénticas todas las tablas salvo `RetentionRun` y no llama a `deleteFiles`.** Sus conteos coinciden con los de una ejecución real sobre los mismos datos.
- Límites y presupuesto de tiempo; más de 100 protegidos no bloquean a los siguientes.
- Ruta: 401 sin secreto configurado, sin cabecera o con otro valor, y sin consultas a la base.
- `RetentionRun` y los registros no contienen correos, URL, claves ni hashes.
- Subidas: rechazo marcado, recorte sustituido marcado, dos recortes simultáneos dejan una sola clave viva y cuota de recortes. Cambia el caso de `tests/integration/upload-quota.test.ts` que hoy fija que el recorte no consulta la cuota.
- Migración en base limpia y con datos; `migrate diff` sin diferencias.

**e2e:** `privacy.spec.ts` lee los textos de los mensajes; los flujos de subida, diseño y pago siguen en verde.

## 15. Verificado y no verificado (2026-12-27)

| Dato | Fuente |
| --- | --- |
| Hobby: una vez al día, precisión de una hora, solo producción, sin reintentos, posibles duplicados u omisiones; `CRON_SECRET` como `Bearer`; función heredada | [Límites](https://vercel.com/docs/cron-jobs/usage-and-pricing) y [gestión](https://vercel.com/docs/cron-jobs/manage-cron-jobs) de Vercel Cron |
| Schedules está en beta en todos los planes | [Vercel Schedules](https://vercel.com/docs/schedules) |
| Duración máxima de 300 s en Hobby con Fluid Compute; registros durante 1 hora | [Duración](https://vercel.com/docs/functions/configuring-functions/duration) y [registros](https://vercel.com/docs/logs/runtime) |
| `expires_at`: entre 30 minutos y 24 horas, por defecto 24. Solo una sesión `open` se puede expirar | [Crear](https://docs.stripe.com/api/checkout/sessions/create) y [expirar](https://docs.stripe.com/api/checkout/sessions/expire) en Stripe |
| Webhooks: hasta 3 días de reintentos en modo real, 3 intentos en unas horas en pruebas; reenvío manual hasta 30 días | [Webhooks de Stripe](https://docs.stripe.com/webhooks) |
| `sessions.list` admite `created` y `status`; `status` es `complete`, `expired` u `open` | Tipos instalados, `stripe` 17.4.0 |
| `deleteFiles(keys)` devuelve `{ success, deletedCount }`; `file.key` y `file.ufsUrl` existen y `file.url` está obsoleto | Tipos instalados, `uploadthing` 7.7.4 |
| La especificación no fija un máximo de claves por llamada | [OpenAPI de UploadThing](https://api.uploadthing.com/openapi-spec.json) |
| 2 GB gratuitos compartidos entre aplicaciones | [Precios de UploadThing](https://uploadthing.com/pricing) |
| Neon Free: 6 horas de historial y 1 copia manual | [Planes de Neon](https://neon.com/docs/introduction/plans) |

**No verificado:**

- Qué responde `deleteFiles` ante una clave que ya no existe, sus límites de frecuencia y si hay un máximo real por llamada. Por eso las llamadas son de 100 como mucho. Se comprueba con un archivo de prueba, fuera de producción, antes de activar el borrado.
- Cuánto tarda en dejar de servirse un archivo borrado (caché) y si lo borrado libera cuota de inmediato.
- Cuánto tiempo conserva Stripe las sesiones antiguas en modo de prueba. Si una guardada ya no existe, el pedido se conserva.
- El plan real de Vercel, Neon y UploadThing del proyecto, y si la aplicación de UploadThing se comparte con desarrollo. No se consultó ningún servicio.

## 16. Reparto orientativo para el plan

1. **Base compartida:** migración con T5.1, `src/config/retention.ts` y extracción de claves.
2. **Subidas y cuota:** `core.ts`, `handle-upload.ts` y `upload-quota.ts`; incluye la parte de T5.3 en `core.ts`.
3. **Tarea de retención:** módulo en `src/lib/retention/`, ruta, `vercel.json`, `.env.example` y el cambio en `createCheckoutSession`.
4. **Activación:** texto de `/privacy`, en un commit aparte que se despliega en el paso 5 de § 9.

Las tareas 2 y 3 dependen de la 1 y no comparten archivos. Queda a criterio del implementador la organización interna del módulo y las consultas, siempre que cumplan § 4 a § 8.
