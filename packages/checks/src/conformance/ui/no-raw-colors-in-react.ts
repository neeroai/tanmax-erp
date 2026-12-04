// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { defineCheck } from "../../check";
import { typescript } from "../../sources/inputs";
import { lineOf } from "../../sources/text";

// DESIGN.md "Componentes Carbon": a component in packages/react reads only
// design tokens (var(--*), color-mix(), theme classes such as bg-warning), so
// light/dark and the Tanmax palette come from tokens/source alone. A raw hex or
// a Tailwind palette class (text-emerald-700) bypasses the theme and stays the
// same color in every mode. The listed files hold content colors (a color the
// user picks, generated avatar art, per-row series, the error-screen art), not
// chrome: DESIGN.md "Excepciones" names them. A hex inside an attribute selector
// ([stroke='#ccc'] in Chart) matches a library's default, it paints nothing.
export const noRawColorsInReact = defineCheck({
  files: typescript,
  id: "no-raw-colors-in-react",
  description:
    "a packages/react component colors itself with design tokens, never a hex/rgb()/hsl() literal or a Tailwind palette class",
  provenance: {
    deprecates:
      "raw color literals and Tailwind palette classes in @carbon/react",
    replacedBy:
      "theme classes (bg-warning-subtle, text-success, bg-scrim/40, shadow-overlay) and var(--*) from tokens/generated/carbon-theme.css",
    since: "2026-11-30",
    incidents: ["f7d1f3955d3b"]
  },
  rule() {
    // DESIGN.md "Excepciones" (colores de contenido): edit both together.
    const CONTENT_COLOR_FILES = new Set([
      "packages/react/src/ColorPicker.tsx",
      "packages/react/src/Editor/components/ColorSelector.tsx",
      "packages/react/src/utils/generatedAvatar.ts",
      "packages/react/src/utils/generatedAvatarImage.ts",
      "packages/react/src/WeekHours/tones.ts",
      "packages/react/src/TVColorBars.tsx",
      "packages/react/src/ErrorBoundary/NoiseOverlay.tsx"
    ]);
    const component = /^packages\/react\/src\/.*\.tsx?$/;
    const testFile = /(?:\/__tests__\/|\.test\.tsx?$)/;
    const raw =
      /\b(?:bg|text|border|ring|fill|stroke|from|to|via|outline|divide|shadow|decoration|accent|caret|placeholder|ring-offset)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|black|white)(?:-\d{2,3})?(?:\/[\d.[\]]+)?\b|(?<!=['\"])#[0-9a-fA-F]{3,8}\b|(?<![A-Za-z0-9-])(?:rgba?\(|hsla?\(\s*\d)/g;

    return (file, contents) => {
      if (!component.test(file) || testFile.test(file)) return [];
      if (CONTENT_COLOR_FILES.has(file)) return [];
      return [...contents.matchAll(raw)].map((match) => ({
        file,
        line: lineOf(contents, match.index),
        snippet: match[0],
        message: `Raw color "${match[0]}" in a Carbon component. Use a theme class or var(--*) from tokens/generated/carbon-theme.css (DESIGN.md Componentes Carbon)`
      }));
    };
  }
});
