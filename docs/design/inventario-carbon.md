# Carbon Component Inventory (`packages/react/src`)

## Method

Static grep audit across all 123 top-level entries (single files and component directories) under `packages/react/src/` in `tanmax-admin-v1`, counting matches for raw color literals (`#hex`, `rgb()`, `rgba()`), Tailwind palette color classes (`emerald-*`, `blue-*`, `red-*`, `gray-*`, `slate-*`, `black/*`, `white/*`, etc.), arbitrary radius or shadow utilities (`rounded-[...]`, `shadow-[...]`, `box-shadow-[...]`), and hardcoded English string literals. The measured source table is `inventario-raw.txt`; representative components with hits were opened directly (`Acknowledge.tsx`, `ActionBar.tsx`, `Alert.tsx`, `AutodeskViewer.tsx`, `Badge.tsx`, `BarProgress.tsx`, `BottomSheet.tsx`, `Brackets.tsx`, `Button.tsx`, `CarbonContext.tsx`, `Carousel.tsx`, `Chart.tsx`, `Checkbox.tsx`, `ColorPicker.tsx`, `Command.tsx`, `Copy.tsx`, `DateTime.tsx`, `Drawer.tsx`, `Dropdown.tsx`, `File.tsx`, `FunnelChart.tsx`, `HTML.tsx`, `ImageZoomViewer.tsx`, `Input.tsx`, `LabelWithHelp.tsx`, `Menubar.tsx`, `Modal.tsx`, `nav-sheet.css`, `NavRail.tsx`, `Number.tsx`, `Progress.tsx`, `PulsingDot.tsx`, `ScrollArea.tsx`, `ShortcutKey.tsx`, `Sidebar.tsx`, `SignaturePad.tsx`, `Slider.tsx`, `Spinner.tsx`, `SplitButton.tsx`, `Switch.tsx`, `Tabs.tsx`, `TextShimmer.tsx`, `Toast.tsx`, `TrackedEntityPicker.tsx`, `TVColorBars.tsx`) to verify context and missing CSS theme variables.

## Full Component Table

| Component | Files | Raw colors | Palette classes | Arbitrary radius/shadow | English literals | Fix needed |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `Accordion.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Acknowledge.tsx` | 1 | 1 | 6 | 0 | 6 | tokens, i18n |
| `ActionBar.tsx` | 1 | 0 | 3 | 0 | 0 | tokens |
| `ActionMenu.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `ActionPresentation.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Alert.tsx` | 1 | 0 | 31 | 0 | 0 | tokens |
| `AnnouncementBar.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `AutodeskViewer.tsx` | 1 | 0 | 0 | 0 | 1 | i18n |
| `Avatar.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Badge.tsx` | 1 | 1 | 40 | 0 | 0 | tokens |
| `BarProgress.tsx` | 1 | 0 | 1 | 1 | 0 | tokens, radius |
| `BotProtection.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `BottomSheet.tsx` | 1 | 0 | 1 | 1 | 0 | tokens, radius |
| `Brackets.tsx` | 1 | 0 | 4 | 0 | 0 | tokens |
| `Button.tsx` | 1 | 2 | 4 | 2 | 0 | tokens, radius |
| `CarbonContext.tsx` | 1 | 0 | 0 | 0 | 1 | i18n |
| `CarbonPulse.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Card.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Carousel.tsx` | 1 | 0 | 0 | 0 | 2 | i18n |
| `Chart.tsx` | 1 | 1 | 0 | 2 | 0 | tokens, radius |
| `Checkbox.tsx` | 1 | 0 | 0 | 1 | 0 | radius |
| `ChoiceCard.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `ChoiceSelect.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `ClientOnly.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `CodeBlock.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `CodeBlockHighlighted.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Collapsible.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `ColorPicker.tsx` | 1 | 19 | 3 | 0 | 0 | tokens |
| `Combobox.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Command.tsx` | 1 | 0 | 3 | 0 | 0 | tokens |
| `Context.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Copy.tsx` | 1 | 0 | 2 | 0 | 0 | tokens |
| `Count.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `CreateableCombobox.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `CreateableMultiSelect.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Date` | 16 | 0 | 0 | 0 | 0 | none |
| `DateTime.tsx` | 1 | 0 | 0 | 0 | 3 | i18n |
| `DialogRoot.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `DisabledReason.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Dock.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `DocumentHidden.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Drawer.tsx` | 1 | 1 | 1 | 1 | 1 | tokens, radius, i18n |
| `Dropdown.tsx` | 1 | 3 | 1 | 3 | 0 | tokens, radius |
| `Editor` | 10 | 0 | 0 | 0 | 0 | none |
| `Enumerable.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `ErrorBoundary` | 10 | 0 | 0 | 0 | 0 | none |
| `ErrorReason.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `File.tsx` | 1 | 0 | 0 | 0 | 1 | i18n |
| `Form` | 5 | 0 | 0 | 0 | 0 | none |
| `FunnelChart.tsx` | 1 | 0 | 3 | 0 | 0 | tokens |
| `GeneratedAvatar.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Heading.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `HoverCard.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `HStack.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `HTML.tsx` | 1 | 0 | 3 | 0 | 0 | tokens |
| `IconButton.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `ImageZoomViewer.tsx` | 1 | 1 | 8 | 0 | 0 | tokens |
| `InlineTrigger.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Input.tsx` | 1 | 0 | 0 | 1 | 0 | radius |
| `InputOTP.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `InspectionPlanPanes.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Kbd.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Label.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `LabelWithHelp.tsx` | 1 | 0 | 0 | 0 | 1 | i18n |
| `Loading.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Menu.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Menubar.tsx` | 1 | 1 | 0 | 1 | 0 | tokens, radius |
| `MenuSheet.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Modal.tsx` | 1 | 1 | 1 | 1 | 1 | tokens, radius, i18n |
| `ModalCard.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `ModalDrawer.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `MultiSelect.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `nav-sheet.css` | 1 | 1 | 0 | 0 | 0 | tokens |
| `NavRail.tsx` | 1 | 0 | 2 | 0 | 1 | tokens, i18n |
| `NavSheet.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `NonNettableBadge.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Number.tsx` | 1 | 0 | 4 | 0 | 0 | tokens |
| `OperatingSystem.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Paragraph.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `PickerList.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Popover.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `PopupSheet.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `PrefetchLink.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Progress.tsx` | 1 | 0 | 1 | 0 | 0 | tokens |
| `PulsingDot.tsx` | 1 | 0 | 8 | 0 | 0 | tokens |
| `Radio.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `RecordOutlet.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Resizable.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `RichText` | 17 | 0 | 0 | 0 | 0 | none |
| `RouteAnnouncer.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `RouteDialogScope.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `ScrollArea.tsx` | 1 | 0 | 0 | 1 | 0 | radius |
| `Select.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `SelectSheet.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Separator.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `ShortcutHelpOverlay.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `ShortcutKey.tsx` | 1 | 0 | 2 | 3 | 0 | tokens, radius |
| `shortcuts.ts` | 1 | 0 | 0 | 0 | 0 | none |
| `Sidebar.tsx` | 1 | 0 | 0 | 2 | 0 | radius |
| `SignaturePad.tsx` | 1 | 1 | 0 | 0 | 1 | tokens, i18n |
| `Skeleton.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Slider.tsx` | 1 | 0 | 1 | 0 | 0 | tokens |
| `Spinner.tsx` | 1 | 0 | 0 | 0 | 1 | i18n |
| `SplitButton.tsx` | 1 | 1 | 0 | 1 | 0 | tokens, radius |
| `Status.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Subheading.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Switch.tsx` | 1 | 0 | 1 | 0 | 0 | tokens |
| `TabBar.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Table.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Tabs.tsx` | 1 | 0 | 0 | 2 | 0 | radius |
| `Textarea.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `TextShimmer.tsx` | 1 | 2 | 0 | 0 | 0 | tokens |
| `Toast.tsx` | 1 | 0 | 8 | 0 | 0 | tokens |
| `Toggle.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `ToggleGroup.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `Tooltip.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `TrackedEntityPicker.tsx` | 1 | 0 | 3 | 0 | 0 | tokens |
| `TruncatedTooltipText.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `TVColorBars.tsx` | 1 | 22 | 0 | 0 | 0 | tokens |
| `VariableText` | 4 | 0 | 0 | 0 | 0 | none |
| `Viewport.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `VStack.tsx` | 1 | 0 | 0 | 0 | 0 | none |
| `WeekHours` | 4 | 0 | 0 | 0 | 0 | none |

## Totals

- **Components audited**: 123 (78 `none`, 45 with at least one hit)
- **With raw colors**: 15
- **With palette classes**: 26
- **With arbitrary radius/shadow**: 15
- **With English literals**: 12

### Notes from Inspected Components

- **Focus rings & chrome**: `Button.tsx`, `Command.tsx` (`asButton`), and `NavRail.tsx` hardcode `after:border-blue-500 after:ring-blue-500/20` instead of reading `--ring`.
- **Status palettes**: `Badge.tsx` (40 palette hits + `dark:bg-[#373737]`), `Alert.tsx` (31 gradient-fade palette hits), `PulsingDot.tsx` (8), `Toast.tsx` (`bg-blue-700` success, `bg-red-600` error, `selection:bg-slate-900`), `TrackedEntityPicker.tsx` (3), `Copy.tsx` (2), `BarProgress.tsx` (1), and `Progress.tsx` (1) hardcode Tailwind palette hues because `themes.ts` lacks `--warning`, `--info`, and status `-bg`/`-fg` tokens.
- **Dark inset shadows & shimmer**: `Button.tsx`, `Drawer.tsx`, `Dropdown.tsx`, `Menubar.tsx`, `Modal.tsx`, and `SplitButton.tsx` inline `rgb()`/`rgba()` shadows; `TextShimmer.tsx` sets `[--base-color:#a1a1aa]` / `[--base-gradient-color:#000]` and dark hexes; `nav-sheet.css` hardcodes `--rsbs-backdrop-bg: rgb(0 0 0 / 0.4)`.
- **Untranslated UI strings vs. intentional/grep-artifact hits**: `Modal.tsx` and `Drawer.tsx` (`Close`), `Carousel.tsx` (`Previous slide`, `Next slide`), `Spinner.tsx` (`Loading`), and `AutodeskViewer.tsx` (fallback message) lack Lingui wrappers. By contrast, `DateTime.tsx`, `LabelWithHelp.tsx`, and `NavRail.tsx` already wrap their UI labels in `<Trans>`; `Acknowledge.tsx` holds legally-fixed English ITAR certification copy plus a commented-out `AcademyBanner` (source of its raw hex hit); `CarbonContext.tsx` and `SignaturePad.tsx` only have developer `Error` messages; `File.tsx` has no visible English copy; `TVColorBars.tsx` (22 SMPTE broadcast bars) and `ColorPicker.tsx` (`SWATCHES` samples) are intentional color data (though `ColorPicker.tsx` `ring-black/10` should use `--border`); `Chart.tsx` raw `#ccc`/`#fff` appear inside Recharts SVG attribute selectors.

## Tailwind Theme Variables Used by Components but NOT Defined in `themes.ts` / `apps/erp/app/styles/tailwind.css`

Verified by cross-checking `packages/utils/src/themes.ts`, `apps/erp/app/styles/tailwind.css`, `packages/config/tailwind/theme.css`, and inspected components in `packages/react/src/`:

- `--ring-color`: referenced by `Input.tsx:39` (`focus-within:box-shadow-[inset 0 0 0 2px var(--ring-color)]`). Only `--ring` / `--color-ring` exist.
- `--color-foreground-muted` (utility `text-foreground-muted`): referenced by `Modal.tsx:249` (`data-[state=open]:text-foreground-muted`). Only `--muted-foreground` / `--color-muted-foreground` exist.
- `--color-light-900` and `--color-light-50` (utilities `tw-bg-light-900`, `dark:bg-light-50`): referenced by `ActionBar.tsx:61` alongside legacy `tw-` prefixed utilities. No `light-*` scale is defined in `themes.ts` or `tailwind.css`.
- `--animate-slide-up-fade` (utility `animate-slide-up-fade`): referenced by `FunnelChart.tsx:201`. Not defined in `apps/erp/app/styles/tailwind.css` or `packages/config/tailwind/theme.css`.
- `--button-primary-shadow` (mapped by `--shadow-button-primary` in `theme.css:295`, used by `SplitButton.tsx:117` `dark:hover:shadow-button-primary`): defined only under `.dark` in `apps/erp/app/styles/tailwind.css`; **undefined in `:root` (light mode)**.
- `--button-danger-shadow` (mapped by `--shadow-button-danger` in `theme.css:296`) and `--danger-drop-shadow` (`tailwind.css:148`, `.dark` only): `--button-danger-shadow` is **undefined in both `:root` and `.dark`**, and `--danger-drop-shadow` is undefined in `:root`.
- `--border-primary` (referenced by `--shadow-inset-image-border` in `theme.css:297`): **undefined** in `themes.ts` and `tailwind.css` (only `--border` exists).
- Semantic status and brand accent tokens from `tokens/source/semantic.tokens.json` (`--warning`, `--warning-foreground`, `--info`, `--info-foreground`, `--status-*-bg`/`--status-*-fg`, `--brand-accent`): **not emitted** by `themes.ts` or `apps/erp/app/styles/tailwind.css` (only `--destructive` and `--success` exist), forcing `Alert.tsx`, `Badge.tsx`, `PulsingDot.tsx`, and `Toast.tsx` onto raw Tailwind palette classes.
- Uninspected multi-file subdirectories (`Date/`, `Editor/`, `ErrorBoundary/`, `Form/`, `RichText/`, `VariableText/`, `WeekHours/`): **UNKNOWN** whether internal files reference additional undefined Tailwind theme variables beyond the grep scan.
