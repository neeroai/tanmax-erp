// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Heading,
  ToggleGroup,
  ToggleGroupItem,
  useMode,
  useUiScale
} from "@carbon/react";
import { ROOT_ACTION_SAVE } from "@carbon/utils";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useState } from "react";
import { useFetcher } from "react-router";
import { startModeTransition } from "~/utils/dom";
import type { DesignEntry, DesignSection } from "./catalog";
import { DESIGN_SECTIONS, designCatalog, entryName } from "./catalog";
import { designDemos } from "./demos";

const SECTION_TITLES: Record<DesignSection, MessageDescriptor> = {
  actions: msg`Actions`,
  forms: msg`Forms`,
  data: msg`Data`,
  navigation: msg`Navigation`,
  overlays: msg`Overlays`,
  feedback: msg`Feedback`,
  layout: msg`Layout`,
  utilities: msg`Utilities without an interface`
};

// Token NAMES only: the swatches read each value from the live CSS, so the
// page always shows what tokens/generated/carbon-theme.css resolved to.
const COLOR_TOKENS = [
  "surface-canvas",
  "surface-subtle",
  "surface-panel",
  "surface-strong",
  "content-primary",
  "content-strong",
  "content-secondary",
  "content-muted",
  "border-subtle",
  "border-moderate",
  "product-accent",
  "status-success-fg",
  "status-success-bg",
  "status-warning-fg",
  "status-warning-bg",
  "status-destructive-fg",
  "status-destructive-bg",
  "status-info-fg",
  "status-info-bg"
] as const;

const DENSITY_TOKENS = ["row", "header", "control", "control-sm"] as const;

/** The resolved value of each CSS variable, read again when mode or density change. */
function useComputedTokens(names: readonly string[], key: string) {
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => {
    const style = getComputedStyle(document.documentElement);
    setValues(
      Object.fromEntries(
        names.map((name) => [name, style.getPropertyValue(`--${name}`).trim()])
      )
    );
    // `key` changes with the mode and density the variables depend on.
  }, [names, key]);
  return values;
}

export function DesignViewer() {
  const { t, i18n } = useLingui();
  const mode = useMode();
  const { density } = useUiScale();
  const modeFetcher = useFetcher();
  const densityFetcher = useFetcher();
  const tokenKey = `${mode}:${density}`;
  const colors = useComputedTokens(COLOR_TOKENS, tokenKey);
  const sizes = useComputedTokens(
    DENSITY_TOKENS.map((name) => `density-${name}`),
    tokenKey
  );

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-y-auto">
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-background px-4 py-3 md:px-8">
        <div className="min-w-0">
          <Heading size="h3" className="text-balance">
            <Trans>Design system</Trans>
          </Heading>
          <p className="text-sm text-muted-foreground">
            <Trans>
              {designCatalog.length} Carbon components with Tanmax tokens
            </Trans>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            value={mode}
            aria-label={t`Mode`}
            onValueChange={(value) => {
              // The Appearance pane's own switch: it repaints <html> and saves.
              if (value === "light" || value === "dark")
                startModeTransition(value, () =>
                  modeFetcher.submit({ mode: value }, ROOT_ACTION_SAVE)
                );
            }}
          >
            <ToggleGroupItem value="light">
              <Trans>Light</Trans>
            </ToggleGroupItem>
            <ToggleGroupItem value="dark">
              <Trans>Dark</Trans>
            </ToggleGroupItem>
          </ToggleGroup>
          <ToggleGroup
            type="single"
            value={density === "compact" ? "compact" : "default"}
            aria-label={t`Density`}
            onValueChange={(value) => {
              if (value)
                densityFetcher.submit({ density: value }, ROOT_ACTION_SAVE);
            }}
          >
            <ToggleGroupItem value="default">
              <Trans>Comfortable</Trans>
            </ToggleGroupItem>
            <ToggleGroupItem value="compact">
              <Trans>Compact</Trans>
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      </header>

      <div className="flex min-w-0 flex-col gap-10 px-4 py-6 md:px-8">
        <Section title={t`Colors`}>
          <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {COLOR_TOKENS.map((name) => (
              <div key={name} className="flex min-w-0 flex-col gap-1.5">
                <div
                  className="h-12 rounded-md border border-border"
                  style={{ background: `var(--${name})` }}
                />
                <span className="truncate text-xs font-medium">{name}</span>
                <span className="truncate font-mono text-xs text-muted-foreground">
                  {colors[name] || "—"}
                </span>
              </div>
            ))}
          </div>
        </Section>

        <Section title={t`Typography`}>
          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-title">
              <Trans>Title 24 · Sales order</Trans>
            </p>
            <p className="text-body">
              <Trans>Body 16 · The supplier confirmed the delivery date.</Trans>
            </p>
            <p className="text-field">
              <Trans>Input 15 · Customer name</Trans>
            </p>
            <p className="text-ui">
              <Trans>Interface 13 · Invoice table cell</Trans>
            </p>
            <p className="text-meta text-muted-foreground">
              <Trans>Meta 12 · Updated 5 minutes ago</Trans>
            </p>
            <p className="font-mono text-sm tabular-nums">
              SO-000123 · $12,480.00
            </p>
          </div>
        </Section>

        <Section title={t`Shapes and elevation`}>
          <div className="flex min-w-0 flex-wrap gap-4">
            {[
              ["chip 4px", "rounded"],
              ["control 6px", "rounded-md"],
              ["panel 8px", "rounded-lg"],
              ["pill", "rounded-full"]
            ].map(([label, radius]) => (
              <div
                key={label}
                className={`flex h-16 w-28 items-center justify-center border border-border bg-card text-xs ${radius}`}
              >
                {label}
              </div>
            ))}
            <div className="flex h-16 w-28 items-center justify-center rounded-lg bg-card text-xs shadow-panel">
              shadow-panel
            </div>
            <div className="flex h-16 w-28 items-center justify-center rounded-lg bg-popover text-xs shadow-overlay">
              shadow-overlay
            </div>
          </div>
          <div className="mt-4 flex min-w-0 flex-wrap gap-3">
            {DENSITY_TOKENS.map((name) => (
              <div key={name} className="flex flex-col items-start gap-1">
                <div
                  className="w-20 rounded-md border border-border bg-muted"
                  style={{ height: `var(--density-${name})` }}
                />
                <span className="text-xs text-muted-foreground">
                  {name} · {sizes[`density-${name}`] || "—"}
                </span>
              </div>
            ))}
          </div>
        </Section>

        {DESIGN_SECTIONS.map((section) => (
          <Section key={section} title={i18n._(SECTION_TITLES[section])}>
            <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
              {designCatalog
                .filter((entry) => entry.section === section)
                .map((entry) => (
                  <ComponentCard key={entry.file} entry={entry} />
                ))}
            </div>
          </Section>
        ))}
      </div>
    </div>
  );
}

function Section({
  title,
  children
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-4">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function ComponentCard({ entry }: { entry: DesignEntry }) {
  return (
    <article
      data-design-entry={entry.file}
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-4"
    >
      <h3 className="font-mono text-sm font-medium">{entryName(entry.file)}</h3>
      {entry.section === "utilities" ? (
        <p className="text-sm text-muted-foreground">
          <Trans>No interface of its own: it supports other components.</Trans>
        </p>
      ) : (
        <div className="min-w-0">{designDemos[entry.file]()}</div>
      )}
    </article>
  );
}
