# PhoneCaseMaker

Configurador de fundas personalizadas: el usuario sube una imagen, la ajusta sobre la funda, elige modelo, material y acabado, y paga con Stripe. Proyecto de portafolio.

## Estado actual · actualizado 2026-12-27

- **Fase:** producción estable (S1 desplegado el 2026-11-30); mejoras de los lotes 0 a 2 integradas en `main` (merge 29c30db, 2026-12-25), **local: sin push ni despliegue** (pendiente del propietario).
- **Funcionalidad activa:** ninguna. F6 Idiomas ES/EN, F7 "Mis pedidos" y F8 Multimoneda terminadas: [spec](superpowers/specs/2026-11-25-idiomas-pedidos-multimoneda-design.md) y [plan](superpowers/plans/2026-11-25-idiomas-pedidos-multimoneda.md) **Aprobados** el 2026-11-25; [ADR-001](decisiones/ADR-001-idiomas-next-intl-prefijo-url.md), [ADR-002](decisiones/ADR-002-multimoneda-lista-fija-unidad-menor.md) y [ADR-003](decisiones/ADR-003-verificacion-de-sesion.md) aprobados.
- **Lote en curso:** lote 5 (retención, índices, dependencias y limpieza) en `feat/mejoras-l3-l4`, local y sin push: [spec](superpowers/specs/2026-12-27-retencion-de-datos-design.md), [ADR-007](decisiones/ADR-007-retencion-y-borrado-de-archivos.md) y [plan](superpowers/plans/2026-12-27-lote-5-retencion-y-limpieza.md) **Aprobados** el 2026-12-27. Lotes 0 (E42), 1 (E43 a E45), 2 (E46 y E47), 3 (E48) y 4 (E49) del plan integrados, más E50 (avisos de `npm audit`, fuera del plan) (punta 1795e3f). Antes, los lotes 3, 4 y 4b de las mejoras (E34 a E41) ya estaban integrados en la misma rama.
- **Último avance (2026-12-27):** E49 (dependencias dentro del rango, sin `progress`) y E50 (`npm audit fix` sin `--force`) integrados; typecheck, lint (0 errores), unitarias (314), integración (274) y e2e (164 pasan, 2 omitidas, incluye build) en verde. `npm audit --omit=dev`: 9 avisos, ninguno crítico (todos piden cambiar una dependencia directa). Sin desplegar.
- **Bloqueos:** ninguno. Pendiente del propietario: push y despliegue de `main` (al desplegar, regla de Vercel Firewall para `/api/csp-report`); antes de activar el borrado real, una app de UploadThing aparte para desarrollo (hoy es la misma) y revisar la lista de archivos sueltos; hallazgos H3–H5, H8, H9 y H11 de la revisión final (documento privado).
- **Siguiente paso:**
  0. **E51 y E52 integrados** (punta f1c592c): correcciones de la revisión final y `/api/health` (spec § 8.1). El código integrado es idéntico al auditado (unitarias 314, integración 315, e2e 166 pasan y 2 omitidas); el script de pruebas del conjunto queda «sin ejecutar» porque `AGENTS.md` no tiene la fila «Pruebas (todas)». Después, merge a `main`. Antes del despliegue: migración aplicada antes del código y comprobaciones de almacenamiento; el borrado real aún no está listo. La tarea del plan sobre el texto de privacidad espera a la puesta en marcha. Nada se borra en producción sin simulación previa y un sí aparte; merge a `main`, migración, push y despliegue necesitan cada uno el sí del propietario. Worktrees y ramas de E34 a E50 siguen en pie hasta que autorice borrarlos. Pendiente aparte: desplazamiento horizontal de la portada.
  1. Opcional: compra de prueba en producción solo con el sí del propietario y claves de prueba; hoy el webhook real de Stripe en producción no se ha ejercitado con F6–F8.
  2. E20 (R2) y E21 (R6) integrados, publicados (push b25b520) y desplegados el 2026-11-27; `hreflang`, `x-default` y `metadataBase` verificados en producción. Sin migración. Worktrees y ramas eliminados. Mejora futura (fuera de alcance): limpiar pedidos sin pagar antiguos y expirar sesiones previas de Stripe ([ADR-004](decisiones/ADR-004-pedido-inmutable-en-monto-y-moneda.md)).
  3. **Seguridad en producción:** revisión del 2026-11-27 sin hallazgos críticos ni secretos versionados; parches del lote S1 (E22 a E26, [ADR-005](decisiones/ADR-005-configuracion-con-dueno-y-copia-en-pedido.md) **Aprobado** 2026-11-27) desplegados el 2026-11-30. Decisión del propietario (2026-11-30): proyecto de portafolio, `DEMO_MODE=true` se mantiene a propósito (solo se apagaría antes de cobros reales, con Stripe en modo live). Regla de Vercel Firewall para subidas creada por el propietario (2026-11-30). Pendiente del propietario: pasar la CSP de Report-Only a aplicación tras observarla; borrar las ramas y worktrees de E22 a E26. Fuera de alcance: avisos de `npm audit` de uploadthing (sin corrección en 7.x).
  4. El enlace al tutorial del README **no se pondrá** (decisión del propietario).
- **Última bitácora:** `privado/bitacora/2026-12-27-2030-lote-5-audit-fix.md` (privada).

| Encargo | Lote | Estado | Siguiente paso |
| --- | --- | --- | --- |
| E6 webhook-direccion | — | integrado, desplegado y verificado | — (worktree y rama ya eliminados) |
| E7 onuploaderror | — | integrado en main y desplegado | — (worktree y rama eliminados) |
| E8 a E19 | 0 a 4 | integrados en `main` (merge 1d69aa9) y desplegados | — (worktrees y ramas eliminados) |
| E20 pedido-por-moneda | — | integrado en `main` (c6f2fca) y desplegado | — (worktree y rama eliminados) |
| E21 seo-hreflang | — | integrado en `main` (e205f7d) y desplegado | — (worktree y rama eliminados) |
| E22 copia-en-pedido | S1 | integrado en `main` (8921dcd) y desplegado | — (ramas y worktrees eliminados 2026-12-25) |
| E23 dueño-configuración | S1 | integrado en `main` y desplegado | — (ramas y worktrees eliminados 2026-12-25) |
| E24 subida-segura | S1 | integrado en `main` (81b49f6) y desplegado | — (ramas y worktrees eliminados 2026-12-25) |
| E25 admin-demo-login | S1 | integrado en `main` (89f0903) y desplegado | — (ramas y worktrees eliminados 2026-12-25) |
| E26 sesión-única-cabeceras | S1 | integrado en `main` (231f3a4) y desplegado | — (ramas y worktrees eliminados 2026-12-25) |
| E27 a E33 mejoras | M0 a M2 | integrados en `main` (merge 29c30db), sin push ni despliegue | Push y despliegue con sí del propietario (ramas y worktrees eliminados 2026-12-25) |
| E34 vista-previa, E35 gracias, E36 subida | 3 | integrados (f63f56b) | — (worktrees y ramas en pie hasta autorización) |
| E37 errores-y-carga, E38 tokens-y-componentes, E39 ci-y-readme | 4 | integrados (65a0993) | — (worktrees y ramas en pie hasta autorización) |
| E40 privacidad-y-testimonios | 4b | integrado (21f1d3b) | — (worktree y rama en pie hasta autorización) |
| E41 correcciones-revision-final | 4c | integrado (bee30d3) | Capturas renovadas (b04a135); después lote 5 |
| E42 retencion-base | 5 · lote 0 | integrado (45352f9); e2e 161 pasan, 2 omitidas, 1 lenta por carga (`thank-you.spec.ts:145`, 5 de 5 sola) | — |
| E43 subidas-cuota, E44 accesibilidad, E45 limpieza | 5 · lote 1 | integrados (c55fecd) | — |
| E46 borrado-filas, E47 borrado-archivos | 5 · lote 2 | integrados (98da586) | — |
| E48 ejecucion-diaria | 5 · lote 3 | integrado (ad2151c) | — |
| E49 dependencias | 5 · lote 4 | integrado (f954af4) | — |
| E50 audit-fix | 5 · lote 4b | integrado (1795e3f) | — |
| E51 ejecucion-diaria-correcciones | 5 · lote 4c | integrado (2683238) | Merge a `main` con sí del propietario |
| E52 endpoint-salud | 5 · lote 4d | integrado (f1c592c) | Merge a `main` con sí del propietario |

E1 a E4 están integrados en `main`; E6 también (2026-11-25), ya publicado.

<!-- Fases: descubrimiento | diseño | plan | implementación | revisión | despliegue | terminado.
     Este bloque es el índice; el detalle de cada encargo vive en su Seguimiento (docs/privado/encargos/).
     Mantenerlo en unas 20 líneas. Repo público: sin datos sensibles aquí. -->

## Mapa de la documentación

| Carpeta | Contenido | ¿Va a GitHub? |
| --- | --- | --- |
| [hoja-de-ruta.md](hoja-de-ruta.md) | Funcionalidades en orden, con su estado: cuánto falta para terminar | Sí |
| [arquitectura/](arquitectura/README.md) | Arquitectura actual y [criterios de desarrollo](arquitectura/criterios-desarrollo.md) | Sí |
| [decisiones/](decisiones/README.md) | Un ADR por decisión de arquitectura | Sí |
| [superpowers/specs/](superpowers/specs/README.md) | Diseños (brainstorming) | Sí |
| [superpowers/plans/](superpowers/plans/README.md) | Planes de implementación con lotes (writing-plans) | Sí |
| [privado/](privado/README.md) | Bitácora, encargos y sus ejecuciones, servicios externos y producto | No: repo git propio |

## Estado de las decisiones

- **Pendiente:** no hay decisión; no usarla como requisito.
- **Propuesto:** alternativa presentada, sin aprobación.
- **Aprobado:** acuerdo explícito del propietario, con fecha y contexto.
