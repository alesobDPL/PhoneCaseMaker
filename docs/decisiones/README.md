# Decisiones de arquitectura (ADR)

[Volver al inicio](../00-inicio.md)

Un archivo por decisión: `ADR-NNN-<tema>.md` (por ejemplo `ADR-001-base-de-datos.md`), numerado en orden. Se copia de [plantilla-adr.md](plantilla-adr.md).

Una decisión reemplazada no se borra: se marca como **Reemplazada por ADR-NNN**. Sin datos sensibles; lo privado va en `../privado/`.

## Índice

| ADR | Decisión | Estado |
| --- | --- | --- |
| [ADR-001](ADR-001-idiomas-next-intl-prefijo-url.md) | Idiomas con next-intl y prefijo en la URL | Aprobado (2026-11-25) |
| [ADR-002](ADR-002-multimoneda-lista-fija-unidad-menor.md) | Multimoneda con lista fija de precios y montos en unidad menor | Aprobado (2026-11-25) |
| [ADR-003](ADR-003-verificacion-de-sesion.md) | Verificación de la sesión en el servidor | Aprobado (2026-11-25) |
| [ADR-004](ADR-004-pedido-inmutable-en-monto-y-moneda.md) | Un pedido no cambia de monto ni de moneda después de crearse | Aprobado (2026-11-27) |
| [ADR-005](ADR-005-configuracion-con-dueno-y-copia-en-pedido.md) | Cada configuración tiene un dueño y el pedido guarda una copia de lo que se fabrica | Aprobado (2026-11-27) |
| [ADR-006](ADR-006-paginas-privadas-sin-sesion-o-sin-acceso.md) | Respuesta de las páginas privadas sin sesión o sin acceso | Aprobado (2026-12-26) |
| [ADR-007](ADR-007-retencion-y-borrado-de-archivos.md) | Lo abandonado se borra a los 30 días con una tarea diaria, primero en la base y después en UploadThing | Propuesto (2026-12-27) |
