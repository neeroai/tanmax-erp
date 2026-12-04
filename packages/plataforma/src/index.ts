// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import {
  inertValue,
  returnEmptyArray,
  returnEmptyString,
  returnFalse,
  returnNull
} from "./_inert";
import { z } from "zod";

export const hasOnshapeIntegration = returnFalse;
export const getIntegrationConfigById = returnNull;
export const OnshapeLogo: any = inertValue();
export type OnshapeLogo = any;
export function getIntegrationIdsByRole(..._args: any[]): string[] {
  return [];
}
export type StandardFieldWriter = any;
export const BOM_LINE_FIELDS: any = inertValue();
export const bomLineItemType = returnNull;
export const CUSTOM_FIELD_TYPE_LABELS: Record<number, string> = {};
export const changeNoticeDescriptionJson = returnNull;
export const defaultUnitOfMeasureCode = returnNull;
export const externalIdForAssembly = returnNull;
export const externalIdForBomLine = returnNull;
export const externalIdForPart = returnNull;
export function flattenNodes(
  ..._args: any[]
): { partNumber: string; children: any[]; [key: string]: any }[] {
  return [];
}
export const IDENTITY_FIELDS: any = inertValue();
export const ITEM_METHOD_TYPES: any = inertValue();
export const ITEM_REPLENISHMENT_SYSTEMS: any = inertValue();
export const ITEM_TRACKING_TYPES: any = inertValue();
export const isModelReleaseItem = returnFalse;
export const MAPPABLE_VALUE_TYPES: Record<string, readonly number[]> = {};
export const MAPPING_MODES: any = inertValue();
export const mergeChangeNoticeEdit = returnNull;
export const mergeExistingItemEdits = returnEmptyArray;
export const normalizeConfiguration = returnNull;
export const pickAdoptTarget = returnNull;
export const pickBomChildRow = returnNull;
export const pickReuseRow = returnNull;
export const pickRevisionBase = returnNull;
export function picksCredentialFreeEmail(_id: string, _metadata: unknown) { return false; }
export const proposeItem = returnNull;
export const releaseBomKey = returnNull;
export const STANDARD_FIELD_IDS: any = inertValue();
export const standardField = returnNull;
export const standardSourceErrors = returnEmptyArray;
export const targetKey = returnNull;
export const translationErrors: any = inertValue();
export const StripeConnect: any = inertValue();
export type StripeConnect = any;
export const OnshapeGovernment: any = inertValue();
export type OnshapeGovernment = any;
export const ONSHAPE_PROPERTIES: Record<string, any> = {};
export const onshapePropertyField = returnNull;
export const Onshape: any = inertValue();
export type Onshape = any;
export type OnshapePropertyValue = any;
export const bomColumnIds = returnEmptyArray;
export const parseDescriptionModes = returnEmptyArray;
export const parsePropertyMap = returnEmptyArray;
export type OnshapePanelMe = any;
export type PlanMappingContext = any;
export type StandardSources = any;
export function assemblyCurrentFileRows(_args: {
  plan?: any;
  ties?: any;
  itemIdFor?: (partNumber: string) => string | null;
  [key: string]: any;
}): {
  models: any[];
  drawings: {
    drawingElementId: string;
    documentId: string;
    wvm: "v" | "w";
    wvmId: string;
    name: string;
    microversionId: string;
    targets: AssetTarget[];
    [key: string]: any;
  }[];
  [key: string]: any;
} {
  return { models: [], drawings: [] };
}
export const buildAssemblyPlan = returnNull;
export const describeBomPayload = returnNull;
export const identityValue = returnNull;
export const missingBomColumnsMessage = returnEmptyString;
export function parseBomTree(..._args: any[]): {
  root: any;
  lines: { partNumber: string; children: any[]; [key: string]: any }[];
  missingColumns: string[];
  blankColumns: string[];
  [key: string]: any;
} {
  return { root: null, lines: [], missingColumns: [], blankColumns: [] };
}
export const parseProperties = returnEmptyArray;
export const rowDrawingKey = returnNull;
export const sourceLabel = returnNull;
export function withAssemblyDrawings(
  refused: any,
  _tied?: any
): { plan: any; ties: any; [key: string]: any } {
  return { plan: refused, ties: [] };
}
export function withCurrentFiles<T>(plan: T, ..._rest: any[]): T {
  return plan;
}
export const withoutProperties = returnEmptyArray;
export type PlanMappingRow = any;
export const buildPartPlan = returnNull;
export const hasIdentityOverride = returnFalse;
export const mapsPartProperties = returnEmptyArray;
export const withIdentitySources = returnEmptyArray;
export function drawingModels(..._args: any[]): Map<string, any> {
  return new Map();
}
export function groupRevisionsIntoReleases(
  ..._args: any[]
): { releaseId: string; items: any[]; [key: string]: any }[] {
  return [];
}
export const releaseSources = returnEmptyArray;
export type ReleaseCarbonItemRow = any;
export const releaseDrawingFileName: any = inertValue();
export const resolveReleaseStates = returnEmptyArray;
export type PanelAssemblyLineInput = any;
export type PanelItemRow = any;
export const buildAssemblyLineStatuses = returnEmptyArray;
export const buildPartStatuses = returnEmptyArray;
export const QuickBooks: any = inertValue();
export type QuickBooks = any;
export const Ramp: any = inertValue();
export type Ramp = any;
export const Xero: any = inertValue();
export type Xero = any;
export const PANEL_SESSION_MESSAGE: any = inertValue();
export const OnshapePanel: any = inertValue();
export type OnshapePanel = any;
export const parsePanelContext = returnNull;
export const Email = { id: "email" } as const;
export type Email = typeof Email;
export function emailSettingsForm(..._args: any[]): any { return null; }
export const Gmail: any = inertValue();
export type Gmail = any;
export function picksServerMail(_id: string, _metadata: unknown) { return false; }
export const resolveIntegrationTopology = returnNull;
export const quickInstallConnectors: any = inertValue();

import {
  resolveIntegrationSecrets as resolveVaultedSecrets,
  splitSecrets as splitIntegrationSecrets
} from "./integrations/secrets";
import type { PlanItem, PlanMethod } from "./onshape";
/**
 * The company's integrations with `email` settled once for the layout
 * (`integrations.has("email")`): active exactly when server mail is configured,
 * which is the only route `companyMailRoute` can send through in Tanmax v1.
 * Never null: `useIntegrations` reads `.find` on the list.
 */
export function withEmailDelivery<T extends { id: string; active?: boolean | null }>(
  integrations: T[],
  _companyId: string,
  serverMailConfigured: boolean
): T[] {
  const rest = integrations.filter((integration) => integration.id !== "email");
  const own = integrations.find((integration) => integration.id === "email" && integration.active === true &&
    (integration as T & { metadata?: { provider?: string } }).metadata?.provider === "resend");
  if (own) {
    const config = own as T & { metadata?: { fromEmail?: unknown }; secretRef?: unknown };
    return typeof config.secretRef === "string" && config.secretRef.length > 0 &&
      typeof config.metadata?.fromEmail === "string" && config.metadata.fromEmail.trim().length > 0
      ? [...rest, own] : rest;
  }
  if (!serverMailConfigured) return rest;
  const saved = integrations.find((integration) => integration.id === "email");
  return [...rest, { ...(saved ?? {}), id: "email", active: true } as T];
}
export type IntegrationID = string;
export type IntegrationSettingOption = {
  value: string;
  label: string;
  [key: string]: any;
};
export type IntegrationSetting = {
  name: string;
  label: string;
  type: string;
  required?: boolean;
  value?: any;
  listOptions?: IntegrationSettingOption[];
  group?: string;
  [key: string]: any;
};
export type IntegrationSettingGroup = {
  name: string;
  label?: string;
  [key: string]: any;
};
export type IntegrationAction = {
  name: string;
  label?: string;
  [key: string]: any;
};
export type Integration = {
  id: IntegrationID;
  name: string;
  description?: string;
  category?: string;
  active: boolean;
  settings: IntegrationSetting[];
  actions?: IntegrationAction[];
  onClientInstall?: () => void | Promise<void>;
  oauth?: {
    authUrl: string;
    clientId: string;
    redirectUri: string;
    scopes: readonly string[];
    [key: string]: any;
  };
  [key: string]: any;
};
export type QuickInstallConnector = { [key: string]: any };
export type IntegrationHealthcheckResult = { [key: string]: any };
export type DescriptionModes = { [key: string]: any };
export type StandardFieldId = string;
export type SyncProviderCapabilities = {
  maxJournalDimensionSlots?: number;
  [key: string]: any;
};

export type PartPlanRow = {
  partId: string;
  action: string;
  itemId?: string | null;
  item?: { revision?: string; readableId?: string; [key: string]: any } | null;
  current?: any;
  target?: any;
  changes?: any;
  microversionId?: string;
  partNumber?: string | null;
  name?: string;
  revision?: string;
  cadUnchanged?: boolean;
  customFields?: any[];
  [key: string]: any;
};
export type PartPlan = {
  kind?: string;
  documentId: string;
  wv: "v" | "w";
  wvId: string;
  elementId: string;
  configuration?: any;
  options?: any;
  rows: PartPlanRow[];
  [key: string]: any;
};
export type ReleasePlanItem = {
  partNumber: string;
  elementType: number;
  elementId: string;
  isAssembly?: boolean;
  [key: string]: any;
};
export type OnshapeBomNode = {
  partNumber: string;
  children: OnshapeBomNode[];
  [key: string]: any;
};
export type PlanItemRow = { [key: string]: any };
export type MappedRowPlan = { [key: string]: any };
export type ProposedItem = { [key: string]: any };
export type ItemEdit = { [key: string]: any };
export type ItemFieldSnapshot = { [key: string]: any };
export type PlanCustomField = { [key: string]: any };
export type PlanCustomFieldDefinition = { [key: string]: any };
export type PropertyMapEntry = { [key: string]: any };
export type OnshapePushDefaults = { [key: string]: any };
export type OwnedFieldChange = {
  field: "name" | "description";
  from?: string | null;
  to: string | null;
  [key: string]: any;
};
export type PartPlanRowLike = PartPlanRow;

export function resolveCapabilities(..._args: any[]): SyncProviderCapabilities {
  return {};
}
/** The integrations/secrets split (the stub returned `{}` and wiped every integration's metadata on save). */
export function splitSecrets(integrationId: string, metadata: unknown) {
  return splitIntegrationSecrets(integrationId, metadata);
}
export function resolveIntegrationSecrets(
  ...args: Parameters<typeof resolveVaultedSecrets>
) {
  return resolveVaultedSecrets(...args);
}
export function mergeEditsForCreates(..._args: any[]): {
  ok: boolean;
  errors: any;
  items: Map<string, any>;
  [key: string]: any;
} {
  return { ok: true, errors: [], items: new Map() };
}
export function mergeCustomFieldValues(..._args: any[]): {
  ok: boolean;
  errors: string[];
  changed: Record<string, any>;
  values: any;
  [key: string]: any;
} {
  return { ok: true, errors: [], changed: {}, values: {} };
}
export function mappedFieldValues(..._args: any[]): {
  values: Record<string, any>;
  fieldIds: Set<string>;
  [key: string]: any;
} {
  return { values: {}, fieldIds: new Set() };
}
export function createdItemExtras(..._args: any[]): Record<string, any> {
  return {};
}
export function assemblyAssetRows(_input: {
  linkFor?: (partNumber: string, source: any) => any;
  [key: string]: any;
}): {
  unlinked: number;
  models: any[];
  drawingTargets: AssetTarget[];
  drawings: number;
  current: { models: number; drawings: number };
  [key: string]: any;
} {
  return {
    unlinked: 0,
    models: [],
    drawingTargets: [],
    drawings: 0,
    current: { models: 0, drawings: 0 }
  };
}
export function reconcilePushDefaults(..._args: any[]): {
  methodTypeForMake?: string;
  methodTypeForBuy?: string;
  [key: string]: any;
} {
  return {};
}
export function everyPushTargets(..._args: any[]): {
  descriptions: string[];
  itemFields: string[];
  customFieldIds: string[];
  [key: string]: any;
} {
  return { descriptions: [], itemFields: [], customFieldIds: [] };
}
export const integrations: Integration[] = [
  {
    id: "email", name: "Email", description: "Company email via Resend", category: "Other", active: true, logo: () => null,
    settings: [
      { name: "provider", label: "Provider", type: "cards", required: true, value: "resend", listOptions: [{ value: "resend", label: "Resend" }] },
      { name: "fromEmail", label: "From email", type: "text", required: true },
      { name: "resendDomainId", label: "Resend domain ID", type: "text", required: true },
      { name: "apiKey", label: "API key", type: "secret" }
    ],
    schema: z.object({ provider: z.literal("resend"), fromEmail: z.email(), resendDomainId: z.uuid(), apiKey: z.string().optional() })
  },
  {
    id: "sae",
    name: "SAE",
    description: "Installation eligibility from SAE",
    category: "Other",
    active: true,
    logo: () => null,
    settings: [
      {
        name: "webhookSigningSecret",
        label: "Signing secret (base64)",
        type: "secret"
      },
      {
        name: "maxAgeSeconds",
        label: "Maximum snapshot age (seconds)",
        type: "number",
        required: true,
        value: 900
      }
    ],
    schema: z.object({
      webhookSigningSecret: z.string().refine(
        (value) => value === "" || (
          value.length <= 256 &&
          value.length / 4 * 3 - (value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0) >= 32 &&
          /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/][AQgw]==|[A-Za-z0-9+/]{2}[AEIMQUYcgkosw048]=)?$/.test(value)
        ),
        "Enter a base64 key of at least 32 bytes"
      ).optional(),
      maxAgeSeconds: z.coerce.number().int().min(1).max(86400)
    })
  }
];
export function getIntegrationsByRole(..._args: any[]): Integration[] {
  return [];
}
export function bomAssemblySources(
  ..._args: any[]
): {
  kind: string;
  documentId: string;
  wvm: "v" | "w";
  wvmId: string;
  elementId: string;
  configuration?: string | null;
}[] {
  return [];
}
export function buildReleasePlan(..._args: any[]): {
  items: PlanItem[];
  children: PlanItem[];
  methods: PlanMethod[];
  [key: string]: any;
} {
  return { items: [], children: [], methods: [] };
}
export type AssetTarget = {
  itemId: string;
  partNumber: string;
  kind: "assembly" | "partstudio";
  documentId: string;
  wvm: "v" | "w";
  wvmId: string;
  elementId: string;
  partId?: string;
  configuration?: string | null;
  [key: string]: any;
};
