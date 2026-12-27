# PhoneCaseMaker

Configurador de fundas personalizadas: el usuario sube una imagen, la ajusta sobre la funda, elige modelo, material y acabado, y paga con Stripe. Proyecto de portafolio.

## Estado actual · actualizado 2026-12-27

- **Fase:** producción estable (S1 desplegado el 2026-11-30); mejoras de los lotes 0 a 2 integradas en `main` (merge 29c30db, 2026-12-25), **local: sin push ni despliegue** (pendiente del propietario).
- **Funcionalidad activa:** ninguna. F6 Idiomas ES/EN, F7 "Mis pedidos" y F8 Multimoneda terminadas: [spec](superpowers/specs/2026-11-25-idiomas-pedidos-multimoneda-design.md) y [plan](superpowers/plans/2026-11-25-idiomas-pedidos-multimoneda.md) **Aprobados** el 2026-11-25; [ADR-001](decisiones/ADR-001-idiomas-next-intl-prefijo-url.md), [ADR-002](decisiones/ADR-002-multimoneda-lista-fija-unidad-menor.md) y [ADR-003](decisiones/ADR-003-verificacion-de-sesion.md) aprobados.
- **Lote en curso:** lotes 3 y 4 de las mejoras (rama `feat/mejoras-l3-l4`, **Aprobado** 2026-12-25; con D2 verde `green-700`, D6 pie y testimonios y D7 gracias sin sesión): encargos E34 a E40 integrados (E40, lote 4b, el 2026-12-26); **E41** (lote 4c, correcciones de la revisión final) aceptado por el propietario el 2026-12-26 e integrado (punta bee30d3). Lote S1 (seguridad, E22 a E26) completo: integrado, publicado (push d648845) y desplegado en Vercel el 2026-11-30.
- **Último avance:** variables `ADMIN_USER_ID` y `KINDE_AUDIENCE` definidas en Vercel por el propietario; migraciones `20261127120000_configuration_owner_order_snapshot` y `20261127130000_order_stripe_session` aplicadas en producción (conexión directa de Neon) antes del push; push de `main` (d648845) y despliegue correcto. Verificado en producción: `/es`, `/en` y `/es/configure/upload` responden 200; cabeceras de seguridad presentes (CSP en Report-Only); el login rechaza con 400 una redirección a un dominio externo y redirige a Kinde en el caso normal; `/es/dashboard` y `/es/thank-you` dan 404 sin sesión, como se diseñó.
- **Bloqueos:** ninguno. Pendiente del propietario: push y despliegue de `main` (al desplegar, regla de Vercel Firewall para `/api/csp-report`; el `node_modules` del checkout principal se reinstaló con `npm ci` el 2026-12-26: uploadthing 7.7.4, typecheck y 256 unitarias en verde), y decisiones sobre el lote 5 (retención, migración de índices, dependencias) y los hallazgos H3–H5, H8, H9 y H11 de la revisión final (documento privado). Nota: con `next start` en local UploadThing falla (no alcanza localhost); usar `next dev`.
- **Siguiente paso:**
  0. **Lotes 3, 4 y 4b integrados** en `feat/mejoras-l3-l4` (punta 21f1d3b, local, sin push). E40 (página `/privacy`, pie con un solo enlace, testimonios marcados como ejemplo, `focus:ring-ring`) aceptado por el propietario el 2026-12-26; verificado en el worktree: typecheck, lint (0 errores), unitarias (256) y e2e completo con 1 worker (160 pasan, 2 omitidas; `thank-you.spec.ts:81` falló una vez por carga y pasa en solitario). Aceptado (2026-12-25): páginas con `loading.tsx` responden 200 en vez de 404. Revisión final por Opus (2026-12-26, informe privado `revision-final-mejoras-l3-l4.md`, **Propuesto**): sin bloqueantes; recomienda una ronda corta de corrección (README dice 404 en gracias, texto de privacidad sobre cuándo se guarda el pedido, `aria-busy`, prueba de carga que siempre pasa, estado «pendiente» sin salida en gracias, repetir `thank-you.spec.ts:81` con traza) y el ADR-006 (D7 y 200 con `loading.tsx`) antes del merge. Decisiones del propietario (2026-12-26): una ronda corta de corrección en un solo encargo (**E41**, N1 a N5 y comprobar N6; en curso, ejecutor Sonnet 5.6 high por la excepción D9), texto de privacidad corregido aprobado, [ADR-006](decisiones/ADR-006-paginas-privadas-sin-sesion-o-sin-acceso.md) **Aprobado** (2026-12-26), y N7, N8, N9 y la «garantía de 5 años» de la portada al lote 5 (mientras tanto, revisar a mano las alertas de Kinde y `jose`). Siguiente (2026-12-26): E41 integrado (bee30d3) y capturas renovadas (b04a135); el aviso «pruebas del conjunto NO OK» de E41 y E40 era de entorno (`node_modules` viejo) y quedó resuelto. **Empezar el lote 5** (retomar tras `/clear`): alcance propuesto **sin retención** = T5.1 índices (`Order(userId,isPaid,createdAt)`, `Order(configurationId)`, `Configuration(createdAt)`; migración solo aditiva; aplicarla en producción exige un sí específico, D8), T5.2 dependencias (solo parches y menores, Kinde y `jose` fijos; D3 **Aprobado**), T5.3 limpieza (`progress`, `sameSnapshot`, `uploadFiles`, `clearphone.png`, `thumbnail.png`, `next.svg`, `vercel.svg`, `ufsUrl`, `coverage-v8`; depende de T1.1 y T2.1, integradas), N7 a N9 de la revisión final, `OrdersSkeleton` con `aria-busy` fijo y la «garantía de 5 años» de la portada. **Decidido el 2026-12-27 (Aprobado):** el lote 5 va **con retención** (D1), así que antes hay [spec](superpowers/specs/2026-12-27-retencion-de-datos-design.md) y [ADR-007](decisiones/ADR-007-retencion-y-borrado-de-archivos.md) propios (**Aprobados**) y [plan](superpowers/plans/2026-12-27-lote-5-retencion-y-limpieza.md) **Aprobado** (9 tareas en 6 lotes). UploadThing es **la misma aplicación** en desarrollo y producción: antes de activar el borrado, crear una aparte para desarrollo (la crea el propietario) y revisar él la lista de sueltos; la «garantía de 5 años» **se queda como está**, sin rótulo (sale del lote 5). Con el spec aprobado, plan y encargos (T5.1 a T5.3, retención y N7 a N9) desde [la auditoría](privado/descubrimiento/2026-12-25-auditoria-mejoras.md) § Lote 5 y [la revisión final](privado/fases-y-pruebas/revision-final-mejoras-l3-l4.md); H3, H4, H5, H8, H9 y H11 siguen **Pendientes**. Posible encargo aparte: desplazamiento horizontal de la portada (6 px a 375, 49 px a 1280, previo a E40). Worktrees y ramas de E34 a E40 siguen en pie hasta que el propietario autorice borrarlos. El merge a `main`, el push y el despliegue necesitan el sí del propietario.
  1. Opcional: compra de prueba en producción solo con el sí del propietario y claves de prueba; hoy el webhook real de Stripe en producción no se ha ejercitado con F6–F8.
  2. E20 (R2) y E21 (R6) integrados, publicados (push b25b520) y desplegados el 2026-11-27; `hreflang`, `x-default` y `metadataBase` verificados en producción. Sin migración. Worktrees y ramas eliminados. Mejora futura (fuera de alcance): limpiar pedidos sin pagar antiguos y expirar sesiones previas de Stripe ([ADR-004](decisiones/ADR-004-pedido-inmutable-en-monto-y-moneda.md)).
  3. **Seguridad en producción:** revisión del 2026-11-27 sin hallazgos críticos ni secretos versionados; parches del lote S1 (E22 a E26, [ADR-005](decisiones/ADR-005-configuracion-con-dueno-y-copia-en-pedido.md) **Aprobado** 2026-11-27) desplegados el 2026-11-30. Decisión del propietario (2026-11-30): proyecto de portafolio, `DEMO_MODE=true` se mantiene a propósito (solo se apagaría antes de cobros reales, con Stripe en modo live). Regla de Vercel Firewall para subidas creada por el propietario (2026-11-30). Pendiente del propietario: pasar la CSP de Report-Only a aplicación tras observarla; borrar las ramas y worktrees de E22 a E26. Fuera de alcance: avisos de `npm audit` de uploadthing (sin corrección en 7.x).
  4. El enlace al tutorial del README **no se pondrá** (decisión del propietario).
- **Última bitácora:** `privado/bitacora/2026-12-26-1500-retomar-y-alcance-lote-5.md` (privada).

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
| E43 subidas-cuota, E44 accesibilidad, E45 limpieza | 5 · lote 1 | en curso (Sonnet, D9) | Auditar al entregar |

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
