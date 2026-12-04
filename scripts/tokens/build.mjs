// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();

const readJson = async (filePath) => JSON.parse(await readFile(path.join(root, filePath), 'utf8'));

const primitives = await readJson('tokens/source/primitives.tokens.json');
const semantic = await readJson('tokens/source/semantic.tokens.json');
const carbon = await readJson('tokens/source/carbon.tokens.json');

const mergeObjects = (base, extra) => {
  if (Array.isArray(base) || Array.isArray(extra)) return extra;
  if (
    base &&
    typeof base === 'object' &&
    extra &&
    typeof extra === 'object' &&
    !('$value' in base) &&
    !('$value' in extra)
  ) {
    const keys = new Set([...Object.keys(base), ...Object.keys(extra)]);
    const merged = {};
    for (const key of keys) {
      merged[key] =
        key in base && key in extra
          ? mergeObjects(base[key], extra[key])
          : (base[key] ?? extra[key]);
    }
    return merged;
  }
  return extra;
};

const tokenTree = mergeObjects(mergeObjects(primitives, semantic), carbon);

const getByPath = (object, tokenPath) =>
  tokenPath.split('.').reduce((current, key) => current?.[key], object);

const resolveReference = (value, trail = []) => {
  if (typeof value !== 'string') return value;
  const match = value.match(/^\{(.+)\}$/);
  if (!match) return value;

  const ref = match[1];
  if (trail.includes(ref)) {
    throw new Error(`Circular token reference: ${[...trail, ref].join(' -> ')}`);
  }

  const target = getByPath(tokenTree, ref);
  if (!target || typeof target !== 'object' || !('$value' in target)) {
    throw new Error(`Unresolved token reference: ${ref}`);
  }

  return resolveReference(target.$value, [...trail, ref]);
};

const resolveTree = (node) => {
  if (node && typeof node === 'object' && '$value' in node) {
    return resolveReference(node.$value);
  }

  if (node && typeof node === 'object' && !Array.isArray(node)) {
    return Object.fromEntries(
      Object.entries(node).map(([key, value]) => [key, resolveTree(value)])
    );
  }

  return node;
};

const resolved = resolveTree(tokenTree);

const flattenVars = (node, prefix = []) => {
  if (node && typeof node === 'object' && !Array.isArray(node)) {
    return Object.entries(node).flatMap(([key, value]) => flattenVars(value, [...prefix, key]));
  }

  return [[`--${prefix.join('-')}`, node]];
};

// Primitive scales exposed as direct CSS vars for utility use
const primitiveVars = flattenVars(resolved.color, ['color']).filter(
  ([name]) =>
    name.startsWith('--color-tanmax-') ||
    name.startsWith('--color-ink-') ||
    name.startsWith('--color-status-')
);

const semanticVars = (mode) =>
  flattenVars(resolved.color[mode], ['color']).map(([name, value]) => [name, value]);

const sharedVars = flattenVars(resolved.color.shared, ['color']);

const chartVars = [
  ['--chart-1', resolved.color.tanmax['500']],
  ['--chart-2', resolved.color.ink['900']],
  ['--chart-3', resolved.color.ink['500']],
  ['--chart-4', resolved.color.status.success],
  ['--chart-5', resolved.color.status.warning],
];

const gradientVars = resolved.gradient ? flattenVars(resolved.gradient, ['gradient']) : [];

const radiusAddVars = [
  ['--radius-xs', resolved.radius?.xs],
  ['--radius-pill', resolved.radius?.pill],
].filter(([, v]) => v != null);

const spacingVars = resolved.spacing ? flattenVars(resolved.spacing, ['space']) : [];

const shadowVars = resolved.shadow ? flattenVars(resolved.shadow, ['shadow']) : [];

const durationVars = resolved.motion?.duration
  ? flattenVars(resolved.motion.duration, ['duration'])
  : [];

const easeVars = resolved.motion?.ease ? flattenVars(resolved.motion.ease, ['ease']) : [];

const zVars = resolved.z ? flattenVars(resolved.z, ['z']) : [];

const layoutVars = resolved.layout ? [['--container', resolved.layout.container]] : [];

const uniqueVars = (vars) => Array.from(new Map(vars).entries());

// Semantic CSS vars mapped to the theme-aware tokens shadcn / our components consume.
// Primary = Tanmax red (CTA); neutral surfaces + ink text; brand vars for badges/pills.
const compatVars = (modeResolved) => [
  ['--background', modeResolved.surface.canvas],
  ['--foreground', modeResolved.text.strong],
  ['--card', modeResolved.surface.panel],
  ['--card-foreground', modeResolved.text.strong],
  ['--popover', modeResolved.surface.panel],
  ['--popover-foreground', modeResolved.text.strong],
  ['--muted', modeResolved.surface['panel-muted']],
  ['--muted-foreground', modeResolved.text.muted],
  ['--primary', resolved.color.shared.action.cta],
  ['--primary-foreground', resolved.color.shared.action['cta-text']],
  ['--secondary', modeResolved.surface['panel-muted']],
  ['--secondary-foreground', modeResolved.text.base],
  ['--accent', modeResolved.surface.emphasis],
  ['--accent-foreground', modeResolved.text.strong],
  ['--destructive', resolved.color.shared.status.destructive],
  ['--border', modeResolved.border.default],
  ['--input', modeResolved.border.input],
  ['--ring', resolved.color.shared.focus.ring],

  ['--surface-canvas', modeResolved.surface.canvas],
  ['--surface-panel', modeResolved.surface.panel],
  ['--surface-panel-muted', modeResolved.surface['panel-muted']],
  ['--surface-emphasis', modeResolved.surface.emphasis],
  ['--surface-overlay', modeResolved.surface.overlay],

  ['--content-strong', modeResolved.text.strong],
  ['--content-base', modeResolved.text.base],
  ['--content-muted', modeResolved.text.muted],
  ['--content-subtle', modeResolved.text.subtle],

  ['--border-default', modeResolved.border.default],
  ['--border-strong', modeResolved.border.strong],
  ['--border-subtle', modeResolved.border.subtle],
  ['--border-input', modeResolved.border.input],

  ['--sidebar', modeResolved.sidebar.surface],
  ['--sidebar-foreground', modeResolved.sidebar.foreground],
  ['--sidebar-primary', resolved.color.shared.action.cta],
  ['--sidebar-primary-foreground', resolved.color.shared.action['cta-text']],
  ['--sidebar-accent', modeResolved.sidebar.accent],
  ['--sidebar-accent-foreground', modeResolved.sidebar['accent-foreground']],
  ['--sidebar-border', modeResolved.border.default],
  ['--sidebar-ring', resolved.color.shared.focus.ring],

  // Brand accent (red) — for badges, logo, focus rings, brand pills
  ['--brand-accent', resolved.color.shared.brand.accent],
  ['--brand-accent-hover', resolved.color.shared.brand['accent-hover']],
  ['--brand-accent-foreground', resolved.color.shared.brand['accent-foreground']],

  // Status: bg siempre por modo; fg dark-aware (override en color.dark.status.*-fg).
  ['--status-success', resolved.color.shared.status.success],
  [
    '--status-success-fg',
    modeResolved.status['success-fg'] ?? resolved.color.shared.status['success-fg'],
  ],
  ['--status-success-bg', modeResolved.status['success-bg']],
  ['--status-warning', resolved.color.shared.status.warning],
  [
    '--status-warning-fg',
    modeResolved.status['warning-fg'] ?? resolved.color.shared.status['warning-fg'],
  ],
  ['--status-warning-bg', modeResolved.status['warning-bg']],
  ['--status-info', resolved.color.shared.status.info],
  ['--status-info-fg', modeResolved.status['info-fg'] ?? resolved.color.shared.status['info-fg']],
  ['--status-info-bg', modeResolved.status['info-bg']],
  ['--status-destructive', resolved.color.shared.status.destructive],
  [
    '--status-destructive-fg',
    modeResolved.status['destructive-fg'] ?? resolved.color.shared.status['destructive-fg'],
  ],
  ['--status-destructive-bg', modeResolved.status['destructive-bg']],
];

// dark-only: --chart-* no está en compatVars(dark) (chartVars solo se agrega a :root), así que en
// dark hereda el chart-1..5 de claro (tanmax-500/ink-900/ink-500/success/warning) — ink-900 es casi
// negro y desaparece sobre el canvas oscuro. Overrides puntuales, tonos claros de la misma familia
// (primitives tanmax-300/ink-100/ink-400 + success/warning-fg dark), legibles sobre gris medio.
// primary/ring/sidebar-primary/destructive YA NO se overridean acá: heredan el rojo Tanmax
// compartido de compatVars (mismo primary en claro y oscuro) — decisión 2026-07-29 iteración 3,
// después de que un primary acromático (blanco, tomado de Lightfield) se sintiera sin marca.
const darkOnlyOverrides = [
  ['--chart-1', resolved.color.tanmax['300']],
  ['--chart-2', resolved.color.ink['100']],
  ['--chart-3', resolved.color.ink['400']],
  ['--chart-4', resolved.color.dark.status['success-fg']],
  ['--chart-5', resolved.color.dark.status['warning-fg']],
];

const toCssBlock = (selector, vars) =>
  `${selector} {\n${uniqueVars(vars)
    .map(([name, value]) => `  ${name}: ${value};`)
    .join('\n')}\n}\n`;

const rootLines = uniqueVars([
  ...primitiveVars,
  ...sharedVars,
  ...semanticVars('light'),
  ...gradientVars,
  ...shadowVars,
  ...durationVars,
  ...easeVars,
  ...chartVars,
  ...compatVars(resolved.color.light),
  ...radiusAddVars,
  ...spacingVars,
  ...zVars,
  ...layoutVars,
])
  .map(([name, value]) => `  ${name}: ${value};`)
  .join('\n');

const cssOutput = [
  '/* Auto-generated by scripts/tokens/build.mjs. Do not edit manually. */',
  `:root {\n${rootLines}\n}\n`,
  toCssBlock('.dark', [
    ...semanticVars('dark'),
    ...compatVars(resolved.color.dark),
    ...darkOnlyOverrides,
  ]),
].join('\n');

await mkdir(path.join(root, 'tokens/generated'), { recursive: true });
await writeFile(path.join(root, 'tokens/generated/tokens.css'), cssOutput, 'utf8');

// Carbon's contract is an opaque `H S% L%` triplet: callers append their own alpha
// (`hsl(var(--border) / 0.9)`), so a translucent token is flattened over `backdrop` (the mode background).
const hslTriplet = (color, backdrop) => {
  let rgb, alpha = 1;
  if (color.startsWith('#')) {
    rgb = color.slice(1).match(/../g).map((part) => parseInt(part, 16) / 255);
  } else if (color.startsWith('rgba(')) {
    const parts = color.match(/[\d.]+/g).map(Number);
    rgb = parts.slice(0, 3).map((part) => part / 255);
    alpha = parts[3];
  } else {
    const match = color.match(/^oklch\(([\d.]+) 0 0(?: \/ ([\d.]+)%?)?\)$/);
    if (!match) throw new Error(`Unsupported Carbon color: ${color}`);
    const linear = Number(match[1]) ** 3;
    const channel = linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
    rgb = [channel, channel, channel];
    if (match[2]) alpha = Number(match[2]) / (color.includes('%') ? 100 : 1);
  }
  if (alpha < 1 && backdrop) {
    const under = hslTriplet(backdrop).split(' ').map(parseFloat);
    if (under[1] !== 0) throw new Error(`Backdrop must be achromatic: ${backdrop}`);
    rgb = rgb.map((channel) => channel * alpha + (under[2] / 100) * (1 - alpha));
    alpha = 1;
  }
  const max = Math.max(...rgb), min = Math.min(...rgb), delta = max - min;
  const l = (max + min) / 2;
  const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));
  let hue = 0;
  if (delta) {
    if (max === rgb[0]) hue = ((rgb[1] - rgb[2]) / delta) % 6;
    else if (max === rgb[1]) hue = (rgb[2] - rgb[0]) / delta + 2;
    else hue = (rgb[0] - rgb[1]) / delta + 4;
    hue = (hue * 60 + 360) % 360;
  }
  const round = (n) => Number(n.toFixed(3));
  return `${round(hue)} ${round(saturation * 100)}% ${round(l * 100)}%${alpha < 1 ? ` / ${alpha}` : ''}`;
};

const carbonVars = (mode) => {
  const c = resolved.carbon[mode];
  const mappings = {
    background: 'background', foreground: 'content-primary', card: 'surface-panel',
    'card-foreground': 'content-primary', popover: 'surface-panel',
    'popover-foreground': 'content-primary', primary: 'primary',
    'primary-foreground': 'primary-foreground', active: 'surface-strong',
    'active-foreground': 'content-primary', secondary: 'surface-subtle',
    'secondary-foreground': 'content-primary', muted: 'surface-subtle',
    'muted-foreground': 'content-secondary', accent: 'surface-strong',
    'accent-foreground': 'content-primary', destructive: 'status-destructive-fg',
    'destructive-foreground': 'primary-foreground', border: 'border-subtle',
    input: 'border-moderate', ring: 'product-accent', success: 'status-success-fg',
    'success-foreground': 'primary-foreground', 'sidebar-background': 'surface-subtle',
    'sidebar-foreground': 'content-primary', 'sidebar-primary': 'primary',
    'sidebar-primary-foreground': 'primary-foreground', 'sidebar-accent': 'surface-strong',
    'sidebar-accent-foreground': 'content-primary', 'sidebar-border': 'border-subtle',
    'sidebar-ring': 'product-accent'
  };
  return Object.fromEntries(Object.entries(mappings).map(([key, token]) => [key, hslTriplet(c[token], c.background)]));
};
const carbonThemes = { light: carbonVars('light'), dark: carbonVars('dark') };
const modeVars = (mode) => [
  ...Object.entries(carbonThemes[mode]).map(([key, value]) => [`--${key}`, value]),
  ...Object.entries(resolved.carbon[mode]).map(([key, value]) => [`--${key}`, value.startsWith('#') ? `hsl(${hslTriplet(value)})` : value]),
  ['--surface-canvas', resolved.carbon[mode].background],
  ['--brand-accent', `hsl(${hslTriplet(resolved.carbon[mode]['product-accent'])})`],
  ['--ring-color', `hsl(${hslTriplet(resolved.carbon[mode]['product-accent'])})`],
];
// Semantic names that collide with Carbon's HSL inputs retain the triplet representation.
const carbonBlock = (mode) => uniqueVars([...modeVars(mode).slice(Object.keys(carbonThemes[mode]).length),
  ...Object.entries(carbonThemes[mode]).map(([key, value]) => [`--${key}`, value])]);
const densityVars = (mode) => Object.entries(resolved.carbon.density[mode]).map(([key, value]) => [`--density-${key}`, value]);
const carbonCss = [
  '/* Auto-generated by scripts/tokens/build.mjs. Do not edit manually. */',
  toCssBlock(':root', [...carbonBlock('light'), ...densityVars('comfortable')]),
  toCssBlock('.dark', carbonBlock('dark')),
  toCssBlock('[data-density="compact"]', densityVars('compact')),
].join('\n');
await writeFile(path.join(root, 'tokens/generated/carbon-theme.css'), carbonCss, 'utf8');
await writeFile(path.join(root, 'tokens/generated/carbon-theme.json'), `${JSON.stringify(carbonThemes, null, 2)}\n`, 'utf8');
