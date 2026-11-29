# PhoneCaseMaker

Configurador de fundas personalizadas: el usuario sube una imagen, la ajusta sobre la funda, elige modelo, material y acabado, y paga con Stripe. Proyecto de portafolio.

## Estado actual · actualizado 2026-11-27

- **Fase:** terminado en producción (F6–F8 en `main` y desplegado el 2026-11-27; verificación pública básica hecha)
- **Funcionalidad activa:** ninguna. F6 Idiomas ES/EN, F7 "Mis pedidos" y F8 Multimoneda terminadas: [spec](superpowers/specs/2026-11-25-idiomas-pedidos-multimoneda-design.md) y [plan](superpowers/plans/2026-11-25-idiomas-pedidos-multimoneda.md) **Aprobados** el 2026-11-25; [ADR-001](decisiones/ADR-001-idiomas-next-intl-prefijo-url.md), [ADR-002](decisiones/ADR-002-multimoneda-lista-fija-unidad-menor.md) y [ADR-003](decisiones/ADR-003-verificacion-de-sesion.md) aprobados.
- **Lote en curso:** ninguno lanzado. Lote S1 (seguridad, E22 a E26, secuenciales): E22 integrado en `main` local (8921dcd, sin push ni despliegue); E23 (dueño de la configuración) y E24 (subida segura) integrados en `main` local; E25 (admin por id, demo de solo lectura, redirección de login) integrado en `main` local; E26 (sesión Stripe única, cabeceras de seguridad) integrado en `main` local (231f3a4): lote S1 completo, sin push ni despliegue. Pruebas del conjunto en `main` local por encargo: typecheck, lint (2 advertencias previas), unit 179, integración 104 y e2e 46 (2 omitidas).
- **Último avance:** compras de prueba en EUR y CLP (sandbox, webhook reproducido en local); merge a `main` (1d69aa9); migración `20261125120000_order_currency` aplicada en producción; push de `main` (cbb98ee) y despliegue en Vercel correcto; `/es`, `/en`, `/es/orders` (redirige al login sin datos) y `/es/configure/upload` responden en producción. Worktrees y ramas E7 a E19 eliminados.
- **Bloqueos:** ninguno. Nota: con `next start` en local UploadThing falla (no alcanza localhost); usar `next dev`.
- **Siguiente paso:**
  1. Opcional: compra de prueba en producción solo con el sí del propietario y claves de prueba; hoy el webhook real de Stripe en producción no se ha ejercitado con F6–F8.
  2. E20 (R2) y E21 (R6) integrados, publicados (push b25b520) y desplegados el 2026-11-27; `hreflang`, `x-default` y `metadataBase` verificados en producción. Sin migración. Worktrees y ramas eliminados. Mejora futura (fuera de alcance): limpiar pedidos sin pagar antiguos y expirar sesiones previas de Stripe ([ADR-004](decisiones/ADR-004-pedido-inmutable-en-monto-y-moneda.md)).
  3. **Seguridad en producción (2026-11-27):** revisión con Opus y Codex, sin hallazgos críticos ni secretos versionados. Parches propuestos en el lote S1 (E22 a E26, secuenciales) y [ADR-005](decisiones/ADR-005-configuracion-con-dueno-y-copia-en-pedido.md) **Aprobado** (2026-11-27); E22 (copia en el pedido) integrado en `main` local, sin push; E23 y E24 integrados en `main` local; E25 integrado en `main` local; E26 integrado en `main` local: lote S1 completo. **Pendiente del propietario:** definir `ADMIN_USER_ID` y `KINDE_AUDIENCE` en Vercel, aplicar en producción las migraciones `20261127120000_configuration_owner_order_snapshot` (E22) y `20261127130000_order_stripe_session` (E26) antes de desplegar, y dar el sí a push y despliegue. Decisiones del propietario (2026-11-28, «sí a todo» a las recomendaciones): `DEMO_MODE=false` antes de cobrar con dinero real, admin por `ADMIN_USER_ID`, login con wrapper (ADR-003), definir `KINDE_AUDIENCE` en Vercel, cuotas de subida 10/h por invitado y 200/h global más regla en el Firewall de Vercel, y npm con red solo en E24 (si Codex no tiene red, Claude ejecuta npm). `ADMIN_USER_ID` debe estar en Vercel antes de desplegar E25. La migración de E22 debe aplicarse en producción antes de desplegar su código.
  4. El enlace al tutorial del README **no se pondrá** (decisión del propietario).
- **Última bitácora:** `privado/bitacora/2026-11-27-1500-f6-f8-e19-reintentar-integrado.md` (privada).

| Encargo | Lote | Estado | Siguiente paso |
| --- | --- | --- | --- |
| E6 webhook-direccion | — | integrado, desplegado y verificado | — (worktree y rama ya eliminados) |
| E7 onuploaderror | — | integrado en main y desplegado | — (worktree y rama eliminados) |
| E8 a E19 | 0 a 4 | integrados en `main` (merge 1d69aa9) y desplegados | — (worktrees y ramas eliminados) |
| E20 pedido-por-moneda | — | integrado en `main` (c6f2fca) y desplegado | — (worktree y rama eliminados) |
| E21 seo-hreflang | — | integrado en `main` (e205f7d) y desplegado | — (worktree y rama eliminados) |
| E22 copia-en-pedido | S1 | integrado en `main` local (8921dcd) | Push y migración en producción: solo con sí del propietario |
| E23 dueño-configuración | S1 | integrado en `main` local | — (rama y worktree sin borrar) |
| E24 subida-segura | S1 | integrado en `main` local (81b49f6) | — (rama y worktree sin borrar) |
| E25 admin-demo-login | S1 | integrado en `main` local | — (rama y worktree sin borrar) |
| E26 sesión-única-cabeceras | S1 | integrado en `main` local (231f3a4) | Push y despliegue: solo con sí del propietario |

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
