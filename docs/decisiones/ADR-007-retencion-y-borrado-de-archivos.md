# ADR-007 · Lo abandonado se borra a los 30 días con una tarea diaria, primero en la base y después en UploadThing

[Decisiones](README.md) · [Inicio](../00-inicio.md)

**Estado:** Propuesto (2026-12-27). El propietario aprobó ese día incluir la retención en el lote 5; el mecanismo descrito aquí está pendiente de su aprobación. Detalle en el [spec](../superpowers/specs/2026-12-27-retencion-de-datos-design.md). Complementa [ADR-004](ADR-004-pedido-inmutable-en-monto-y-moneda.md), que dejó fuera limpiar los pedidos sin pagar, y [ADR-005](ADR-005-configuracion-con-dueno-y-copia-en-pedido.md), sin cambiar ninguno.

## Contexto

Los pedidos sin pagar, los diseños abandonados y sus imágenes se guardan sin límite. Los recortes sustituidos y los archivos rechazados quedan en UploadThing sin que la base los conozca. Borrar es irreversible, afecta a dos sistemas sin transacción común y puede coincidir con un pago. El proyecto usa planes gratuitos: Vercel Hobby ejecuta tareas una vez al día, no las reintenta y conserva los registros 1 hora.

## Decisión

1. **Alcance.** Se borran los pedidos sin pagar y los diseños sin pedidos tras 30 días sin actividad, y los archivos que ya nada referencia. Nunca lo pagado, las muestras ni los usuarios.
2. **Stripe decide ante la duda.** Un pedido solo se borra si Stripe confirma que no tiene cobro ni sesión viva. Si no se puede confirmar, se conserva. El borrado repite sus condiciones en la misma sentencia.
3. **Base primero, archivos después.** Una tabla `UploadedFile` registra cada archivo recibido y sirve de cola: se marca en la misma transacción que borra la fila y se elimina de UploadThing en una ejecución posterior, con reintentos. Nunca se borra un archivo que la base no conozca.
4. **Vercel Cron diario** contra una ruta protegida con `CRON_SECRET`, con límites por ejecución.
5. **Simulación por defecto.** Solo `RETENTION_MODE=delete` en producción borra. Cada ejecución deja un resumen sin datos personales en `RetentionRun`.

## Alternativas consideradas

- **Vercel Schedules:** historial, pausa y ejecución manual por tarea, pero está en beta. La ruta serviría igual, así que se puede migrar después.
- **GitHub Actions programado:** no depende de Vercel, pero duplica el secreto y añade otro sistema.
- **Comparar `listFiles` con la base:** encontraría huérfanos antiguos, pero podría borrar archivos de otro entorno que comparta la aplicación de UploadThing.
- **Borrar primero en UploadThing:** evita la cola, pero un fallo intermedio deja diseños con la imagen rota.
- **Confiar solo en `isPaid`:** más simple, pero borraría un pedido cobrado cuyo webhook falló.

## Consecuencias

- **Se gana:** los datos abandonados caducan, no se acumulan huérfanos nuevos y la cuota puede contar también los recortes.
- **Se pierde:** lo borrado no se recupera. Neon Free guarda 6 horas de historial y los archivos no tienen copia.
- **Esquema:** migración aditiva con dos tablas, `Configuration.updatedAt` e índices.
- **Pago:** `createCheckoutSession` actualiza la fecha de actividad del pedido y del diseño para cerrar la carrera con el borrado.
- **Operación:** hay un secreto más, y cambiar de modo exige volver a desplegar. Antes de cambiar las claves de Stripe hay que volver a simulación.
- **Privacidad:** el texto de `/privacy` cambia en el mismo despliegue que activa el borrado real, no antes.
- **Límites:** no se limpian los huérfanos anteriores ni los archivos cuya notificación nunca llegó.
- **Más difícil de cambiar:** Vercel considera Cron una función heredada; en algún momento habrá que migrar a Schedules.
