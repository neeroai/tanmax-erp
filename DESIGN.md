---
version: "2.0"
name: Neero Agentic Workspace UI — Tanmax ERP v1
date: 2026-08-07
updated: "2026-11-28"
description: >
  Sistema corporativo del ERP agéntico de Tanmax (solo Tanmax, sin paquete compartido con otros
  productos, Javier 2026-11-27). En v1 tematiza los componentes Carbon de packages/react con tokens
  DTCG 2025.10 (light/dark x comfortable/compact), Inter Variable, chrome acromático y WCAG 2.2 AA.
tokens_format: DTCG 2025.10 ($type/$value) + Resolver (light|dark x comfortable|compact)
colors:
  primary: "oklch(0.1591 0 0)"
  primary-foreground: "oklch(1 0 0)"
  background: "oklch(0.9851 0 0)"
  surface-subtle: "oklch(0.9702 0 0)"
  surface-panel: "oklch(1 0 0)"
  surface-strong: "oklch(0.9401 0 0)"
  content-primary: "oklch(0 0 0 / 85%)"
  content-strong: "oklch(0 0 0 / 75%)"
  content-secondary: "oklch(0 0 0 / 60%)"
  content-muted: "oklch(0 0 0 / 50%)"
  border-subtle: "oklch(0 0 0 / 6%)"
  border-moderate: "oklch(0 0 0 / 12%)"
  product-accent: "#96262b"
colors-dark:
  primary: "oklch(0.9851 0 0)"
  primary-foreground: "oklch(0.1591 0 0)"
  background: "oklch(0.16 0 0)"
  surface-subtle: "oklch(0.20 0 0)"
  surface-panel: "oklch(0.18 0 0)"
  surface-strong: "oklch(0.22 0 0)"
  content-primary: "oklch(1 0 0 / 90%)"
  content-strong: "oklch(1 0 0 / 75%)"
  content-secondary: "oklch(1 0 0 / 54%)"
  content-muted: "oklch(1 0 0 / 48%)"
  border-subtle: "oklch(1 0 0 / 12%)"
  border-moderate: "oklch(1 0 0 / 22%)"
  product-accent: "#cb9395"
typography:
  font-sans: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
  font-mono: "ui-monospace, SFMono-Regular, Menlo, monospace"
  title: { fontFamily: "{typography.font-sans}", fontSize: "24px", fontWeight: 500, lineHeight: 1.3 }
  body: { fontFamily: "{typography.font-sans}", fontSize: "16px", fontWeight: 400, lineHeight: 1.5 }
  input: { fontFamily: "{typography.font-sans}", fontSize: "15px", fontWeight: 400, lineHeight: 1.45 }
  ui: { fontFamily: "{typography.font-sans}", fontSize: "13px", fontWeight: 450, lineHeight: 1.4 }
  meta: { fontFamily: "{typography.font-sans}", fontSize: "12px", fontWeight: 400, lineHeight: 1.4 }
rounded: { chip: "4px", control: "6px", panel: "8px", pill: "999px" }
spacing: { base: "4px", xs: "4px", sm: "8px", md: "12px", lg: "16px", xl: "24px" }
density:
  comfortable: { row: "44px", header: "46px", control: "36px", control-sm: "28px", cell-pad: "12px 16px", panel-pad: "16px" }
  compact: { row: "32px", header: "36px", control: "28px", control-sm: "24px", cell-pad: "4px 12px", panel-pad: "12px" }
components:
  button-primary: { backgroundColor: "{colors.primary}", textColor: "{colors.primary-foreground}", rounded: "{rounded.control}", typography: "{typography.ui}" }
  table-row: { backgroundColor: "{colors.surface-panel}", textColor: "{colors.content-secondary}", typography: "{typography.ui}" }
  panel: { backgroundColor: "{colors.surface-panel}", textColor: "{colors.content-primary}", rounded: "{rounded.control}" }
---

# Neero Agentic Workspace UI — Tanmax ERP v1

> Contrato visual de Tanmax solamente: es un ERP, no un CRM; ningún otro producto lo adopta (Javier 2026-11-27).
> Decisión 2026-11-28: el DS de v1 es `packages/react` de Carbon tematizado con tokens Tanmax, nunca reconstruido; este contrato gobierna marca (color, tipografía, claro/oscuro, densidad) y bloques del agente (PLA-E6, PLA-E8).
> Research 00–10 y el dump local `/design/` se archivaron 2026-08-20 (`.archive/`). No recrear.

## Overview

| Campo | Contrato |
| --- | --- |
| Producto | Shell y bloques para el ERP corporativo de Tanmax con coworkers agénticos |
| Audiencia | Equipos operativos y administrativos; sesiones largas, teclado y datos densos |
| Estética | **Instrumento**: calmado, preciso, neutral, sin decoración aspiracional |
| Objetivo | Que dato, propuesta, ejecución y decisión humana se distingan inmediatamente |
| Non-goal | Marketing, consumer chat, gamificación o identidad visual específica de CRM |
| Baseline | Desktop Chrome/Chromium; móvil compatible; light + dark; comfortable + compact; WCAG 2.2 AA |

## Dónde vive

| Ruta | Rol |
| --- | --- |
| `DESIGN.md` (este archivo) | Contrato único. No hay un segundo SoT en `docs/design/` (`inventario-carbon.md` es auditoría medida) |
| `tokens/source/*.tokens.json` | Fuente DTCG 2025.10 (`$type`/`$value`, https://www.designtokens.org/tr/2025.10/) + resolver de modos `light`/`dark` × `comfortable`/`compact` (https://www.w3.org/community/reports/design-tokens/CG-FINAL-resolver-20251028/) |
| `scripts/tokens/build.mjs` | Compila `tokens/source` → `tokens/generated/carbon-theme.css` (no editar CSS generado a mano) |
| `packages/utils/src/themes.ts` + `apps/erp/app/styles/tailwind.css` | Consumen `tokens/generated/carbon-theme.css` y exponen el tema Tanmax al shell y utilidades Tailwind |
| `packages/react/src/` | Componentes Carbon (123 entradas) tematizados por tokens; sin conocimiento de entidades ni reconstrucción |
| `apps/erp/app/components/` y `apps/erp/app/modules/<dominio>/` | Bloques de aplicación y vocabulario Tanmax (`@neeroai/workspace-ui` cancelado 2026-11-27) |
| `/x/design` | Viewer vivo dentro de `apps/erp` (sustituye `localhost:3200/design`; nunca puerto 3390). Catálogo en `apps/erp/app/components/DesignViewer/catalog.ts`, igual a las filas de `inventario-carbon.md` (`catalog.test.ts`); cada entrada fuera de `utilities` tiene demo por tipo |

Capas: `tokens/source` → `carbon-theme.css` → `themes.ts` / `tailwind.css` → `packages/react` → `apps/erp/app/components` → `modules/<dominio>` → rutas.

## Colors

- Chrome acromático; negro es `primary` en light (invertido en dark) y el acento de producto ocupa `<10%` de la superficie.
- Cuatro superficies light sin chroma: canvas `.9851`, subtle `.9702`, panel `1`, strong `.9401`.
- Jerarquía de tinta por alfa light `.85/.75/.60/.50`; bordes `.06/.12`; contraste manda sobre paridad.
- Tanmax conserva `#96262b` como acento de identidad, foco selectivo y señal en light, nunca wallpaper; en dark el mismo token semántico se resuelve a `#cb9395` (`tanmax.300`) porque `#96262b` sobre `oklch(0.16 0 0)` da `2.41:1` y falla WCAG 2.2 AA.
- Success, warning, destructive e info tienen hue propio y nunca codifican categorías.

| Token semántico | Light | Dark | Rol / Nota WCAG 2.2 AA |
| --- | --- | --- | --- |
| `background` (`--surface-canvas`) | `oklch(0.9851 0 0)` | `oklch(0.16 0 0)` | Canvas base (`Y=0.9560` / `Y=0.0041`) |
| `surface-subtle` (`--muted`) | `oklch(0.9702 0 0)` | `oklch(0.20 0 0)` | Sidebar, bandas suaves y headers secundarios |
| `surface-panel` (`--card`/`--popover`) | `oklch(1 0 0)` | `oklch(0.18 0 0)` | Paneles, cards, popovers y filas de tabla |
| `surface-strong` (`--accent`) | `oklch(0.9401 0 0)` | `oklch(0.22 0 0)` | Hover/selected chrome y énfasis acromático |
| `primary` / `primary-foreground` | `oklch(0.1591 0 0)` / `oklch(1 0 0)` | `oklch(0.9851 0 0)` / `oklch(0.1591 0 0)` | CTA primario (`19.43:1` light; `18.62:1` dark) |
| `content-primary` (`--foreground`) | `oklch(0 0 0 / 85%)` | `oklch(1 0 0 / 90%)` | Ink-on-canvas: **14.59:1** light / **15.67:1** dark |
| `content-strong` | `oklch(0 0 0 / 75%)` | `oklch(1 0 0 / 75%)` | Cuerpo fuerte (`10.18:1` light / `10.97:1` dark) |
| `content-secondary` (`--muted-foreground`) | `oklch(0 0 0 / 60%)` | `oklch(1 0 0 / 54%)` | Etiquetas y celdas secundarias (`5.66:1` / `6.06:1`) |
| `content-muted` | `oklch(0 0 0 / 50%)` | `oklch(1 0 0 / 48%)` | Meta/placeholders (`3.94:1` light UI / `5.00:1` dark) |
| `border-subtle` / `border-moderate` | `oklch(0 0 0 / 6%)` / `oklch(0 0 0 / 12%)` | `oklch(1 0 0 / 12%)` / `oklch(1 0 0 / 22%)` | Hairlines de panel y controles/inputs |
| `product-accent` (`--ring`/`--brand-accent`) | `#96262b` | `#cb9395` (`tanmax.300`) | Accent-on-canvas: **7.71:1** light / **7.53:1** dark |
| `status-success` (`fg` / `bg`) | `#15803d` / `#f0fdf4` | `#4ade80` / `rgba(22,163,74,0.14)` | Estado éxito (`11.14:1` dark sobre canvas) |
| `status-warning` (`fg` / `bg`) | `#b45309` / `#fffbeb` | `#fbbf24` / `rgba(217,119,6,0.14)` | Estado advertencia (`11.63:1` dark sobre canvas) |
| `status-destructive` (`fg` / `bg`) | `#b91c1c` / `#fef2f2` | `#f87171` / `rgba(220,38,38,0.14)` | Error/destructivo (`7.02:1` dark sobre canvas) |
| `status-info` (`fg` / `bg`) | `#0369a1` / `#f0f9ff` | `#38bdf8` / `rgba(2,132,199,0.14)` | Estado informativo (`9.06:1` dark sobre canvas) |

## Typography

Inter Variable autohospedada (`/fonts/inter-latin*-wght-normal.woff2`). Escala cerrada: `title 24/500`, `body 16/400`, `input 15/400`, `ui 13/450`, `meta 12/400`. Piso general `16px` con excepciones declaradas para UI densa (`13px`) y meta (`12px`). Clases Tailwind de la escala: `text-title`, `text-body`, `text-field` (input), `text-ui`, `text-meta` (`packages/config/tailwind/theme.css`). Números usan `tabular-nums`; mono se reserva para código e IDs técnicos. No hay serif, display de marketing ni tallas arbitrarias. El header de módulo de lista usa `30/600` y facts `26/600` (excepción en tabla): no son un sexto y séptimo paso de la escala de producto.

## Layout

| Superficie | Contrato desktop y móvil |
| --- | --- |
| Shell | Sidebar `250px`, colapsable (o `NavRail` Carbon); canvas `100svh`; sin topbar global pesada |
| Header contextual | Compacto `44px` (review/shell). Módulo de lista: 5 bandas, gutter `32px` |
| Records | Header `46px` (`36px` compact); fila `44px` (`32px` compact); columnas sticky solo cuando preservan identidad |
| Detail sheet | `44–48vw`, sin blur ni dim; el contexto de fondo permanece legible |
| Agent dock | Solo en superficies de agente/tarea; nunca universal |
| Content | Fluid y `min-w-0`; el scroll pertenece al bloque que desborda (`flex min-h-0 flex-1 flex-col overflow-y-auto` bajo header propio). El shell solo scrollea verticalmente como red de seguridad (PLA-C2) |
| Mobile | `375px` compatible; navegación overlay; targets primarios `≥44px` |

### Modos de densidad (base 4px)

Dos modos de densidad siguiendo el principio de densidad de contenido de Cloudscape (https://cloudscape.design/foundation/visual-foundation/content-density/): `comfortable` (defecto) y `compact` (tablas/operación de alta densidad), resueltos vía DTCG resolver (`data-density="comfortable|compact"`). Reglas: **una sola densidad por componente** (no mezclar controles `comfortable` y `compact` en el mismo bloque); en `@media (pointer: coarse)` todo target interactivo se eleva a `>=44px` con independencia de la densidad.

| Métrica (múltiplos de 4px) | `comfortable` (defecto) | `compact` | `pointer: coarse` |
| --- | --- | --- | --- |
| Altura de fila de tabla | `44px` | `32px` | `>=44px` |
| Altura de header de tabla | `46px` (Records) / `44px` | `36px` | `44px` |
| Control estándar (`Button`/`Input`/`Select`) | `36px` (toolbar `32px`) | `28px` | `>=44px` |
| Control `sm` / `lg` | `28px` / `44px` | `24px` / `36px` | `>=44px` |
| Padding de celda (`y x`) / panel / gap | `12px 16px` / `16px` / `12px` | `4px 12px` / `12px` / `8px` | `12px 16px` / `16px` / `12px` |

## Elevation & Depth

Hairlines primero. Paneles en reposo usan borde `6%` light (`12%` dark) y sombra máxima `4%`; overlays hasta `10%`. No glassmorphism, blur ambiental, gradientes decorativos ni tarjetas flotantes por defecto.

## Shapes

`chip 4px`, `control 6px`, `panel 8px`, `pill 999px`. Persona circular; organización o artefacto cuadrado redondeado. La forma comunica tipo, no marca.

## Components

- Primitivas Carbon (`packages/react/src/`, Radix/Base UI) componen controles; tokens semánticos contienen el estilo.
- Shell: sidebar/`NavRail`, workspace switcher, contextual header, command menu, split/resizable panels.
- Datos: DataGrid/`Table`, board, filters, saved views, bulk bar, record sheet, activity, pagination.
- Agente: composer, task, plan, tool call, source, approval, diff, artifact, status y handoff.
- Estados obligatorios: `default`, `hover`, `focus`, `active`, `selected`, `disabled`, `loading`, `empty` y `error`.
- Templates: Today, Records, Board, Agent, Thread, Review queue, Detail, Calendar y Settings.
- APIs y slots son neutrales; el viewer `/x/design` usa copy Tanmax/corporativo, nunca copy CRM en el core.

## Componentes Carbon

Inventario medido en `docs/design/inventario-carbon.md` (fuente: grep sobre `packages/react/src/`): **123** componentes totales; **15** con colores crudos (`hex`/`rgb`), **26** con clases de paleta Tailwind (`emerald-*`, `blue-*`, `red-*`, `gray-*`, etc.), **15** con radios/sombras arbitrarios y **12** con literales en inglés detectados.

- **Regla de tematización**: todo componente Carbon lee únicamente `var(--*)` o `color-mix()` (sin hex, sin `rgb()`, sin paletas Tailwind ni sombras/radios arbitrarios; todo texto visible pasa por `@lingui/react`). La hace cumplir el check `no-raw-colors-in-react` (`@carbon/checks`, corre en pre-commit y CI). Clases de rol disponibles (`packages/config/tailwind/theme.css`): `success|warning|info|destructive` con `-subtle`, `brand-accent`, `scrim`/`on-scrim` para overlays, `shadow-panel`/`shadow-overlay`.
- **Pipeline DTCG 2025.10**: `tokens/source/*.tokens.json` declara `$type` y `$value` por grupo; el resolver selecciona la matriz `theme(light|dark)` × `density(comfortable|compact)` y `scripts/tokens/build.mjs` emite `tokens/generated/carbon-theme.css` para `themes.ts` y `apps/erp/app/styles/tailwind.css`.

## Do's and Don'ts

| Sí | No |
| --- | --- |
| `var(--*)`, `color-mix()`, roles semánticos y componentes Carbon | Hex, `rgb()`, paletas Tailwind o tallas arbitrarias en bloques |
| Evidencia, alcance y efecto antes de aprobar | Porcentaje de confianza o «Aplicar todo» opaco |
| Tarea durable con estado recuperable | Chat efímero como única interfaz de trabajo |
| Hover por fondo **o** borde | Sombras grandes, glows, gradientes de IA |
| Tabla semántica y navegación por teclado | Div soup o scroll global oculto |
| Una sola densidad por componente; `>=44px` en `pointer: coarse` | Mezclar controles `compact` y `comfortable` en el mismo bloque |
| Copys del consumidor mediante slots e i18n (`@lingui/react`) | Strings CRM o literales duros en inglés dentro de `packages/react` |
| Acciones con 1–2 palabras (verbo + objeto: «Enviar liga», «Agendar»); el detalle va en tooltip o sheet (Javier 2026-11-26) | Etiquetas largas («Enviar enlace para agendar») que rompen el layout |

## Excepciones

| Regla | Por qué | Alternativa, rechazada porque | Revisar cuando |
| --- | --- | --- | --- |
| Piso 16px | UI y tablas densas usan 13px; meta usa 12px. Gramática medida necesaria para operaciones de 10–12 columnas | 16px en todas las celdas, rechazada porque reduce escaneo y fuerza scroll en desktop | pruebas de fatiga o comprensión fallen |
| Target visual 44px | Desktop (`md+`) usa controles de 28–36px (AA `>=24px`). Debajo de `md` y en `pointer: coarse`, `Button`, `Input`, `InputGroup` y `SelectTrigger` miden `>=44px` en toda ruta (ADR-0050) | 44px universal en desktop, rechazada porque elimina la densidad aprobada | el input dominante en desktop sea táctil |
| Mobile-first | Prioridad aprobada es desktop; `375px` es gate de compatibilidad, no fuente de composición | Diseñar primero móvil, rechazada porque empobrece tablas y paneles de operación | mobile supere 25% del uso |
| Cotizaciones en el teléfono | Excepción a Mobile-first solo para `/cotizaciones`, `/review/[id]`, `/plano` y `/tomas`: debajo de `sm` el móvil compone (revisar, aprobar, ver plano, confirmar tomas; no edita ni envía). `sm+` sin cambios (ADR-0047) | Compatibilidad 375 sola, rechazada porque deja ficha sin scroll, partidas encimadas y lienzo del plano en 0px | el ejecutivo pida editar desde el teléfono |
| Inbox en el teléfono | Segunda excepción a Mobile-first: `/inbox` y `/inbox/[id]` componen para teléfono (Moisés cierra hilos en iPhone). Dynamic Type en puntero grueso, sin tallas en px, inputs a 16px en táctil, sin overflow ni recorte a 390px al 200% (`e2e/responsive.spec.ts`, ADR-0050) | Compatibilidad 375 sola, rechazada porque Safari ignora el texto del sistema y controles de 24–32px fallan al dedo | el uso del inbox vuelva a ser de escritorio |
| Inbox phone density | Bajo `pointer: coarse` el inbox fija `--spacing: 4px` (`html:has([data-movil-compacto])`): texto sigue Dynamic Type, alturas/paddings/gaps quedan en px como iOS nativo; un scroller por pantalla, solo rail/back/identity y barra de acciones fijos (#626) | Escala rem en alturas, rechazada porque al tamaño de texto de Moisés cada botón de 44px creció a 66px (Javier 2026-11-23) | solo en rutas que Moisés no usa en teléfono |
| Dark accent token | Dark v2 (PLA-E8) promueve `product-accent` a `#cb9395` (`tanmax.300`, `7.53:1` sobre `oklch(0.16 0 0)`) manteniendo el mismo nombre semántico | Reusar `#96262b` en dark, rechazada porque da `2.41:1` sobre canvas oscuro y viola WCAG 2.2 AA | cambie el canvas dark o la rampa Tanmax |
| Colores de contenido en `packages/react` | Siete archivos pintan datos, no chrome: el color que el usuario elige (`ColorPicker.tsx`, `Editor/components/ColorSelector.tsx`), el arte de avatar generado (`utils/generatedAvatar.ts`, `utils/generatedAvatarImage.ts`), la serie por fila de `WeekHours/tones.ts` y el arte de la pantalla de error (`TVColorBars.tsx`, `ErrorBoundary/NoiseOverlay.tsx`). El check `no-raw-colors-in-react` (`@carbon/checks`) los exime por nombre; el resto de `packages/react` solo lee tokens | Tokenizar esos colores, rechazada porque son valores del usuario o del arte, no roles del tema | se agregue un componente que pinte datos |
| Marca por repo | El core es acromático; Tanmax aporta un único acento sin heredarse a otros productos | Heredar rojo Tanmax a otros productos, rechazada porque viola aislamiento de marca | nunca |
| `/cotizaciones/flujo-arbol` | Herramienta interna de Javier (`ViewShell`), no un hub. Tipografía `text-body`/`text-field`, no `text-ui` | Migrar a `WorkspaceModulePage` o meterlo al nav, rechazada porque no es módulo operativo | nunca, salvo que Javier lo pida |
| Título de módulo 30/600 y facts 26 | Anatomía de lista del handoff 2026-08-21: h1 y facts deben ganar al cuerpo denso; `title` 24 queda para chrome compacto (review, sheets) | Bajar a 24px o crear un sexto paso de escala, rechazada porque aplana facts contra la tabla o replica el strip retirado | el header deje de ser el primer ancla visual |
| Single-inbox header | `/inbox` y `/inbox/[id]` (`INBOX_UNICO_USUARIOS`): UN header de 2 filas de 44px (`cromo-inbox.tsx`), título `18/600`, contadores de ancho fijo («—»), «Limpiar filtros» reservado, Canal como select en desktop; el hilo oculta el header en teléfono (#555) | `WorkspaceModulePage` (~243px) + banda de ~75px en hilo, rechazada porque al abrir/volver la página saltaba | el inbox único abra a todo el equipo o cambie la anatomía |
| Cobranza header | Rutas `/cobranza` (`COBRANZA_REDISENO_USUARIOS`): mismo header de 2 filas `44+44px`, título `18/600`, contadores fijos y «Limpiar filtros» reservado (#590 #591) | `WorkspaceModulePage` (~243px), rechazada porque la lista del día arranca debajo del fold en laptop | Cobranza abra a todo el equipo o cambie la anatomía |
| Cobranza en el teléfono | Tercera excepción a Mobile-first: `/cobranza` (Hoy, panel cliente, sheet gestión) y expediente para teléfono (Alma llama desde ahí): targets `44px`, panel pantalla completa con «← Hoy», acciones fijas abajo, diálogo de gestión como sheet (Javier 2026-11-20) | Compatibilidad 375 sola, rechazada porque «Llamar» y «Registrar gestión» quedan debajo del fold | cobranza deje de operarse desde el teléfono |
