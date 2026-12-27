# PhoneCaseMaker

[English](README.md)

Una tienda de fundas personalizadas: sube una imagen, ajústala sobre una funda, elige modelo y acabado, y paga con Stripe. Este proyecto de portafolio se centra en pagos correctos, autorización en el servidor y un panel de administración con modo demo.

## Demo

Demo en vivo: **[https://phonecase.alejandrosobarzo.cl](https://phonecase.alejandrosobarzo.cl)**

Con `DEMO_MODE=true`, la portada muestra la tarjeta de prueba de Stripe **4242 4242 4242 4242**. Usa cualquier fecha de vencimiento futura y cualquier CVC en el modo de prueba de Stripe.

Inicia sesión con Kinde para completar el pago o entrar a `/dashboard`; no hay una cuenta pública de administrador. Un visitante con sesión ve, en solo lectura, los pedidos de ejemplo y sus propios pedidos pagados. Solo el administrador puede actualizar pedidos, y únicamente los pagados que no son de ejemplo: los pedidos de ejemplo son de solo lectura para todos, incluido el administrador. El seed crea ocho pedidos pagados para tres usuarios ficticios `@example.com`; son datos de ejemplo, no credenciales de acceso.

## Capturas

Estas capturas de 1280 × 800 se generan con `npm run screenshots` (requiere PostgreSQL).

| Portada | Subida |
| --- | --- |
| ![Portada con aviso de demo](docs/assets/home.png) | ![Zona de subida de imágenes](docs/assets/upload.png) |

| Diseño | Previsualización |
| --- | --- |
| ![Configurador de la funda](docs/assets/design.png) | ![Previsualización del pago](docs/assets/preview.png) |

## Flujo de pago

```mermaid
flowchart TD
    A[Funda configurada + usuario con sesión] --> B[Checkout del servidor: calcular centavos y reutilizar solo un pedido no pagado]
    B --> C[Stripe Checkout: tarjeta, USD / EUR / CLP, envíos a CL / US / DE]
    C -->|checkout.session.completed| D[POST /api/webhooks: verificar firma]
    D --> E[Transacción: actualización condicional de no pagado a pagado]
    E -->|Una fila actualizada| F[Pedido pagado + direcciones disponibles]
    E -->|Ya pagado| G[200: sin cambios]
    C -->|Redirección del navegador| H["/thank-you?orderId=..."]
    H --> I[Servidor verifica sesión y propietario]
    I --> J[Consultar estado cada 2 segundos, hasta 2 minutos]
    F --> J
    J --> K[Página de gracias: funda, total y dirección]
```

La redirección del navegador y el webhook pueden llegar en cualquier orden. La página de gracias espera la confirmación del webhook; la redirección por sí sola no marca el pedido como pagado. Si la confirmación tarda más de dos minutos, o las consultas fallan varias veces seguidas, la página ofrece volver a comprobar.

## Decisiones de ingeniería

- **Pago idempotente:** una transacción ejecuta `updateMany` con `{ id: orderId, isPaid: false }`. Solo la entrega que actualiza una fila crea y enlaza las direcciones. Los reintentos secuenciales y las entregas simultáneas no duplican direcciones. Una sesión sin datos de envío igualmente marca el pedido como pagado, sin crear direcciones.
- **Unidades menores enteras:** `amountCents` es entero y el servidor calcula el precio desde la configuración guardada con una lista de precios por moneda (USD, EUR y CLP) en `src/config/products.ts`; el material y el acabado suman recargos fijos. El CLP no tiene unidad menor, así que sus montos son pesos enteros. Checkout usa `price_data` en la línea y solo reutiliza un pedido no pagado del mismo usuario y configuración con la misma moneda, monto y diseño; también reutiliza la sesión de Stripe de ese pedido mientras siga abierta.
- **Respuestas del webhook:** firma ausente o inválida → `400`; metadatos ausentes, pedido inexistente, sesión sin pagar, pago que no coincide, entrega duplicada u otro tipo de evento → `200` sin cambios; errores inesperados al procesar → `500`, para permitir el reintento de Stripe.
- **Autorización en el servidor:** las consultas del panel y las acciones de estado comprueban permisos en el servidor. La página de gracias pide iniciar sesión a quien no la tiene, sin revelar si el pedido existe, y muestra la pantalla de no encontrado si el pedido no existe o pertenece a otra persona. La acción de consulta del pago verifica la propiedad y devuelve 404 si no hay sesión, no existe el pedido o pertenece a otra persona.
- **Panel demo.** Solo el valor exacto `DEMO_MODE=true` habilita el acceso demo para visitantes con sesión. Los visitantes tienen acceso de solo lectura a los pedidos pagados de ejemplo y a sus propios pedidos pagados. El administrador ve todos los pedidos pagados y puede cambiar el estado de aquellos que no son de ejemplo. El panel muestra los ingresos por moneda de los últimos 7 y 30 días y la cantidad de pedidos por estado.
- **Retención de datos, en simulación por defecto:** una tarea diaria de Vercel Cron (`/api/cron/retention`, protegida con `CRON_SECRET`) borra los pedidos sin pagar y los diseños sin ningún pedido tras 30 días sin actividad, los archivos que ya nadie referencia y, tras un plazo de revisión, las subidas que la base no conoce. Nunca borra pedidos pagados, datos de ejemplo ni cuentas. Antes de borrar un pedido consulta a Stripe y, ante la duda, lo conserva. Solo borra en producción con `RETENTION_MODE=delete` (las subidas sueltas necesitan además `RETENTION_ORPHANS=delete`); cualquier otro caso es una simulación que anota lo que borraría.

## Stack

Next.js 15 App Router, React 18, TypeScript, Tailwind CSS y Radix UI; next-intl para español e inglés; Prisma 5 con PostgreSQL; autenticación Kinde; imágenes en UploadThing; pagos con Stripe 17; TanStack Query para las consultas del cliente. Las pruebas usan Vitest, Testcontainers y Playwright (Chromium). GitHub Actions ejecuta CI con la versión de Node de `.nvmrc` (26). El despliegue previsto es Vercel + Neon.

## Ejecutar en local

Requisitos: Node 26, npm y Docker para PostgreSQL y las pruebas de integración.

```sh
npm ci
docker run --name phonecasemaker-postgres -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=phonecasemaker -p 5432:5432 -d postgres:16-alpine
cp .env.example .env
npx prisma migrate deploy
npx prisma db seed
npm run dev
```

Abre <http://localhost:3000>. En PowerShell de Windows usa `npm.cmd` / `npx.cmd` y `Copy-Item .env.example .env`.

`.env.example` contiene valores ficticios. Para iniciar sesión, subir imágenes y pagar en prueba, completa `.env` con la configuración y URLs de retorno de Kinde, el token de UploadThing, la clave secreta de Stripe **de prueba** y el secreto de firma del webhook. Mantén `NEXT_PUBLIC_SERVER_URL` y las URLs de sitio/redirección de Kinde coherentes con el origen local. Define `ADMIN_USER_ID` con el ID de usuario del administrador en Kinde (`sub`). Si falta ese ID, `ADMIN_EMAIL` concede acceso solo cuando el token de identidad contiene un correo verificado que coincide sin distinguir mayúsculas. Define `DEMO_MODE=true` para activar el aviso de la demo y el acceso de solo lectura de los visitantes al panel. El modo de prueba de Stripe depende de sus credenciales de prueba.

La tarea de retención lee `CRON_SECRET`, `RETENTION_MODE` y `RETENTION_ORPHANS`. En local siempre corre en simulación; para lanzarla, pide `/api/cron/retention` con la cabecera `Authorization: Bearer <CRON_SECRET>`.

Reenvía los eventos de prueba de Stripe a `http://localhost:3000/api/webhooks` (por ejemplo, con `stripe listen --forward-to localhost:3000/api/webhooks`) y guarda el secreto de firma resultante en `.env`. El evento relevante es `checkout.session.completed`. No versiones credenciales.

Puedes repetir el seed: reemplaza solo los pedidos de ejemplo, conserva los pedidos no marcados como ejemplo y asegura que existan los usuarios/configuraciones ficticios.

## Pruebas y CI

```sh
npm run test:unit
npm run test:integration
npm run test:e2e
npm run screenshots
npm run typecheck
npm run lint
npm run build
```

| Suite | Cobertura y requisitos |
| --- | --- |
| Unitarias | Lógica pura como precio, autorización, preferencia de moneda, instantáneas de pedido, usuarios de sesión, cabeceras de seguridad, SEO y catálogos de mensajes; no necesitan base de datos. |
| Integración | PostgreSQL real en un contenedor desechable de Testcontainers: webhooks firmados, entregas duplicadas/simultáneas, checkout y reutilización de sesiones de Stripe, propiedad de configuraciones y subidas, alta de usuarios, acceso a la página de gracias, permisos del panel e ingresos. Docker debe estar iniciado. |
| End-to-end | Pruebas de Chromium sobre la compilación de producción en español e inglés: portada, subida, diseño, previsualización, moneda, SEO, pedidos y página de gracias con sesión, y un webhook de checkout firmado. Requieren PostgreSQL accesible. |
| Capturas | Las pruebas `@screenshots` capturan las pantallas principales en ambos idiomas y tres tamaños en `test-results/capturas/`; las cuatro capturas en inglés de 1280 × 800 mostradas arriba también se guardan en `docs/assets/`. Se excluyen de la ejecución end-to-end normal. |

Playwright carga `.env.example` sin sustituir variables ya definidas en el entorno. Exporta `DATABASE_URL` en la consola si la base de pruebas difiere del ejemplo. Su `globalSetup` ejecuta `prisma migrate deploy`, crea una configuración completa con imágenes locales de `public/samples/`, expone el ID a los trabajadores y elimina esa configuración al terminar. Usa una base de pruebas local. Playwright compila e inicia la aplicación en el puerto 3100 y configura las URLs correspondientes de la aplicación y Kinde. La suite también inicia un emisor de sesiones local (`e2e/jwks-server.mjs`) y apunta la URL del emisor de Kinde de la aplicación hacia él, así que las pruebas con sesión usan cookies firmadas por ese emisor en lugar de un inicio de sesión real de Kinde. Nunca realiza pagos: las pruebas envían al webhook eventos `checkout.session.completed` firmados. La prueba del aviso demo solo se ejecuta con `DEMO_MODE=true`.

CI ejecuta lint, tipos, pruebas unitarias/de integración y compilación de producción. Otro job end-to-end inicia PostgreSQL 16, instala Chromium y ejecuta Playwright con valores ficticios y modo demo. Si falla, adjunta `playwright-report` como artefacto. El flujo tiene permisos de solo lectura sobre el repositorio y cancela la ejecución anterior de la misma rama. Dependabot propone cada semana actualizaciones de npm y de GitHub Actions: las menores y parches de npm van agrupadas, se excluyen las versiones mayores y `@kinde-oss/kinde-auth-nextjs` y `jose` quedan fijadas.

## Estructura del proyecto

```text
src/app/[locale]/configure/       Subida, diseño y previsualización del checkout
src/app/[locale]/orders/          Pedidos pagados de quien compra, con sesión
src/app/[locale]/thank-you/       Resumen del propietario y consulta del pago
src/app/[locale]/dashboard/       Métricas, consultas y acciones de estado
src/app/api/webhooks/             Ruta del webhook de Stripe
src/components/                   Interfaz compartida y DemoBanner del servidor
src/config/                       Monedas, lista de precios y cabeceras de seguridad
src/i18n/                         Rutas por idioma y configuración de peticiones
src/lib/                          Precio, autorización y procesamiento de pedidos
messages/                         Textos en español e inglés por espacio de nombres
prisma/                           Esquema, migraciones y seed de pedidos de ejemplo
tests/unit/                       Pruebas de lógica pura
tests/integration/                Pruebas con base de datos y servicios simulados
e2e/                              Preparación de Playwright, pruebas y capturas
docs/assets/                      Capturas generadas para el portafolio
.github/                          Flujo de CI y configuración de Dependabot
```

## Enfoque de ingeniería

El trabajo de este proyecto se centra en el pago idempotente, el dinero en centavos enteros, la autorización en el servidor, el panel con modo demo y pedidos de ejemplo no modificables, las pruebas automatizadas y CI.
