# ADR-007 · Lo abandonado se borra a los 30 días con una tarea diaria, primero en la base y después en UploadThing

[Decisiones](README.md) · [Inicio](../00-inicio.md)

**Estado:** **Aprobado** (2026-12-27). El propietario aprobó ese día el mecanismo y pidió borrar también los archivos sueltos; las protecciones concretas de esa parte (spec § 6.1) se redactaron después y quedaron aprobadas con el plan. Detalle en el [spec](../superpowers/specs/2026-12-27-retencion-de-datos-design.md). Complementa [ADR-004](ADR-004-pedido-inmutable-en-monto-y-moneda.md), que dejó fuera limpiar los pedidos sin pagar, y [ADR-005](ADR-005-configuracion-con-dueno-y-copia-en-pedido.md), sin cambiar ninguno.

## Contexto

Los pedidos sin pagar, los diseños abandonados y sus imágenes se guardan sin límite. Los recortes sustituidos y los archivos rechazados quedan en UploadThing sin que la base los conozca. Borrar es irreversible, afecta a dos sistemas sin transacción común y puede coincidir con un pago. El proyecto usa planes gratuitos: Vercel Hobby ejecuta tareas una vez al día, no las reintenta y conserva los registros 1 hora.

## Decisión

1. **Alcance.** Se borran los pedidos sin pagar y los diseños sin pedidos tras 30 días sin actividad, y los archivos que ya nada referencia. Nunca lo pagado, las muestras ni los usuarios.
2. **Stripe decide ante la duda.** Un pedido solo se borra si Stripe confirma que no tiene cobro ni sesión viva. Si no se puede confirmar, se conserva. El borrado repite sus condiciones en la misma sentencia.
3. **Base primero, archivos después.** Una tabla `UploadedFile` registra cada archivo recibido y sirve de cola: se marca en la misma transacción que borra la fila y se elimina de UploadThing en una ejecución posterior, con reintentos. La fase de archivos comprueba las referencias justo antes de borrar.
4. **Los archivos sueltos también se borran** (decisión del propietario). Lo que UploadThing lista y la base de producción no conoce pasa primero por un inventario revisable, `OrphanFile`. Solo entra en la cola con más de 30 días de antigüedad, 7 días en el inventario, sin la marca de «conservar» y con un interruptor propio, `RETENTION_ORPHANS=delete`. Las subidas de fuera de producción se marcan en el nombre y se excluyen. Si la base no reconoce al menos la mitad de sus propios archivos en el listado, no se toca ninguno.
5. **Vercel Cron diario** contra una ruta protegida con `CRON_SECRET`, con límites por ejecución.
6. **Simulación por defecto.** Solo `RETENTION_MODE=delete` en producción borra. Cada ejecución deja un resumen sin datos personales en `RetentionRun`.

## Alternativas consideradas

- **Vercel Schedules:** historial, pausa y ejecución manual por tarea, pero está en beta. La ruta serviría igual, así que se puede migrar después.
- **GitHub Actions programado:** no depende de Vercel, pero duplica el secreto y añade otro sistema.
- **No tocar los archivos sueltos:** era la recomendación inicial, porque el listado no distingue entornos. El propietario la descartó: quedarían para siempre.
- **Borrar todo lo que `listFiles` muestre y la base no conozca, sin inventario ni espera:** más simple, pero una base vacía o mal apuntada borraría archivos vivos el primer día.
- **Aplicación de UploadThing aparte para desarrollo:** separa los entornos de raíz y es compatible con esta decisión. No protege las subidas de desarrollo ya hechas y depende de configuración externa.
- **Borrar primero en UploadThing:** evita la cola, pero un fallo intermedio deja diseños con la imagen rota.
- **Confiar solo en `isPaid`:** más simple, pero borraría un pedido cobrado cuyo webhook falló.

## Consecuencias

- **Se gana:** los datos abandonados caducan, no quedan archivos sueltos y la cuota puede contar también los recortes.
- **Se pierde:** lo borrado no se recupera. Neon Free guarda 6 horas de historial y los archivos no tienen copia.
- **Esquema:** migración aditiva con tres tablas (`UploadedFile`, `OrphanFile` y `RetentionRun`), `Configuration.updatedAt` e índices.
- **Pago:** `createCheckoutSession` actualiza la fecha de actividad del pedido y del diseño para cerrar la carrera con el borrado.
- **Operación:** hay un secreto y dos interruptores más, y cambiar de modo exige volver a desplegar. Antes de cambiar las claves de Stripe hay que volver a simulación.
- **Privacidad:** el texto de `/privacy` cambia en el mismo despliegue que activa el borrado real, no antes.
- **Riesgo aceptado:** si desarrollo comparte la aplicación de UploadThing, sus subidas anteriores a la marca aparecerán en el inventario y se borrarán salvo que el propietario las conserve.
- **Inventario con nombres de archivo:** los pone el usuario y pueden ser personales. No salen de esa tabla y se eliminan con el archivo.
- **Más difícil de cambiar:** Vercel considera Cron una función heredada; en algún momento habrá que migrar a Schedules.
