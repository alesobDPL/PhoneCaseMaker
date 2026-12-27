# Diseño · Retención de datos y cuota de recortes (lote 5)

[Volver al inicio](../../00-inicio.md) · [ADR-007](../../decisiones/ADR-007-retencion-y-borrado-de-archivos.md) · [ADR-004](../../decisiones/ADR-004-pedido-inmutable-en-monto-y-moneda.md) · [ADR-005](../../decisiones/ADR-005-configuracion-con-dueno-y-copia-en-pedido.md)

Estado del spec: **Aprobado** (2026-12-27), incluidas las protecciones de § 6.1, confirmadas al aprobar el plan. No autoriza implementar ni borrar nada.

**Aprobado** por el propietario (2026-12-27): que el lote 5 incluya la retención, es decir, borrar los pedidos sin pagar, las configuraciones anónimas y sus archivos tras 30 días. El propietario respondió además las preguntas de § 2 ese mismo día. Aprobó también el mecanismo de ADR-007 con esas respuestas.

**Cambio tras la revisión final, Aprobado** por el propietario (2026-12-27, encargo E51): una base sin imágenes referenciadas sigue sin borrar archivos sueltos, pero responde 200 con un aviso; se marca el tiempo agotado; y se conservan los conteos parciales. El mismo día aprobó también que el tiempo agotado responda 500 (§ 7) y qué simulaciones cuentan (§ 9, paso 3). Está en § 6, § 6.1, § 7, § 8, § 9 y § 14.

## 1. Intención

La demo guarda sin límite imágenes, diseños y pedidos que nadie terminó. Se quiere borrar lo abandonado sin tocar nunca lo pagado, y que ningún archivo se quede en UploadThing cuando ya nada lo usa.

- **Objetivos:** borrado diario automático; sin archivos sueltos en UploadThing, ni nuevos ni antiguos; límite de subidas que cuente también los recortes; `/privacy` dice lo que de verdad ocurre.
- **No objetivos:** borrar pedidos pagados, usuarios o direcciones; borrar cuentas a petición; panel de administración de la retención.
- **Sería un fracaso:** borrar un pedido cobrado, un dato de muestra o un archivo que alguien todavía ve; o activar el borrado real sin haber visto antes qué se borraría.

## 2. Respuestas del propietario (2026-12-27)

| # | Tema | Respuesta |
| --- | --- | --- |
| S1 | Borrar también los diseños sin compra **de usuarios con sesión**, con el mismo plazo | Sí |
| S2 | Contar los 30 días desde el **último uso**, no desde la creación | Sí |
| S3 | Cuota por hora, originales más recortes: 30 por visitante y 300 en total | Sí |
| S4 | Activar el borrado real solo tras 7 días de simulación sin errores, con los números a la vista, copia de la base y un sí aparte | Sí |
| S5 | Conservar sin plazo lo pagado y las cuentas, y decirlo en `/privacy` | Sí |
| S6 | Archivos sueltos de UploadThing que la base no conoce | **Borrarlos también.** Se recomendó dejarlos fuera; el propietario eligió lo contrario, avisado del riesgo si desarrollo usa la misma aplicación. Diseño en § 6.1 |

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
- Archivos que alguna fila de la base de producción referencia.
- Archivos sueltos que no hayan pasado **todas** las protecciones de § 6.1.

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
| Se borra un pedido o una configuración | En la misma transacción, se marcan las claves de sus imágenes (si el archivo es anterior a la tabla se crea la fila, con el `createdAt` del diseño o pedido para no gastar la cuota de esa hora) |

- La espera de 1 hora cubre un pago que ya leyó la configuración con el recorte antiguo y aún no creó su pedido.
- **Claves de archivos antiguos:** se extraen de `https://utfs.io/f/<clave>` y `https://<app>.ufs.sh/f/<clave>`, además de las formas antiguas `https://uploadthing.com/f/<clave>` y `https://<host>/a/<app>/<clave>`. `/samples/…` se ignora. **Si la base contiene otra URL que no se sabe interpretar, no se borra ningún archivo** en esa ejecución (`unparsed_url`): podría ser la referencia de un archivo vivo.
- `core.ts` pasa `{ key: file.key, url: file.ufsUrl }`. Absorbe la parte de T5.3 que toca `core.ts`, para no editar el archivo dos veces.
- Si UploadThing nunca llega a llamar a `onUploadComplete`, el archivo no queda registrado: lo recoge § 6.1.

### Orden y fallos parciales

Primero la base de datos y después UploadThing, nunca al revés: un fallo deja como mucho un archivo sobrante y anotado, no un diseño con la imagen rota.

En cada ejecución:

1. **Archivos** vencidos (normalmente marcados el día anterior): comprobar referencias, llamar a `UTApi.deleteFiles` y borrar las filas.
2. **Pedidos** borrables: una transacción corta por pedido.
3. **Configuraciones** borrables: una transacción corta por configuración.
4. **Archivos sueltos** (§ 6.1): inventario y, si procede, paso a la cola.

| Fallo | Resultado |
| --- | --- |
| UploadThing da error o `success: false` | Las filas quedan, `attempts` sube y se reintenta al día siguiente, de una en una. Desde 5 intentos se registra un error |
| UploadThing borra, pero falla la base | Al día siguiente se repite la petición |
| `deletedCount` menor que lo pedido con `success: true` | Se da por borrado y se registra la diferencia |
| El archivo vuelve a tener referencias | `deleteAfter = null`; no se borra |
| Stripe no responde | Se omiten los pedidos; el resto sigue |
| Una fase lanza a medias | Se anota `unexpected`, se guardan los conteos de lo ya hecho y siguen las demás fases |
| Se agotan los 45 s | No se empieza otro elemento y se anota `budget_exhausted`; la siguiente ejecución continúa |
| La función se corta | Cada paso es atómico; la siguiente ejecución continúa |

Vercel no reintenta y puede repetir u omitir una ejecución. No hace falta un bloqueo: todos los pasos son condicionales y repetirlos no cambia el resultado.

### 6.1 Archivos sueltos que la base no conoce

`UTApi.listFiles({ limit, offset })` devuelve `{ hasMore, files }` y, por archivo, `key`, `name`, `size`, `customId`, `status` y `uploadedAt` (número). **No dice de qué entorno viene cada uno.** Un archivo de desarrollo parece igual que uno huérfano, así que la seguridad depende de estas protecciones, todas obligatorias.

**Un archivo es candidato** si su estado es `Uploaded`, su clave no está en `UploadedFile` ni la referencia ninguna configuración o pedido, su nombre no empieza por `nonprod__` y se subió hace más de 30 días. Esa antigüedad excluye las subidas en curso.

**Marca de entorno.** Desde este cambio, toda subida hecha fuera de producción (`VERCEL_ENV !== 'production'`) recibe el prefijo `nonprod__` en el nombre, mediante `UTFiles` en el middleware de subida. Así, desarrollo y vistas previas quedan protegidos aunque compartan aplicación. Las subidas de desarrollo **anteriores** no llevan la marca: solo las protege la revisión de la lista.

**Lista revisable.** Los candidatos se guardan en la tabla `OrphanFile`: clave, nombre, tamaño, fecha de subida, primera y última vez vistos, y `keep`. Se llena también en simulación. El propietario la consulta en Neon y marca `keep = true` en lo que quiera conservar:

```sql
SELECT "name", "size", "uploadedAt", "firstSeenAt", "keep",
       'https://utfs.io/f/' || "key" AS "url"
FROM "OrphanFile" ORDER BY "uploadedAt";
```

Los nombres de archivo los pone el usuario y pueden ser personales: solo están en esa tabla, nunca en los registros, y la fila desaparece al pasar a la cola o cuando el archivo ya no es candidato.

**Borrado.** Solo con `RETENTION_MODE=delete`, en producción y con un segundo interruptor, `RETENTION_ORPHANS=delete`. Se toman como máximo 50 por ejecución, con `keep = false` y vistos por primera vez hace al menos 7 días. Se vuelve a comprobar que nada los referencia y pasan a `UploadedFile` con `deleteAfter = ahora`. Los borra la fase de archivos del día siguiente, que comprueba las referencias otra vez. **Hay una sola puerta de borrado en UploadThing.**

**Si la base está vacía o apunta mal:**

| Situación | Qué pasa |
| --- | --- |
| La base no referencia ningún archivo subido (vacía, recién creada o solo con muestras) | La fase se cancela con el aviso `no_references`: ni cola ni cambios en el inventario. No es un fallo |
| Base de otro entorno, o claves de otra aplicación | Se cancela (`reference_mismatch`) si menos de la mitad de los archivos que la base referencia aparecen en el listado |
| Base restaurada o cambiada por otra | Los archivos nuevos para ella tienen que esperar 7 días en la lista |
| Fallan las consultas o el listado, o este no termina en 20 páginas de 1 000 | Se cancela la fase; no se guarda un inventario parcial |
| `uploadedAt` no da una fecha entre 2020 y hoy | El archivo no es candidato |

La documentación no dice si `uploadedAt` va en segundos o milisegundos: se aceptan ambas (menor que 10¹² son segundos). El orden del listado tampoco está documentado. Un archivo que se salte entre dos páginas solo retrasa su turno.

**Coste conocido:** si producción se quedara sin ningún diseño ni pedido con archivos, la fase no limpiaría nada hasta que hubiera uno, y tampoco llenaría la lista revisable. Como responde 200, una base vacía por error solo se nota en el aviso `no_references` de `RetentionRun`.

## 7. Programación y protección

- `vercel.json` nuevo: `{ "crons": [{ "path": "/api/cron/retention", "schedule": "0 6 * * *" }] }`. En el plan Hobby se ejecuta una vez al día, en algún momento de esa hora (UTC), y solo en producción.
- Ruta `src/app/api/cron/retention/route.ts`: `GET`, `dynamic = 'force-dynamic'`, `maxDuration = 60`. El middleware de idiomas ya excluye `/api`.
- **Secreto:** `CRON_SECRET`, que Vercel envía como `Authorization: Bearer …`. Sin variable configurada, o si no coincide, responde 401 sin cuerpo útil y sin tocar la base. Se compara el hash SHA-256 de ambos valores con `timingSafeEqual`. El propietario lo genera y lo guarda en Vercel; `.env.example` lleva un valor ficticio.
- **Respuesta:** siempre el modo, los conteos y `errorCodes`. El estado depende de los códigos:

  | `errorCodes` | Estado |
  | --- | --- |
  | Vacío, o solo `no_references` | 200 |
  | Cualquier otro código, aunque también esté `no_references` | 500 |

  `budget_exhausted` responde 500: no borra de más, pero la ejecución no lo revisó todo. Vercel no reintenta, así que no provoca otra ejecución.
- **Límites por ejecución** (constantes en `src/config/retention.ts`): 100 pedidos borrados, 100 configuraciones y 200 archivos en llamadas de hasta 100, y 50 archivos sueltos pasados a la cola. Presupuesto interno de 45 s: al agotarse no se empieza otro elemento y se anota `budget_exhausted`. Alcanzar un máximo por ejecución no es agotar el tiempo y no se anota. Los pedidos se recorren por páginas, de modo que los protegidos no impidan llegar a los siguientes.

## 8. Simulación y registros

`RETENTION_MODE` (y, para los archivos sueltos, `RETENTION_ORPHANS`) admite `dry-run` y `delete`. **Cualquier otro valor, o su ausencia, es simulación.** El borrado real exige además `VERCEL_ENV === 'production'`, para que una copia local de las variables no pueda borrar.

- La simulación ejecuta las mismas consultas y las mismas comprobaciones de Stripe, que son de solo lectura. No borra diseños, pedidos ni archivos, no llama a `deleteFiles` y no cambia marcas ni intentos. Solo escribe su resumen y el inventario `OrphanFile`.
- Una configuración cuyos pedidos se borrarían todos en esa ejecución cuenta como candidata.
- Las marcas de § 6 que hace la aplicación al subir archivos se escriben en ambos modos: marcar no es borrar.

Tabla nueva `RetentionRun`, una fila por ejecución. Es necesaria porque Vercel Hobby conserva los registros solo 1 hora. Guarda el modo, el inicio, el fin, los conteos (candidatos, borrados, protegidos, fallidos) y los códigos de error, entre ellos los de § 6.1. **Sin** correos, ids de usuario, URL, claves de archivo, hashes ni direcciones. El registro de consola lleva los mismos conteos; la única excepción es el `orderId` de un cobro sin conciliar (§ 5), igual que ya hace el webhook.

- `errorCodes` guarda también el aviso `no_references`; no hay columna nueva. Se añaden dos códigos: `no_references` y `budget_exhausted`.
- **Conteos parciales.** Si una fase lanza a medias, la fila guarda lo que ya había contado, junto con `unexpected`. `filesDeleted` cuenta lo que UploadThing confirmó, aunque después falle el borrado de sus filas. Si se corta la función entera, `finishedAt` queda nulo y los conteos, en 0.

### 8.1. Vigilancia: `/api/health` (**Propuesto**, 2026-12-27, encargo E52)

`GET` público y de solo lectura para un monitor externo. Consulta `RetentionRun`, lo que prueba a la vez la base, y responde solo dos datos:

- `database`: `ok` con 200, o `error` con 503. Si falla, `retention` es `unknown`.
- `retention`, siempre con 200 porque la aplicación funciona:
  - `ok`: hay una ejecución correcta en las últimas 50 h. Correcta es terminada y sin códigos, o solo con `no_references`; vale también en simulación.
  - `failing`: no la hay y alguna ejecución empezó hace más de 50 h.
  - `pending`: el resto; por ejemplo, antes de la primera ejecución.

Las 50 h toleran un día omitido o fallido, porque Vercel no garantiza cada ejecución. `pending` no caduca si la tarea nunca llega a ejecutarse: tras el primer día hay que comprobar a mano que pasa a `ok`.

Para no mantener despierta la base, la respuesta 200 se guarda 30 minutos en la CDN y una URL con parámetros responde 400 sin consultarla. Es una protección parcial: la CDN no guarda peticiones con `Authorization` y su caché es por región. Las respuestas y los registros no llevan fechas, conteos, códigos ni mensajes de error.

## 9. Paso a producción

Cada paso necesita un sí específico del propietario.

1. Migración en producción, antes del código.
2. `CRON_SECRET` en Vercel y despliegue en simulación. `/privacy` no cambia todavía: sigue siendo cierto que no hay borrado automático.
3. Siete ejecuciones simuladas sin error. Cuentan las que tienen `finishedAt` y ningún código, o solo `no_references`; una con `budget_exhausted` no cuenta. Con `no_references` no hay lista que revisar, así que `RETENTION_ORPHANS` sigue en simulación. Claude presenta los conteos y explica cualquier número inesperado y cualquier `ordersBlocked`. El propietario revisa `OrphanFile` y marca lo que quiera conservar.
4. Una copia manual (snapshot) en Neon. El plan gratuito incluye una, y su historial de restauración es de solo 6 horas. **Los archivos no se pueden recuperar.** La copia contiene los datos borrados: se elimina a los 7 días.
5. En un mismo despliegue: `RETENTION_MODE=delete`, `RETENTION_ORPHANS=delete` si el propietario aprobó la lista, y el texto nuevo de `/privacy`. En Vercel, cambiar una variable exige volver a desplegar.
6. Revisar las dos primeras ejecuciones reales: filas el primer día, archivos el segundo.

**Freno:** *Disable Cron Jobs* en Vercel detiene la tarea sin desplegar. Antes de cambiar de cuenta o de claves de Stripe hay que volver a simulación.

## 10. Texto de `/privacy`

Sustituye a `retention.body` en el paso 5 de § 9:

- **es:** «Los diseños sin compra y los pedidos sin pagar se borran automáticamente tras 30 días sin actividad; sus imágenes, normalmente uno o dos días después. Los pedidos de prueba pagados, con su nombre y direcciones, y tu cuenta (identificador y correo) se conservan mientras la demo esté en línea.»
- **en:** "Designs without a purchase and unpaid orders are deleted automatically after 30 days without activity; their images, usually one or two days later. Paid test orders, with their name and addresses, and your account (user ID and email) are kept while the demo is online."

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
| `OrphanFile` | `key` (PK), `name`, `size`, `uploadedAt`, `firstSeenAt`, `lastSeenAt`, `keep` (falso) |
| `RetentionRun` | `id`, `mode`, `startedAt`, `finishedAt?`, conteos enteros con valor 0, `errorCodes[]` |

Sin el relleno, todas las filas parecerían recién modificadas y la simulación no mostraría nada durante 30 días. Las ediciones hechas entre la migración y el despliegue no actualizan `updatedAt`; el paso por simulación da margen de sobra. No se rellena `UploadedFile`: los archivos antiguos se registran al marcarlos.

## 13. Alternativas

| Opción | A favor | En contra |
| --- | --- | --- |
| **A. Vercel Cron + tabla de archivos (recomendada)** | Sin servicios nuevos; reintentos y cuota con una sola tabla; solo corre en producción | Una vez al día en Hobby; Vercel la llama función heredada (*legacy*) y anuncia su migración a Schedules, sin fecha en lo consultado |
| B. Vercel Schedules | Historial, pausa y ejecución manual por tarea | En beta. La ruta sería la misma: se puede migrar cambiando `vercel.json` y conservando `GET` |
| C. GitHub Actions programado | Independiente de Vercel | El secreto vive en dos sitios y depende del repositorio |
| D. Solo `listFiles` contra la base, sin registro ni lista | Una sola regla para todo | Un error de configuración borraría archivos vivos el primer día; no sirve para la cuota; la documentación desaconseja usarlo como fuente principal. Se usa solo como complemento, con § 6.1 |
| F. No tocar los archivos sueltos | Sin riesgo para otros entornos | Quedan para siempre. Descartada por el propietario (S6) |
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
- **La simulación deja idénticas todas las tablas salvo `RetentionRun` y `OrphanFile` y no llama a `deleteFiles`.** Sus conteos coinciden con los de una ejecución real sobre los mismos datos.
- Archivos sueltos: no son candidatos los referenciados, los registrados, los `nonprod__`, los de menos de 30 días, los que no están en `Uploaded` ni los de fecha imposible. No pasan a la cola con menos de 7 días en la lista, con `keep`, o sin el segundo interruptor. Se cancela con la base sin referencias, con menos de la mitad de referencias encontradas, con una URL que no se sabe interpretar o con un listado incompleto.
- Límites y presupuesto de tiempo; más de 100 protegidos no bloquean a los siguientes. El tiempo agotado deja `budget_exhausted` en la fase que deja algo sin revisar; alcanzar un máximo no.
- Una fase que lanza a medias conserva sus conteos y anota `unexpected`.
- Sin ninguna referencia: `no_references`, sin cambios en el inventario ni en la cola, y 200. Con otro código además, 500.
- Ruta: 401 sin secreto configurado, sin cabecera o con otro valor, y sin consultas a la base.
- `RetentionRun` y los registros no contienen nombres de archivo, correos, URL, claves ni hashes.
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
| `listFiles` devuelve `hasMore` y, por archivo, `key`, `name`, `size`, `customId`, `status` y `uploadedAt`. `UTFiles` permite cambiar el nombre al subir | Tipos y código instalados, `uploadthing` 7.7.4, y [File Routes](https://docs.uploadthing.com/file-routes) |
| `limit` admite hasta 100 000 y por defecto es 500. La especificación no fija un máximo de claves por llamada | [OpenAPI de UploadThing](https://api.uploadthing.com/openapi-spec.json) |
| 2 GB gratuitos compartidos entre aplicaciones | [Precios de UploadThing](https://uploadthing.com/pricing) |
| Neon Free: 6 horas de historial y 1 copia manual | [Planes de Neon](https://neon.com/docs/introduction/plans) |

**No verificado:**

- Qué responde `deleteFiles` ante una clave que ya no existe, sus límites de frecuencia y si hay un máximo real por llamada. Por eso las llamadas son de 100 como mucho. Se comprueba con un archivo de prueba, fuera de producción, antes de activar el borrado.
- Cuánto tarda en dejar de servirse un archivo borrado (caché) y si lo borrado libera cuota de inmediato.
- Cuánto tiempo conserva Stripe las sesiones antiguas en modo de prueba. Si una guardada ya no existe, el pedido se conserva.
- La unidad de `uploadedAt`, el orden de `listFiles` y si los nombres con prefijo se conservan tal cual en el listado. Se comprueba con una subida de desarrollo antes de confiar en la marca.
- El plan real de Vercel, Neon y UploadThing del proyecto, y si la aplicación de UploadThing se comparte con desarrollo u otro proyecto. No se consultó ningún servicio.

## 16. Implementación

El reparto en tareas está en el [plan del lote 5](../plans/2026-12-27-lote-5-retencion-y-limpieza.md). Queda a criterio del implementador la organización interna de cada módulo y las consultas, siempre que cumplan § 4 a § 8.
