# ADR-005 · Cada configuración tiene un dueño y el pedido guarda una copia de lo que se fabrica

[Decisiones](README.md) · [Inicio](../00-inicio.md)

**Estado:** Propuesto (2026-11-27), pendiente de aprobación del propietario. Amplía [ADR-004](ADR-004-pedido-inmutable-en-monto-y-moneda.md) sin contradecirlo. No cambia [ADR-002](ADR-002-multimoneda-lista-fija-unidad-menor.md) ni [ADR-003](ADR-003-verificacion-de-sesion.md).

## Contexto

Una `Configuration` (imagen, modelo, color, material y acabado) se crea al subir una imagen, sin sesión, y se identifica solo por su id. Hoy:

- Cualquiera que conozca el id puede leerla en las páginas de diseño y vista previa, cambiar sus opciones con la acción de guardar o reemplazar su imagen recortada con la subida. No hay dueño que comprobar.
- El `Order` guarda una referencia a la configuración, no sus datos. Si la configuración cambia después de pagar, el panel, la página de gracias y la fabricación muestran algo distinto de lo que se cobró.

ADR-004 ya fijó que un pedido no cambia de monto ni de moneda. Falta lo mismo para lo que se fabrica.

## Decisión

1. **Dueño.** Cada configuración tiene un dueño:
   - un usuario con sesión (`userId`, que es el `sub` de Kinde), o
   - mientras es anónima, un token de invitado guardado en una cookie `httpOnly`; en la base solo se guarda su hash (`guestTokenHash`), nunca el token.
   Al iniciar el pago con sesión, una configuración anónima cuyo token coincide pasa a ser del usuario.
2. **Edición.** Solo el dueño puede leer la configuración en diseño y vista previa, cambiar sus opciones o su imagen, y solo mientras no exista un pedido pagado de esa configuración. Un usuario con sesión distinto del dueño nunca tiene acceso. Si no es el dueño, la respuesta es "no encontrado", sin revelar que existe.
3. **Copia inmutable en el pedido.** `Order` guarda una copia de las opciones de fabricación: modelo, color, material, acabado, imagen original e imagen recortada. Se escribe en la misma operación que crea el pedido y no se modifica después.
4. **Lectores.** El panel, la página de gracias, Mis pedidos y la fabricación leen esa copia, no la configuración. El precio se calcula desde la copia.
5. **Pago con configuración incompleta.** Si falta alguno de esos datos, no se crea pedido ni sesión de Stripe (error `incomplete`).

## Alternativas consideradas

- **Solo bloquear la configuración al pagar, sin copia:** impide la edición posterior, pero el pedido sigue dependiendo de otra tabla, y cualquier error futuro de permisos vuelve a cambiar lo cobrado. Descartada.
- **Configuración inmutable (cada cambio crea una nueva):** evita la copia, pero multiplica filas y rompe el flujo actual de diseño (un id que se edita varias veces antes de pagar). Descartada.
- **Exigir sesión para configurar:** resuelve el dueño sin cookie, pero obliga a iniciar sesión antes de probar el diseño, cosa que hoy no pasa. Descartada.
- **Token en la URL o en `localStorage`:** se filtra en el historial, en el `Referer` y a cualquier script de la página. Descartada en favor de la cookie `httpOnly`.
- **Guardar una copia en JSON:** menos columnas, pero sin tipos ni enums de Prisma y más difícil de consultar. Descartada: columnas explícitas con los mismos enums.

## Migración

Una sola migración **aditiva**, que se aplica antes de desplegar el código nuevo. El código actual sigue funcionando con ella porque todas las columnas nuevas admiten nulo o tienen valor por defecto.

- `Configuration`: `userId` (opcional, con relación a `User`), `guestTokenHash` (opcional) y `createdAt` (con valor por defecto), más índices.
- `Order`: `model`, `color`, `material`, `finish`, `imageUrl` y `croppedImageUrl`, todas opcionales.
- **Relleno de datos existentes**, en SQL dentro de la misma migración:
  - Cada pedido copia los datos actuales de su configuración. Es la mejor aproximación disponible: no hay historial de cambios anteriores.
  - Cada configuración con pedidos toma como dueño al usuario de su primer pedido pagado o, si no hay, al de su primer pedido.
  - Las configuraciones sin pedidos ni dueño quedan inaccesibles: el visitante sube la imagen otra vez. Es un costo aceptado.
- Las configuraciones de ejemplo del seed se crean con su copia en el pedido y sin dueño.

## Consecuencias

- **Permisos:** el id de una configuración deja de ser una credencial. La acción de guardar, la subida, el diseño, la vista previa y el pago comprueban el dueño.
- **Cookie nueva:** el sitio emite una cookie técnica (`httpOnly`, `SameSite=Lax`, `Secure` en producción, 30 días) al entrar al configurador. Si el visitante la borra, pierde el acceso a sus configuraciones anónimas.
- **Pedidos:** lo que se ve y se fabrica es lo que se cobró. Un pedido sin pagar se reutiliza solo si coinciden moneda, monto (ADR-004) y la copia de fabricación. Si no, se crea otro.
- **Esquema:** hay datos duplicados a propósito entre `Configuration` y `Order`. La configuración es el borrador; el pedido, el registro.
- **Pruebas:** las ayudas de prueba, el seed y los fixtures e2e crean pedidos con la copia. Se añaden pruebas de dueño, de bloqueo tras el pago y de la copia.

## Relación con ADR-004

ADR-004 hace inmutables el monto y la moneda de un pedido. Este ADR extiende esa regla a las opciones de fabricación y calcula el precio desde la misma copia. Ninguno de los dos cambia el otro.
