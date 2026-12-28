# ADR-006 · Respuesta de las páginas privadas sin sesión o sin acceso

[Decisiones](README.md) · [Inicio](../00-inicio.md)

**Estado:** **Aprobado** (2026-12-26)

## Contexto

Los tokens de Kinde no se renuevan ([ADR-003](ADR-003-verificacion-de-sesion.md)), así que la sesión puede caducar mientras el comprador paga en Stripe. Al volver a la página de gracias veía «no encontrado» aunque el pago hubiera salido bien.

Además, las páginas Diseño, Vista previa, Gracias y Panel tienen un `loading.tsx`. Con él, Next.js empieza a responder antes de que la página decida qué mostrar, y el código HTTP ya no puede cambiar a 404 después.

## Decisión

1. **Página de gracias.** Con `orderId` y sin sesión, pide iniciar sesión sin consultar la base de datos y muestra la misma pantalla exista o no el pedido. Sin `orderId`, o con sesión y un pedido ajeno o inexistente, muestra «no encontrada» sin distinguir los casos. La acción que consulta el estado del pago sigue respondiendo 404 sin sesión, con pedido inexistente o ajeno.
2. **Código HTTP.** Diseño, Vista previa, Gracias y Panel responden 200 aunque muestren «no encontrada», y sus redirecciones las completa el navegador. Las rutas que no existen siguen dando 404 real.

## Alternativas consideradas

- **Mantener el 404 sin sesión:** no revela nada, pero el comprador cuya sesión caducó durante el pago no sabe qué pasó ni cómo seguir.
- **Quitar `loading.tsx`:** conserva el código HTTP exacto, pero la espera vuelve a mostrar una pantalla en blanco mientras se consulta la base.
- **Comprobar el acceso en el middleware:** devolvería el código correcto antes de renderizar, pero añade consultas a cada petición y otra pieza a la cadena de next-intl.

## Consecuencias

- Quien no tiene sesión no puede saber si un pedido existe: ni por el texto, ni por el código, ni por el tiempo de consulta. El único dato que cambia es el `orderId` que el visitante ya puso en la URL.
- El código HTTP de esas rutas ya no sirve para vigilancia ni pruebas: deben mirar el contenido de la pantalla.
- Todas llevan `noindex`, así que el 200 no afecta a los buscadores.
- Una página pública nueva con `loading.tsx` exigiría revisar esta decisión.
- Sustituye, solo en este punto, al 404 de la página de gracias que se aceptó al corregir la autorización de pedidos (S1). ADR-003 no cambia.
