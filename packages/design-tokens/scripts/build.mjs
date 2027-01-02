#!/usr/bin/env node
// Generates platform token files from tokens.json.
//   dist/tokens.css         CSS custom properties + typography utility classes (Web)
//   dist/tokens.ts          typed constants (React / TS)
//   dist/NexusTokens.kt     Jetpack Compose constants (Android, Android TV, Fire TV)
//   dist/NexusTokens.swift  SwiftUI constants (iOS, iPadOS, tvOS)
// Run: npm run tokens   (CI verifies dist/ is up to date — see test/tokens.test.ts)

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = JSON.parse(readFileSync(join(root, 'tokens.json'), 'utf8'));
const HEADER = 'Generated from packages/design-tokens/tokens.json — DO NOT EDIT. Run `npm run tokens`.';

// ---------- flatten + resolve references ----------
/** @returns {{path: string[], type: string, value: any, description?: string}[]} */
export function flatten(node, path = [], inheritedType) {
  const out = [];
  for (const [key, child] of Object.entries(node)) {
    if (key.startsWith('$')) continue;
    const type = child.$type ?? inheritedType;
    if (child && typeof child === 'object' && '$value' in child) {
      out.push({ path: [...path, key], type, value: child.$value, description: child.$description });
    } else if (child && typeof child === 'object') {
      out.push(...flatten(child, [...path, key], type));
    }
  }
  return out;
}

const flat = flatten(source);
const byPath = new Map(flat.map((t) => [t.path.join('.'), t]));

export function resolve(value, seen = new Set()) {
  if (typeof value === 'string') {
    const m = value.match(/^\{(.+)\}$/);
    if (m) {
      const ref = m[1];
      if (seen.has(ref)) throw new Error(`Circular token reference: ${ref}`);
      const target = byPath.get(ref);
      if (!target) throw new Error(`Unknown token reference: ${ref}`);
      return resolve(target.value, new Set([...seen, ref]));
    }
    return value;
  }
  if (Array.isArray(value)) return value.map((v) => resolve(v, seen));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolve(v, seen)]));
  }
  return value;
}

const tokens = flat.map((t) => ({ ...t, resolved: resolve(t.value) }));
const ofType = (type) => tokens.filter((t) => t.type === type);
const group = (prefix) => tokens.filter((t) => t.path.join('.').startsWith(prefix + '.'));

const kebab = (path) => path.join('-').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
const camel = (parts) => parts.map((p, i) => (i === 0 ? p : p[0].toUpperCase() + p.slice(1))).join('');
const pascal = (parts) => parts.map((p) => p[0].toUpperCase() + p.slice(1)).join('');

function hexToRgba(hex) {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
  return { r, g, b, a };
}

// ---------- CSS ----------
function cssValue(t) {
  const v = t.resolved;
  switch (t.type) {
    case 'color': {
      // Semantic aliases keep the var() link so overriding a brand value cascades.
      const m = typeof t.value === 'string' && t.value.match(/^\{(.+)\}$/);
      return m ? `var(--nx-${kebab(m[1].split('.'))})` : v;
    }
    case 'dimension': return `${v}px`;
    case 'duration': return `${v}ms`;
    case 'cubicBezier': return `cubic-bezier(${v.join(', ')})`;
    case 'fontFamily': return `"${v}", ${v !== 'Inter' ? '"Inter", ' : ''}system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    default: return String(v);
  }
}

function buildCss() {
  const lines = [`/* ${HEADER} */`, ':root {'];
  for (const t of tokens) {
    if (t.type === 'typography') {
      const v = t.resolved;
      const base = `--nx-${kebab(t.path)}`;
      const fam = t.value.fontFamily.includes('heading') ? 'var(--nx-font-family-heading)' : 'var(--nx-font-family-body)';
      lines.push(`  ${base}-family: ${fam};`);
      lines.push(`  ${base}-weight: ${v.fontWeight};`);
      lines.push(`  ${base}-size: ${v.fontSize}px;`);
      lines.push(`  ${base}-line-height: ${v.lineHeight}px;`);
      lines.push(`  ${base}-letter-spacing: ${v.letterSpacing}px;`);
    } else {
      lines.push(`  --nx-${kebab(t.path)}: ${cssValue(t)};`);
    }
  }
  lines.push('}', '');
  for (const t of ofType('typography')) {
    const base = `--nx-${kebab(t.path)}`;
    lines.push(`.nx-${kebab(t.path.slice(1))} {`);
    lines.push(`  font-family: var(${base}-family);`);
    lines.push(`  font-weight: var(${base}-weight);`);
    lines.push(`  font-size: var(${base}-size);`);
    lines.push(`  line-height: var(${base}-line-height);`);
    lines.push(`  letter-spacing: var(${base}-letter-spacing);`);
    lines.push('}');
  }
  return lines.join('\n') + '\n';
}

// ---------- TypeScript ----------
function setDeep(obj, path, value) {
  let o = obj;
  for (const p of path.slice(0, -1)) o = o[p] ??= {};
  o[path.at(-1)] = value;
}

function buildTs() {
  const obj = {};
  for (const t of tokens) setDeep(obj, t.path, t.resolved);
  return `// ${HEADER}\n\nexport const tokens = ${JSON.stringify(obj, null, 2)} as const;\n\nexport type NexusTokens = typeof tokens;\n\n/** CSS custom property name for a token path, e.g. cssVar('color.brand.champagne'). */\nexport const cssVar = (path: string): string =>\n  \`var(--nx-\${path.split('.').join('-').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()})\`;\n`;
}

// ---------- Kotlin (Jetpack Compose) ----------
function buildKotlin() {
  const L = [`// ${HEADER}`, 'package app.nexus.designsystem', '',
    'import androidx.compose.ui.graphics.Color',
    'import androidx.compose.ui.text.TextStyle',
    'import androidx.compose.ui.text.font.FontWeight',
    'import androidx.compose.ui.unit.dp',
    'import androidx.compose.ui.unit.sp', '',
    'object NexusColors {'];
  for (const t of ofType('color')) {
    const { r, g, b, a } = hexToRgba(t.resolved);
    const argb = [Math.round(a * 255), r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('').toUpperCase();
    if (t.description) L.push(`    /** ${t.description} */`);
    L.push(`    val ${pascal(t.path.slice(1))} = Color(0x${argb})`);
  }
  L.push('}', '', 'object NexusSpacing {');
  for (const t of group('space')) L.push(`    val ${pascal(t.path.slice(1))} = ${t.resolved}.dp`);
  L.push('}', '', 'object NexusRadius {');
  for (const t of group('radius')) L.push(`    val ${pascal(t.path.slice(1))} = ${t.resolved}.dp`);
  L.push('}', '', 'object NexusSize {');
  for (const t of [...group('size'), ...group('border')]) L.push(`    val ${pascal(t.path)} = ${t.resolved}.dp`);
  L.push('}', '', 'object NexusMotion {');
  for (const t of group('motion.duration')) L.push(`    const val ${pascal(t.path.slice(2))}Millis = ${t.resolved}`);
  L.push('}', '',
    '/** Font families (Inter for the whole UI, Manrope for the wordmark only) are bound in NexusTheme via res/font. */',
    'object NexusTypeScale {');
  for (const t of ofType('typography')) {
    const v = t.resolved;
    L.push(`    /** family: ${v.fontFamily} */`);
    L.push(`    val ${pascal(t.path.slice(1))} = TextStyle(fontWeight = FontWeight(${v.fontWeight}), fontSize = ${v.fontSize}.sp, lineHeight = ${v.lineHeight}.sp, letterSpacing = ${v.letterSpacing}.sp)`);
  }
  L.push('}');
  return L.join('\n') + '\n';
}

// ---------- Swift (SwiftUI) ----------
function buildSwift() {
  const L = [`// ${HEADER}`, '', 'import SwiftUI', '', 'public extension Color {'];
  for (const t of ofType('color')) {
    const { r, g, b, a } = hexToRgba(t.resolved);
    const f = (n) => (n / 255).toFixed(4);
    if (t.description) L.push(`    /// ${t.description}`);
    L.push(`    static let nexus${pascal(t.path.slice(1))} = Color(.sRGB, red: ${f(r)}, green: ${f(g)}, blue: ${f(b)}, opacity: ${a.toFixed(4)})`);
  }
  L.push('}', '', 'public enum NexusSpacing {');
  for (const t of group('space')) L.push(`    public static let ${t.path[1]}: CGFloat = ${t.resolved}`);
  L.push('}', '', 'public enum NexusRadius {');
  for (const t of group('radius')) L.push(`    public static let ${t.path[1]}: CGFloat = ${t.resolved}`);
  L.push('}', '', 'public enum NexusSize {');
  for (const t of [...group('size'), ...group('border')]) L.push(`    public static let ${camel(t.path)}: CGFloat = ${t.resolved}`);
  L.push('}', '', 'public enum NexusMotion {');
  for (const t of group('motion.duration')) L.push(`    public static let ${t.path[2]}: Double = ${(t.resolved / 1000).toFixed(3)}`);
  L.push('}', '',
    'public struct NexusTextStyle {',
    '    public let fontName: String',
    '    public let size: CGFloat',
    '    public let weight: Font.Weight',
    '    public let lineHeight: CGFloat',
    '    public let tracking: CGFloat',
    '    /// Uses the bundled Inter variable font (Manrope: wordmark only) and scales with Dynamic Type.',
    '    public var font: Font { .custom(fontName, size: size).weight(weight) }',
    '}', '', 'public enum NexusTypeScale {');
  const weight = (w) => ({ 400: '.regular', 500: '.medium', 600: '.semibold', 700: '.bold', 800: '.heavy' })[w] ?? '.regular';
  for (const t of ofType('typography')) {
    const v = t.resolved;
    L.push(`    public static let ${t.path[1]} = NexusTextStyle(fontName: "${v.fontFamily}", size: ${v.fontSize}, weight: ${weight(v.fontWeight)}, lineHeight: ${v.lineHeight}, tracking: ${v.letterSpacing})`);
  }
  L.push('}');
  return L.join('\n') + '\n';
}

export const outputs = {
  'tokens.css': buildCss(),
  'tokens.ts': buildTs(),
  'NexusTokens.kt': buildKotlin(),
  'NexusTokens.swift': buildSwift(),
};

// Write only when executed directly (tests import this module to compare outputs).
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  mkdirSync(join(root, 'dist'), { recursive: true });
  for (const [name, content] of Object.entries(outputs)) {
    writeFileSync(join(root, 'dist', name), content);
    console.log(`  wrote dist/${name}`);
  }
}
