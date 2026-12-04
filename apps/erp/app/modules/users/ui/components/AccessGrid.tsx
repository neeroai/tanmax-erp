// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only (ApiKeysForm,
// EmployeeTypeForm, EmployeePermissionsForm, BulkEditPermissionsForm).

import {
  type Level,
  LEVELS,
  MODULES,
  moduleOf,
  PAGES,
  type Page
} from "@carbon/database/access";
import type { StoredGrant } from "@carbon/database/access-write";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { useMemo } from "react";
import { LuChevronRight } from "react-icons/lu";

/** The select's value for "no grant stored here": the subject inherits. */
const INHERIT = "inherit";

type AccessGridProps = {
  /** The pages the subject may hold; every page by default. */
  pages?: readonly Page[];
  /** The grants stored for the subject: a null `page` covers the module. */
  value: readonly StoredGrant[];
  onChange: (grants: StoredGrant[]) => void;
  label?: string;
  isDisabled?: boolean;
  /** Per module, the highest level a module-wide grant may set. */
  selectAllCaps?: Partial<Record<string, Level>>;
  /** Per page id, the level the subject holds without a grant of its own. */
  inherited?: Partial<Record<string, Level>>;
};

const levelsUpTo = (max: Level) => LEVELS.slice(0, LEVELS.indexOf(max) + 1);

const sameSlot = (grant: StoredGrant, module: string, page: string | null) =>
  grant.module === module && grant.page === page;

/**
 * One row per module, opening to its pages. Each row picks a level or leaves
 * the slot empty (inherit), so the grid edits exactly the stored grants.
 */
const AccessGrid = ({
  pages = PAGES,
  value,
  onChange,
  label,
  isDisabled = false,
  selectAllCaps = {},
  inherited = {}
}: AccessGridProps) => {
  const { t } = useLingui();
  const levelLabel: Record<Level, string> = {
    None: t`None`,
    View: t`View`,
    Create: t`Create`,
    Edit: t`Edit`,
    Full: t`Full`
  };

  const modules = useMemo(
    () =>
      MODULES.map((module) => ({
        ...module,
        pages: pages.filter((page) => moduleOf(page.id) === module.id)
      })).filter((module) => module.pages.length > 0),
    [pages]
  );

  const levelAt = (module: string, page: string | null) =>
    value.find((grant) => sameSlot(grant, module, page))?.level ?? null;

  const setLevel = (module: string, page: string | null, level: string) => {
    const rest = value.filter((grant) => !sameSlot(grant, module, page));
    onChange(
      level === INHERIT
        ? rest
        : [...rest, { module, page, level: level as Level } as StoredGrant]
    );
  };

  const levelSelect = (
    id: string,
    current: Level | null,
    options: readonly Level[],
    onSelect: (level: string) => void,
    inheritHint?: Level
  ) => (
    <Select
      value={current ?? INHERIT}
      onValueChange={onSelect}
      disabled={isDisabled}
    >
      <SelectTrigger id={id} className="w-[170px] shrink-0">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={INHERIT}>
          {inheritHint ? t`Inherit (${levelLabel[inheritHint]})` : t`Inherit`}
        </SelectItem>
        {options.map((level) => (
          <SelectItem key={level} value={level}>
            {levelLabel[level]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <div className="flex w-full flex-col gap-2">
      {label && <Label>{label}</Label>}
      <div className="flex flex-col divide-y divide-border rounded-md border border-border">
        {modules.map((module) => {
          const pageGrants = value.filter(
            (grant) => grant.module === module.enum && grant.page !== null
          ).length;
          const cap = selectAllCaps[module.id] ?? "Full";
          return (
            <Collapsible key={module.id}>
              <div className="flex items-center justify-between gap-3 px-3 py-2">
                <CollapsibleTrigger className="group flex min-w-0 flex-1 items-center gap-2 text-left text-sm font-medium">
                  <LuChevronRight className="size-4 shrink-0 transition-transform group-data-[state=open]:rotate-90" />
                  <span className="truncate">{module.label}</span>
                  {pageGrants > 0 && (
                    <span className="text-xs text-muted-foreground">
                      {t`${pageGrants} pages set`}
                    </span>
                  )}
                </CollapsibleTrigger>
                {levelSelect(
                  `access-${module.id}`,
                  levelAt(module.enum, null),
                  levelsUpTo(cap),
                  (level) => setLevel(module.enum, null, level)
                )}
              </div>
              <CollapsibleContent>
                <div className="flex flex-col gap-1 bg-muted/30 px-3 py-2">
                  {module.pages.map((page) => (
                    <div
                      key={page.id}
                      className="flex items-center justify-between gap-3 py-1 pl-6"
                    >
                      <span className="min-w-0 truncate text-sm">
                        {page.label}
                      </span>
                      {levelSelect(
                        `access-${page.id}`,
                        levelAt(module.enum, page.id),
                        levelsUpTo(page.maxLevel),
                        (level) => setLevel(module.enum, page.id, level),
                        inherited[page.id]
                      )}
                    </div>
                  ))}
                </div>
              </CollapsibleContent>
            </Collapsible>
          );
        })}
      </div>
    </div>
  );
};

export default AccessGrid;
