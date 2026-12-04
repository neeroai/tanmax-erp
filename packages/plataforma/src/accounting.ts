// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import {
  UNAVAILABLE_MESSAGE,
  inertValue,
  noop,
  readEmptyList,
  readLoose,
  readNull,
  returnEmptyArray,
  returnFalse,
  returnNull,
  writeUnavailable
} from "./_inert";

export const getUnmappedRequiredAccounts = readLoose;
export const getUnmappedTaxCodes = readLoose;
export const JOURNAL_ENTRY_SOURCE_TYPES: string[] = [];
export const loadReverseChargeCodeIds = readLoose;
export const POSTING_POLICY: Record<string, any> = {};
export const suggestAccountMatchesWithAI = readNull;
export const upsertAccountMappings = writeUnavailable;
export const upsertDimensionValueMapping = writeUnavailable;
export const upsertTaxCodeMappings = writeUnavailable;
export const validateDimensionSlots = returnEmptyArray;
export const buildRilletFieldTarget = returnNull;
export const buildXeroTrackingTarget = returnNull;
export const getAccountingIntegration = readNull;
export const ProviderID: any = inertValue();
export type ProviderID = any;
export const QBO_DIMENSION_TARGET_CLASS: string = "qbo-dimension-target-class";
export const QBO_DIMENSION_TARGET_DEPARTMENT: string =
  "qbo-dimension-target-department";
export type TaxRateOption = any;
export const toXeroTaxRateOptions = returnEmptyArray;
export type PostingSourceFamily = any;
export const getSyncOperations = readLoose;
export const getSyncOperationsExportPage = readNull;
export type SyncOperationCursor = any;
export type SyncOperationExportRow = any;
export const metadataOnConnect = returnNull;
export type ProviderIntegrationMetadata = any;
export const connectedOrganizationId = returnNull;
export const buildQboPaymentSyncChange = returnNull;
export const parseStoredCredentials = returnEmptyArray;
export const getRilletPaymentSyncEntityId = returnNull;
export type AccountingEntity = any;
export type AccountingSyncPayload = any;
export const getXeroBillPaymentSyncEntityId = returnNull;
export const getXeroPaymentSyncEntityId = returnNull;
export const isTrialBalanceProvider: any = inertValue();
export function pullTrialBalanceFromProvider(
  ..._args: any[]
): Promise<{ unmapped: any[]; ambiguous: any[]; [key: string]: any }> {
  return Promise.resolve({ unmapped: [], ambiguous: [] });
}
export const buildDimensionValueMappingEntityId = returnNull;
export const buildTaxCodeMappingEntityId = returnNull;
export const computeUnmappedTaxCodes = returnEmptyArray;
export const getAccountMappings = readEmptyList;
export const getAccountsBlockingSync = returnNull;
export const getDimensionValueMappings = readEmptyList;
export const getFullChartMappableAccounts = returnEmptyArray;
export const getTaxCodeMappings = readEmptyList;
export const getUnmappedPostingAccounts = returnEmptyArray;
export const getUnmappedSlottedDimensionValues = readEmptyList;
export const loadAccountDefaultAccountIds = returnEmptyArray;
export function loadTaxCodeUsage(..._args: any[]): Promise<any[]> {
  return Promise.resolve([]);
}
export const matchAccountsByCode = returnNull;
export const matchDimensionValuesByName = returnNull;
export const matchTaxCodesByRate = returnNull;
export const NO_TAX_CODE_FALLBACK_PROVIDERS: Set<string> = new Set<string>();
export const NO_TAX_CODE_MAPPING_ID: string = "no-tax-code-mapping-id";
export function resolveDimensionValueLabels(
  ..._args: any[]
): Promise<Map<string, string>> {
  return Promise.resolve(new Map());
}
export const resolvePostingSyncSettings = returnNull;
export type SyncOperation = any;
export const selectRequiredMappingAccountIds = returnEmptyArray;
export const selectUnmappedRequiredAccounts = returnEmptyArray;
export const unmappedNoTaxCodeDirections = returnFalse;
export const qboSyncerRegistry: any = inertValue();
export const REQUIRED_SYNC_SUBSCRIPTIONS: Record<string, any> = {};
export const rilletSyncerRegistry: any = inertValue();
export const SpendProviderID: any = inertValue();
export type SpendProviderID = any;
export type SyncerRegistry = any;
export type SyncProviderID = any;
export const xeroSyncerRegistry: any = inertValue();
export type AccountingEntityType = any;
export class AccountingAuthError extends Error {
  [key: string]: any;
  constructor(message: string = UNAVAILABLE_MESSAGE, ..._rest: any[]) {
    super(message);
    this.name = "AccountingAuthError";
  }
}
export const aggregateJournalEntriesForDate = returnNull;
export const claimPendingOperations = writeUnavailable;
export const completeOperation = writeUnavailable;
export const enqueueSyncOperation = writeUnavailable;
export const failOperation = writeUnavailable;
export const getPostingSyncSourceTypeSkipReason = returnNull;
export type JournalEntrySyncer = any;
export const mapJournalEntryToManualJournal = returnNull;
export class RatelimitError extends Error {
  [key: string]: any;
  constructor(message: string = UNAVAILABLE_MESSAGE, ..._rest: any[]) {
    super(message);
    this.name = "RatelimitError";
  }
}
export const runJournalEntryPreflight = returnNull;
export const providerSupportsMasterDataImport = returnNull;
export type SyncDirection = any;
export const ensureProviderSubscriptions = noop;
export const PAYMENT_PUSH_PROVIDERS: Set<string> = new Set<string>();
export const findPaymentCompositesByRemoteId = readNull;
export type ProviderChange = any;
export const providerSupportsIncrementalPull = returnNull;
export const fetchRemoteJournalTotals = readLoose;
export type RemoteJournalTotals = any;
export const toDebitSignedAmount = returnNull;
export const toPostingDateString = returnNull;
export const resolveSyncConfig = returnNull;
export type BatchSyncResult = any;
export const CHARGE_CREDIT_PROVIDERS: Set<string> = new Set<string>();
export type ChargePolicyInput = any;
export const getJournalPostingPolicyDecision = returnNull;
export const insertTerminalSyncOperation = writeUnavailable;
export type SyncOperationDirection = any;
export type SyncOperationTrigger = any;
export type SyncResult = any;
export const skipOperation = writeUnavailable;
export type NormalizedPayment = any;
export const upsertLocalPaymentDraft = writeUnavailable;
export const clearResolvedSyncOperations = readEmptyList;
export const CHARGE_NATIVE_VOID_PROVIDERS: any = inertValue();
export type GlobalSyncConfig = any;
export const MEMO_NATIVE_VOID_PROVIDERS: any = inertValue();
export const REIMBURSEMENT_NATIVE_VOID_PROVIDERS: any = inertValue();
export type SyncEntityType = any;
export const transitionOperation = readNull;

import { createHmac, timingSafeEqual } from "node:crypto";
import type { KyselyDatabase } from "@carbon/database/client";
import { round } from "@carbon/utils";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Kysely } from "kysely";
import { z } from "zod";

// The database enum `syncOperationStatus`, in its order (a status filter lists
// them in this order).
export const SyncOperationStatusSchema = z.enum([
  "Pending",
  "In Flight",
  "Completed",
  "Failed",
  "Warning",
  "Skipped",
  "Excluded"
]);
export type SyncOperationStatus = z.infer<typeof SyncOperationStatusSchema>;

/**
 * The moves an operator may make from Settings (Retry = to Pending, Skip = to
 * Skipped) next to the drain's own. Never out of In Flight to Pending: the
 * drain holds that claim, and a second run would push it twice.
 */
export const SYNC_OPERATION_ALLOWED_TRANSITIONS: Record<
  SyncOperationStatus,
  readonly SyncOperationStatus[]
> = {
  Pending: ["In Flight", "Skipped", "Failed", "Excluded"],
  "In Flight": ["Completed", "Failed", "Warning", "Skipped"],
  Completed: ["Pending"],
  Failed: ["Pending", "Skipped"],
  Warning: ["Pending", "Skipped"],
  Skipped: ["Pending"],
  Excluded: ["Pending"]
};

/** Why `from → to` is refused, or null when it is allowed. */
export function getSyncOperationTransitionError(
  from: string,
  to: string
): string | null {
  const allowed =
    SYNC_OPERATION_ALLOWED_TRANSITIONS[from as SyncOperationStatus];
  if (allowed?.includes(to as SyncOperationStatus)) return null;
  return `invalid transition ${from} → ${to}`;
}

export const AccountingSyncSchema = z.object({
  companyId: z.string(),
  provider: z.string(),
  syncType: z.enum(["webhook", "scheduled", "trigger"]).default("trigger"),
  syncDirection: z.enum([
    "push-to-accounting",
    "pull-from-accounting",
    "two-way"
  ]),
  entities: z.array(
    z.object({
      entityType: z.string(),
      entityId: z.string(),
      operation: z.enum(["create", "update", "delete", "sync"]).optional()
    })
  ),
  metadata: z.record(z.string(), z.unknown()).optional()
});

export type SyncProvider = {
  request: <T = any>(
    ...args: any[]
  ) => Promise<{ data: T | null; error: any; message?: string }>;
  listRemoteEntityIds: (entityType: string) => Promise<string[]>;
  getSyncConfig: (...args: any[]) => any;
  listChanges: (...args: any[]) => Promise<{
    changes: { updatedAt: string | null; [key: string]: any }[];
    [key: string]: any;
  }>;
  listChartOfAccounts: (...args: any[]) => Promise<any[]>;
  [key: string]: any;
};
export type XeroProvider = SyncProvider & {
  listTrackingCategories: (...args: any[]) => Promise<
    {
      TrackingCategoryID: string;
      Name: string;
      Options?: { TrackingOptionID: string; Name: string; Status?: string }[];
    }[]
  >;
};
export type QboProvider = SyncProvider & {
  listClasses: (...args: any[]) => Promise<{ Id: string; Name: string }[]>;
  listDepartments: (...args: any[]) => Promise<{ Id: string; Name: string }[]>;
};
export type RilletProvider = SyncProvider & {
  listFields: (...args: any[]) => Promise<
    {
      id: string;
      name: string;
      values?: { id: string; name: string; deactivated?: boolean }[];
    }[]
  >;
};
export type PostingSyncSettings = {
  dimensionSlots: { target: string; dimensionId: string; [key: string]: any }[];
  sourceTypes: Record<
    string,
    { enabled: boolean; granularity: string; [key: string]: any }
  >;
  [key: string]: any;
};
export type SyncBatchResult = {
  results: { localId?: string; remoteId?: string; [key: string]: any }[];
  [key: string]: any;
};
export const SyncFactory: {
  getSyncer: (...args: any[]) => {
    pushBatchToAccounting: (ids: string[]) => Promise<SyncBatchResult>;
    pullBatchFromAccounting: (ids: string[]) => Promise<SyncBatchResult>;
    [key: string]: any;
  };
  [key: string]: any;
} = {
  getSyncer: () => {
    throw new Error("No disponible en Tanmax v1");
  }
};
export function getProviderIntegration(
  ..._args: any[]
): XeroProvider & QboProvider & RilletProvider {
  throw new Error("No disponible en Tanmax v1");
}

export type AccountingProvider = SyncProvider & {
  listRemoteEntityIds: (entityType: string) => Promise<string[]>;
};
export type SyncContext = {
  client: any;
  database: Kysely<KyselyDatabase>;
  companyId: string;
  provider: SyncProvider;
  [key: string]: any;
};

export type MappingService = {
  getUnsyncedEntityIds: (...args: any[]) => Promise<string[]>;
  [key: string]: any;
};
export function createMappingService(..._args: any[]): MappingService {
  return {
    getUnsyncedEntityIds: () => Promise.resolve([]),
    getByEntity: () => Promise.resolve(null),
    getByExternalId: () => Promise.resolve(null),
    getEntityId: () => Promise.resolve(null),
    getExternalId: () => Promise.resolve(null),
    link: () => Promise.resolve(null)
  };
}

export function isTrialBalancePullError(error: unknown): error is Error {
  return false;
}

export function verifyRilletWebhookSignature({
  headers,
  body,
  token
}: {
  headers: {
    signature: string;
    timestamp: string;
    id: string;
    entity: string;
    event: string;
  };
  body: string;
  token: string;
}): boolean {
  if (
    !token ||
    !headers.timestamp ||
    !headers.id ||
    !headers.entity ||
    !headers.event ||
    !/^[a-f\d]{64}$/i.test(headers.signature)
  )
    return false;
  const expected = createHmac("sha256", token)
    .update(
      `${headers.timestamp}.${headers.id}.${headers.entity}.${headers.event}.${body}`
    )
    .digest();
  const actual = Buffer.from(headers.signature, "hex");
  return timingSafeEqual(expected, actual);
}

// ── Journal posting identity and the drain's own guards ──────────────────────
// Sources: accounting-sync-operations.test.ts (entity ids, stale window, failure
// envelopes, netting, memo party) and git show 1cc5e2db8:.claude/rules/accounting-sync-handlers.md.

const REVERSAL_SUFFIX = ":reversal";

/** The sync entity id of a journal push: the journal id, suffixed for its reversal. */
export function getJournalEntrySyncEntityId(
  journalId: string,
  reversal: boolean
): string {
  return reversal ? `${journalId}${REVERSAL_SUFFIX}` : journalId;
}

/** Inverse of getJournalEntrySyncEntityId. */
export function parseJournalEntrySyncEntityId(entityId: string): {
  journalId: string;
  reversal: boolean;
} {
  return entityId.endsWith(REVERSAL_SUFFIX)
    ? { journalId: entityId.slice(0, -REVERSAL_SUFFIX.length), reversal: true }
    : { journalId: entityId, reversal: false };
}

/** An In Flight claim older than this is abandoned and may be claimed again (10 minutes). */
export const SYNC_OPERATION_STALE_IN_FLIGHT_MS = 10 * 60 * 1000;

/** `metadata.settings.syncEnabled`; absent reads as ON (rows that predate the switch were syncing). */
export function isAccountingSyncEnabled(metadata: unknown): boolean {
  const settings = (
    metadata as { settings?: { syncEnabled?: unknown } } | null | undefined
  )?.settings;
  return settings?.syncEnabled !== false;
}

/** Net journal lines per account; accounts that net to zero drop. A line without an account nets under "". */
export function netJournalLinesPerAccount(
  lines: ReadonlyArray<{ accountId: string | null; amount: number }>
): Map<string, number> {
  const net = new Map<string, number>();
  for (const line of lines) {
    const key = line.accountId ?? "";
    net.set(key, round((net.get(key) ?? 0) + line.amount, 6));
  }
  for (const [key, amount] of net) if (amount === 0) net.delete(key);
  return net;
}

// Codes a journal pre-flight refuses with; anything else is not an envelope.
const JOURNAL_ENTRY_SYNC_ERROR_CODES = new Set([
  "UNMAPPED_ACCOUNTS",
  "UNMAPPED_TAX_CODES",
  "UNBALANCED_JOURNAL"
]);

export type JournalEntrySyncFailure = {
  errorCode: string;
  message: string;
  warning: boolean;
  metadata?: Record<string, unknown>;
};

export function isJournalEntrySyncFailure(
  error: unknown
): error is JournalEntrySyncFailure {
  if (!error || typeof error !== "object") return false;
  const e = error as Record<string, unknown>;
  return (
    typeof e.errorCode === "string" &&
    JOURNAL_ENTRY_SYNC_ERROR_CODES.has(e.errorCode) &&
    typeof e.message === "string" &&
    typeof e.warning === "boolean" &&
    (e.metadata === undefined ||
      (typeof e.metadata === "object" && e.metadata !== null))
  );
}

/** A structured pre-flight refusal, thrown so the batch path keeps its envelope. */
export class JournalEntrySyncError extends Error {
  readonly failure: JournalEntrySyncFailure;
  constructor(failure: JournalEntrySyncFailure) {
    super(failure.message);
    this.name = "JournalEntrySyncError";
    this.failure = failure;
  }
}

/**
 * The party a memo journal belongs to: through its lines (documentType Memo),
 * then memo.journalId for a journal whose lines carry no link. A void journal
 * is a new journal whose lines still point at the memo.
 */
export async function resolveMemoJournalPartyFromClient(
  client: SupabaseClient<any>,
  args: { companyId: string; journalId: string }
): Promise<"customer" | "supplier" | null> {
  const line = await client
    .from("journalLine")
    .select("documentId")
    .eq("companyId", args.companyId)
    .eq("journalId", args.journalId)
    .eq("documentType", "Memo")
    .not("documentId", "is", null)
    .limit(1)
    .maybeSingle();
  if (line.error)
    throw new Error(
      `Could not read the memo journal lines: ${line.error.message}`
    );
  const memoQuery = client
    .from("memo")
    .select("customerId, supplierId")
    .eq("companyId", args.companyId);
  const memo = line.data?.documentId
    ? await memoQuery.eq("id", line.data.documentId).maybeSingle()
    : await memoQuery.eq("journalId", args.journalId).limit(1).maybeSingle();
  if (memo.error)
    throw new Error(`Could not read the memo: ${memo.error.message}`);
  if (!memo.data) return null;
  if (memo.data.supplierId) return "supplier";
  if (memo.data.customerId) return "customer";
  return null;
}

// .ai/research/dimensional-pivot-reporting.md:62: Xero has two tracking categories.
export const XERO_MAX_JOURNAL_DIMENSION_SLOTS = 2;
