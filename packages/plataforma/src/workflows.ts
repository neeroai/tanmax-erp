// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import {
  looseValidator,
  readLoose,
  returnEmptyArray,
  returnFalse,
  returnNull
} from "./_inert";

export const fieldNotices = returnEmptyArray;
export const referenceIssues = returnEmptyArray;
export const buildCatalogOverlay = returnNull;
export const CUSTOM_FIELD_PREFIX: string = "custom-field:";
export const parseCustomFieldEventId = returnNull;
export const expectedClauseRightType = returnNull;
export const slugifyNodeName = returnNull;
export const isMultiSelect = returnFalse;
export function cardsOf(..._args: any[]): OperationCard[] {
  return [];
}
export const foldOperationTypes = returnEmptyArray;
export const truncateStarvedCards = returnEmptyArray;
export const integrationAppLabelKey = returnNull;
export const customFieldEventId = returnNull;
export type PairEntry = any;
export type ItemRef = any;
export type VariableRef = any;
export type PairValue = any;
export const createFixtureCatalog = returnNull;
export const t: any = {
  string: { kind: "primitive", of: "string" } as ValueType,
  number: { kind: "primitive", of: "number" } as ValueType,
  boolean: { kind: "primitive", of: "boolean" } as ValueType,
  date: { kind: "primitive", of: "date" } as ValueType,
  null: { kind: "primitive", of: "null" } as ValueType,
  json: { kind: "primitive", of: "json" } as ValueType,
  entity: (of: string): ValueType => ({ kind: "entity", of }),
  list: (of: ValueType): ValueType => ({ kind: "list", of }),
  record: (fields: Record<string, ValueType>): ValueType => ({
    kind: "record",
    fields
  })
};
export type TemplatePart = any;
export const NODE_KINDS: Record<string, any> = {};
export const nodeSchema: any = looseValidator();
export const nextNodeName = returnNull;
export type WorkflowNotice = any;
export const REFERENCE_ISSUE_CODES: string[] = [];
export const uniqueNodeName = returnNull;
export const availableVariables = returnEmptyArray;
export const createContext = returnNull;
export const variablesFromHandle = returnNull;
export const syncWorkflowTriggers = readLoose;
export const validateDefinition = returnNull;
export type RunTrigger = any;
export const runTriggerSchema: any = looseValidator();
export type ActionOutcome = any;
export type OperationOutcome = any;
export type RuntimeContext = any;
export type CustomFieldDef = any;
export type NodeResult = any;
export type IntegrationDeclarationLike = any;
export const findTriggerSchedule = returnNull;
export const nextRunAfter = returnNull;

import { Constants } from "@carbon/database";
import { ownersOf, tableReadGate } from "@carbon/database/access";
import { fnv1a64, type Operator } from "@carbon/utils";
import { z } from "zod";

export type PrimitiveName =
  | "string"
  | "number"
  | "boolean"
  | "date"
  | "null"
  | "json";

export type ValueType =
  | { kind: "primitive"; of: PrimitiveName }
  | { kind: "entity"; of: string }
  | { kind: "list"; of: ValueType }
  | { kind: "record"; fields: Record<string, ValueType> };

export type RuntimeValue =
  | { kind: "primitive"; of: any; value: any }
  | { kind: "pairs"; entries: { name: string; value: any }[] }
  | { kind: "list"; of?: any; items: RuntimeValue[] }
  | { kind: "record"; fields: Record<string, RuntimeValue> }
  | { kind: "entity"; of: string; id: string; row?: any };

export type ValueOrRef =
  | { kind: "literal"; type: ValueType; value: any }
  | { kind: "ref"; nodeId: string; output: string; path: string[] }
  | { kind: "item"; path?: string[]; [key: string]: any }
  | { kind: "template"; parts: any[]; [key: string]: any }
  | {
      kind: "pairs";
      entries: {
        name: string;
        value: ValueOrRef | undefined;
        [key: string]: any;
      }[];
      [key: string]: any;
    };

export type Origin = "Person" | "Service" | "Integration" | string;
export type Schedule = {
  freq: string;
  day?: number | "last";
  hour?: number;
  minute?: number;
  tz?: string;
  weekdays?: number[];
  [key: string]: any;
};

export type Clause = {
  id?: string;
  left: ValueOrRef;
  operator: Operator;
  right: ValueOrRef;
  [key: string]: any;
};
export type ConditionPath = {
  id: string;
  kind: "if" | "else" | string;
  name?: string;
  combinator: "and" | "or";
  clauses: Clause[];
  [key: string]: any;
};
export type LookupMatch = {
  field: string;
  operator: Operator;
  value: ValueOrRef;
  [key: string]: any;
};
export type OperationCard = {
  id: string;
  operation: DataOperation;
  combinator: "and" | "or";
  clauses: Clause[];
  field?: string;
  flatten?: boolean;
  [key: string]: any;
};
export type DataOperation =
  | "filter"
  | "count"
  | "first"
  | "last"
  | "pluck"
  | "join";
export type AvailableVariable = {
  id?: string;
  nodeId: string;
  nodeName: string;
  output: string;
  type: ValueType;
  guaranteed: boolean;
  versionNumber?: number;
  [key: string]: any;
};
export type WorkflowIssue = {
  code: string;
  message: string;
  nodeId?: string;
  field?: string;
  severity?: string;
  [key: string]: any;
};
export type CatalogInput = {
  type: ValueType;
  required?: boolean;
  defaultValue?: any;
  showWhen?: { input: string; equals: any[] };
  dependsOn?: string[];
  options?: { dependsOn?: string[]; [key: string]: any };
  label?: string;
  [key: string]: any;
};
export type BatchPlan = {
  kind: "none" | "each" | "batch" | string;
  [key: string]: any;
};
export type OptionsSource = { dependsOn?: string[]; [key: string]: any };
export type ActionInputLike = CatalogInput;
export type OperationDeclarationLike = CatalogAction;
export const DEFAULT_HANDLE = "out";
export const SUCCESS_HANDLE = "success";
export const FAILURE_HANDLE = "failure";
export const MAX_LIST_ITEMS = 100;
// The matcher test and workflow-matcher rule establish this limit.
export const MAX_CHAIN_DEPTH = 10;

export function getNodeHandles(node: WorkflowNode): string[] {
  if (node.type === "condition") return node.data.paths.map((path) => path.id);
  if (node.type === "action" || node.type === "integration")
    return [SUCCESS_HANDLE, FAILURE_HANDLE];
  return [DEFAULT_HANDLE];
}
export function primitiveValue(of: PrimitiveName, value: any): RuntimeValue {
  return { kind: "primitive", of, value };
}
export function nullValue(): RuntimeValue {
  return primitiveValue("null", null);
}
export function isNull(value: RuntimeValue): boolean {
  return value.kind === "primitive" && value.of === "null";
}
export function entityValue(of: string, id: string, row?: any): RuntimeValue {
  return row === undefined
    ? { kind: "entity", of, id }
    : { kind: "entity", of, id, row };
}
export function pairsValue(
  entries: { name: string; value: RuntimeValue }[]
): RuntimeValue {
  return { kind: "pairs", entries };
}
export function listValue(
  of: ValueType,
  items: RuntimeValue[]
): { value: RuntimeValue; dropped: number } {
  return {
    value: { kind: "list", of, items: items.slice(0, MAX_LIST_ITEMS) },
    dropped: Math.max(0, items.length - MAX_LIST_ITEMS)
  };
}
export function batchPlan(
  _action: any,
  _inputs: any,
  _typeOf: (name: string) => ValueType | undefined
): BatchPlan {
  return { kind: "none" };
}
export const DATA_OPERATIONS: Record<
  DataOperation,
  {
    label: string;
    usesClauses: boolean;
    usesField: boolean;
    [key: string]: any;
  }
> = {
  filter: { label: "Filter", usesClauses: true, usesField: false },
  count: { label: "Count", usesClauses: false, usesField: false },
  first: { label: "First", usesClauses: false, usesField: false },
  last: { label: "Last", usesClauses: false, usesField: false },
  pluck: { label: "Pluck", usesClauses: false, usesField: true },
  join: { label: "Join", usesClauses: false, usesField: true }
};

type NodeBase = {
  id: string;
  name: string;
  position: { x: number; y: number };
  expanded?: boolean;
};

export type WorkflowNode =
  | (NodeBase & {
      type: "trigger";
      data: {
        events: string[];
        origin?: Origin;
        schedule?: Schedule;
        [key: string]: any;
      };
    })
  | (NodeBase & {
      type: "condition";
      data: { paths: ConditionPath[]; [key: string]: any };
    })
  | (NodeBase & {
      type: "compute";
      data: {
        operation: string;
        inputs: Record<string, ValueOrRef>;
        [key: string]: any;
      };
    })
  | (NodeBase & {
      type: "lookup";
      data: {
        entity: string;
        returns: string;
        match: LookupMatch[];
        [key: string]: any;
      };
    })
  | (NodeBase & {
      type: "filter";
      data: {
        combinator?: "and" | "or";
        clauses?: Clause[];
        operation?: string;
        flatten?: boolean;
        field?: string;
        source?: {
          kind: "ref";
          nodeId: string;
          output: string;
          path: string[];
        };
        operations?: OperationCard[];
        [key: string]: any;
      };
    })
  | (NodeBase & {
      type: "action";
      data: {
        action: string;
        inputs: Record<string, ValueOrRef>;
        [key: string]: any;
      };
    })
  | (NodeBase & {
      type: "integration";
      data: {
        piece: string;
        action: string;
        inputs: Record<string, ValueOrRef>;
        connection?: ValueOrRef;
        [key: string]: any;
      };
    });
export type WorkflowNodeType = WorkflowNode["type"];
export type TriggerNode = Extract<WorkflowNode, { type: "trigger" }>;

export type WorkflowEdge = {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  [key: string]: any;
};
export type WorkflowDefinition = {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  [key: string]: any;
};

export type CatalogAction = {
  inputs: Record<string, CatalogInput>;
  outputs: Record<string, ValueType>;
  requireOneOf?: string[][];
  [key: string]: any;
};
export type CatalogEvent = {
  outputs: Record<string, ValueType>;
  match?: any;
  [key: string]: any;
};
export type CatalogEntity = {
  properties: Record<string, ValueType>;
  [key: string]: any;
};
export type WorkflowCatalog = {
  getEvent: (id: string) => CatalogEvent | undefined;
  getAction: (id: string) => CatalogAction | undefined;
  getOperation: (id: string) => CatalogAction | undefined;
  getIntegration: (id: string) => CatalogAction | undefined;
  getEntity: (id: string) => CatalogEntity | undefined;
  [key: string]: any;
};

export type WorkflowServices = {
  runAction: (...args: any[]) => any;
  runIntegration: (...args: any[]) => any;
  runOperation: (...args: any[]) => any;
  search: (...args: any[]) => any;
  [key: string]: any;
};
export type EntityLoader = {
  load: (entity: string, id: string) => Promise<Record<string, unknown> | null>;
  [key: string]: any;
};

const entityType = (of: string): ValueType => ({ kind: "entity", of });
export const WORKFLOW_EVENTS: Record<string, CatalogEvent> = {
  "purchaseOrder.status.changed": {
    outputs: {
      record: entityType("purchaseOrder"),
      before: entityType("purchaseOrder"),
      after: entityType("purchaseOrder")
    },
    permission: { "purchasing.purchaseOrders": "View" }
  },
  "job.status.changed": {
    outputs: {
      record: entityType("job"),
      before: entityType("job"),
      after: entityType("job")
    },
    permission: tableReadGate("job").anyOf
  },
  "job.scrapQuantity.changed": {
    outputs: {
      record: entityType("job"),
      before: entityType("job"),
      after: entityType("job")
    },
    permission: tableReadGate("job").anyOf
  },
  "sales.quoteAccepted": {
    outputs: {
      quote: entityType("quote"),
      salesOrder: entityType("salesOrder")
    },
    permission: tableReadGate("quote").anyOf
  },
  "customer.name.changed": {
    outputs: {
      record: entityType("customer"),
      before: entityType("customer"),
      after: entityType("customer")
    },
    permission: tableReadGate("customer").anyOf
  },
  "production.jobReleased": {
    outputs: { job: entityType("job"), releasedBy: entityType("user") },
    permission: tableReadGate("job").anyOf
  }
};
export const ENTITY_BY_TABLE: Record<string, string> = {};
export const WORKFLOW_ACTION_CATALOG: Record<string, CatalogAction> = {};
export const WORKFLOW_ENTITY_REGISTRY: Record<string, CatalogEntity> = {};
export const WORKFLOW_OPERATION_CATALOG: Record<string, CatalogAction> = {};
export const WORKFLOW_OPERATIONS: Record<string, CatalogAction> =
  Object.fromEntries(
    [
      "purchaseOrder.total",
      "purchaseOrder.lineCount",
      "salesOrder.total",
      "salesOrder.lineCount",
      "quote.total",
      "receipt.lineCount",
      "shipment.lineCount",
      "job.totalScrapQuantity",
      "job.scrapPercentage",
      "job.operationCount",
      "job.openOperationCount",
      "job.earliestOperationStart",
      "job.latestOperationEnd",
      "nonConformance.openTaskCount",
      "item.quantityOnHand"
    ].map((id) => [id, { entity: id.split(".")[0], inputs: {}, outputs: {} }])
  );
export const INTEGRATION_CONNECTION_INPUT = "connectionId";
export function integrationStepId(piece: string, action: string): string {
  return `integration.${piece}.${action}`;
}
export function operatorsForType(type: ValueType): Operator[] {
  if (type.kind === "primitive" && (type.of === "number" || type.of === "date"))
    return ["eq", "neq", "gt", "lt"];
  if (type.kind === "primitive" && type.of === "string")
    return ["eq", "neq", "contains", "startsWith", "endsWith"];
  return ["eq", "neq"];
}
export const WORKFLOW_INTEGRATION_CATALOG: Record<string, any> = {
  // piece as the jobs catalog declares it (integrations/catalog.ts); label from PIECE_ALLOWLIST.
  "integration.google-calendar.google_calendar_get_events": {
    piece: {
      name: "google-calendar",
      action: "google_calendar_get_events",
      label: "Google Calendar"
    },
    inputs: {},
    outputs: {
      items: {
        kind: "list",
        of: {
          kind: "record",
          fields: {
            summary: { kind: "primitive", of: "string" },
            id: { kind: "primitive", of: "string" },
            htmlLink: { kind: "primitive", of: "string" },
            startDateTime: { kind: "primitive", of: "date" },
            organizerEmail: { kind: "primitive", of: "string" }
          }
        }
      }
    }
  }
};

export const REGISTRY_ENTRIES: Record<
  string,
  { table: string; [key: string]: any }
> = {
  purchaseOrder: { table: "purchaseOrder" },
  supplier: { table: "supplier" },
  job: { table: "job" },
  customer: { table: "customer" },
  user: { table: "user" },
  salesOrder: { table: "salesOrder" },
  quote: { table: "quote" },
  item: { table: "item" },
  receipt: { table: "receipt" },
  shipment: { table: "shipment" },
  nonConformance: { table: "nonConformance" }
};
export const WORKFLOW_ENTITIES: Record<string, Record<string, ValueType>> = {
  salesOrder: {
    id: { kind: "primitive", of: "string" },
    salesOrderId: { kind: "primitive", of: "string" }
  },
  job: { jobId: { kind: "primitive", of: "string" } },
  customer: { name: { kind: "primitive", of: "string" } },
  user: {
    id: { kind: "primitive", of: "string" },
    email: { kind: "primitive", of: "string" },
    fullName: { kind: "primitive", of: "string" },
    createdAt: { kind: "primitive", of: "date" }
  },
  supplier: { id: { kind: "primitive", of: "string" } },
  purchaseOrder: {
    purchaseOrderId: { kind: "primitive", of: "string" },
    orderDate: { kind: "primitive", of: "date" },
    id: { kind: "primitive", of: "string" },
    supplierReference: { kind: "primitive", of: "string" },
    supplierId: { kind: "entity", of: "supplier" },
    exchangeRate: { kind: "primitive", of: "number" }
  }
};
const jobUpdate: CatalogAction = {
  inputs: {
    job: { type: { kind: "entity", of: "job" } },
    dueDate: { type: { kind: "primitive", of: "date" } },
    assignee: { type: { kind: "entity", of: "user" } },
    deadlineType: {
      type: { kind: "primitive", of: "string" },
      notNull: true,
      choices: Constants.public.Enums.deadlineType
    }
  },
  outputs: {}
};
const customerUpdate: CatalogAction = {
  inputs: {
    customer: { type: { kind: "entity", of: "customer" } },
    customerTypeId: {
      type: { kind: "primitive", of: "string" },
      scopeTable: "customerType"
    }
  },
  outputs: {}
};
jobUpdate.permission = ownersOf("job").map((page) => ({ [page]: "Edit" }));
jobUpdate.outputs = { record: entityType("job") };
WORKFLOW_ACTION_CATALOG["purchaseOrder.update"] = {
  inputs: { purchaseOrder: { type: entityType("purchaseOrder") } },
  outputs: { record: entityType("purchaseOrder") },
  permission: { "purchasing.purchaseOrders": "Edit" }
};
WORKFLOW_ACTION_CATALOG["notify"] = {
  inputs: {
    user: { type: entityType("user") },
    role: { type: entityType("group") },
    subject: { type: { kind: "primitive", of: "string" } },
    message: { type: { kind: "primitive", of: "string" } }
  },
  requireOneOf: [["user", "role"]],
  outputs: {}
};
WORKFLOW_ACTION_CATALOG["salesOrder.create"] = {
  inputs: { customerId: { type: entityType("customer") } },
  outputs: { record: entityType("salesOrder") },
  permission: ownersOf("salesOrder").map((page) => ({ [page]: "Edit" }))
};
WORKFLOW_ACTION_CATALOG["nonConformance.create"] = {
  inputs: {},
  outputs: { record: entityType("nonConformance") },
  permission: ownersOf("nonConformance").map((page) => ({ [page]: "Edit" }))
};
WORKFLOW_ACTION_CATALOG["job.update"] = jobUpdate;
WORKFLOW_ACTION_CATALOG["customer.update"] = customerUpdate;
WORKFLOW_ACTION_CATALOG["job.create"] = {
  inputs: {},
  outputs: { record: { kind: "entity", of: "job" } }
};
export function createWorkflowCatalog(..._args: any[]): WorkflowCatalog {
  return {
    getPropertyLabel: () => undefined,
    getAction: (id) => WORKFLOW_ACTION_CATALOG[id],
    getEvent: (id) => WORKFLOW_EVENTS[id],
    getOperation: (id) => WORKFLOW_OPERATIONS[id],
    getIntegration: (id) => WORKFLOW_INTEGRATION_CATALOG[id],
    getEntity: (id) =>
      WORKFLOW_ENTITY_REGISTRY[id] ??
      (WORKFLOW_ENTITIES[id]
        ? { properties: WORKFLOW_ENTITIES[id] }
        : undefined)
  };
}
export function getActionRoute(id: string): any {
  if (id === "salesOrder.create") return { call: "sales_insertSalesOrder" };
  if (id === "nonConformance.create") return { call: "quality_insertIssue" };
  if (id === "purchaseOrder.update")
    return { update: { entity: "purchaseOrder" } };
  if (id === "job.update") return { update: { entity: "job" } };
  if (id === "customer.update") return { update: { entity: "customer" } };
  if (id === "job.create") return { call: "production_insertJob" };
  return undefined;
}
export function fromColumn(type: ValueType, value: any): RuntimeValue {
  if (value == null) return nullValue();
  if (type.kind === "entity" && typeof value === "string")
    return entityValue(type.of, value);
  if (type.kind === "primitive") {
    if (
      type.of === "date" &&
      typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(value)
    )
      value += "T00:00:00.000Z";
    return primitiveValue(type.of, value);
  }
  return nullValue();
}

export function fromJson(type: ValueType, value: unknown): RuntimeValue {
  if (type.kind === "list")
    return {
      kind: "list",
      of: type.of,
      items: (Array.isArray(value) ? value : [])
        .slice(0, MAX_LIST_ITEMS)
        .map((item) => fromJson(type.of, item))
    };
  if (type.kind === "record") {
    const source =
      value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    return {
      kind: "record",
      fields: Object.fromEntries(
        Object.entries(type.fields).map(([key, field]) => [
          key,
          fromJson(field, source[key])
        ])
      )
    };
  }
  if (type.kind !== "primitive" || value == null) return nullValue();
  if (type.of === "json") return primitiveValue("json", value);
  if (
    type.of === "string" &&
    (typeof value === "string" || typeof value === "number")
  )
    return primitiveValue("string", String(value));
  if (
    type.of === "number" &&
    typeof value === "number" &&
    Number.isFinite(value)
  )
    return primitiveValue("number", value);
  if (type.of === "boolean" && typeof value === "boolean")
    return primitiveValue("boolean", value);
  if (type.of === "date" && typeof value === "string") {
    const normalized = normalizeInstant(value);
    return normalized === null
      ? nullValue()
      : primitiveValue("date", normalized);
  }
  return nullValue();
}
function normalizeInstant(value: string): string | null {
  const m =
    /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:\d{2})?)?$/.exec(
      value
    );
  if (!m) return null;
  let year = Number(m[1]),
    month = Number(m[2]),
    day = Number(m[3]);
  const leap = (y: number) => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const days = (y: number, n: number) =>
    [31, leap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][n - 1] ?? 0;
  const hour = Number(m[4] ?? 0),
    minute = Number(m[5] ?? 0),
    second = Number(m[6] ?? 0),
    zone = m[8] ?? "Z";
  const zh = zone === "Z" ? 0 : Number(zone.slice(1, 3)),
    zm = zone === "Z" ? 0 : Number(zone.slice(4, 6));
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > days(year, month) ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    zh > 23 ||
    zm > 59
  )
    return null;
  let minutes =
    hour * 60 + minute - (zone[0] === "-" ? -1 : 1) * (zh * 60 + zm);
  while (minutes < 0) {
    minutes += 1440;
    if (--day === 0) {
      if (--month === 0) {
        month = 12;
        year--;
      }
      day = days(year, month);
    }
  }
  while (minutes >= 1440) {
    minutes -= 1440;
    if (++day > days(year, month)) {
      day = 1;
      if (++month === 13) {
        month = 1;
        year++;
      }
    }
  }
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}T${pad((minutes - (minutes % 60)) / 60)}:${pad(minutes % 60)}:${pad(second)}.${(m[7] ?? "").slice(0, 3).padEnd(3, "0")}Z`;
}

export type SearchCriterion = {
  field: string;
  operator: Operator;
  value: RuntimeValue;
};
export type SearchOutcome =
  | { ok: true; value: RuntimeValue; matched: number; dropped: number }
  | { ok: false; error: string };

export type CompanyLock = (trx: any, companyId: string) => Promise<unknown>;
export type ConditionNode = Extract<WorkflowNode, { type: "condition" }>;
export type NodeDetail =
  | {
      kind: "condition";
      paths: {
        pathId: string;
        name?: string;
        evaluations: ClauseEvaluation[];
        [key: string]: any;
      }[];
      [key: string]: any;
    }
  | {
      kind: "data";
      cards: {
        id?: string;
        operation: DataOperation;
        status: string;
        refusal?: CardRefusal;
        counts?: { [key: string]: number };
        summary?: string;
        [key: string]: any;
      }[];
      [key: string]: any;
    }
  | {
      kind:
        | "action"
        | "compute"
        | "lookup"
        | "filter"
        | "integration"
        | "trigger";
      [key: string]: any;
    };
export type CardRefusal =
  | "not-a-list"
  | "no-fields"
  | "no-field-chosen"
  | "unknown-field"
  | "nested-list"
  | "not-text";
export type ClauseEvaluation = {
  left: RuntimeValue;
  operator: Operator;
  right?: RuntimeValue;
  result?: boolean;
  [key: string]: any;
};
export function topologicalNodeOrder(
  _definition: WorkflowDefinition
): string[] {
  return [];
}
export function operationsFor(..._args: any[]): DataOperation[] {
  return [];
}

export const workflowDefinitionSchema = z.custom<WorkflowDefinition>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as { nodes?: unknown }).nodes) &&
    Array.isArray((value as { edges?: unknown }).edges)
);

export type WorkflowVersionRead =
  | { ok: true; definition: WorkflowDefinition }
  | { ok: false; failure: string; message: string };

export function readWorkflowVersion(version: any): WorkflowVersionRead {
  const validNode = (node: any) => {
    if (
      !node ||
      typeof node.id !== "string" ||
      !node.data ||
      typeof node.data !== "object" ||
      Array.isArray(node.data)
    )
      return false;
    const d = node.data;
    switch (node.type) {
      case "trigger":
        return (
          Array.isArray(d.events) &&
          d.events.every((e: unknown) => typeof e === "string")
        );
      case "condition":
        return (
          Array.isArray(d.paths) &&
          d.paths.every(
            (p: any) =>
              p &&
              typeof p.id === "string" &&
              (p.kind === "if" || p.kind === "else") &&
              (p.combinator === "and" || p.combinator === "or") &&
              Array.isArray(p.clauses) &&
              p.clauses.every(
                (c: any) =>
                  c && c.left && c.right && typeof c.operator === "string"
              )
          )
        );
      case "compute":
      case "action":
        return (
          typeof (d.operation ?? d.action) === "string" &&
          !!d.inputs &&
          typeof d.inputs === "object" &&
          !Array.isArray(d.inputs)
        );
      case "lookup":
        return (
          typeof d.entity === "string" &&
          typeof d.returns === "string" &&
          Array.isArray(d.match) &&
          d.match.every(
            (m: any) =>
              m &&
              typeof m.field === "string" &&
              typeof m.operator === "string" &&
              m.value
          )
        );
      case "filter":
        return (
          (d.operations === undefined || Array.isArray(d.operations)) &&
          (d.clauses === undefined || Array.isArray(d.clauses))
        );
      case "integration":
        return (
          typeof d.piece === "string" &&
          typeof d.action === "string" &&
          !!d.inputs &&
          typeof d.inputs === "object" &&
          !Array.isArray(d.inputs)
        );
      default:
        return false;
    }
  };
  const validEdge = (edge: any) =>
    edge &&
    typeof edge.id === "string" &&
    typeof edge.source === "string" &&
    typeof edge.target === "string";
  const format = version?.formatVersion;
  const readable =
    Number.isInteger(format) &&
    format >= 2 &&
    format <= CURRENT_DEFINITION_FORMAT_VERSION;
  // v3 -> v4 renamed the "entity" node to "compute" (.ai/plans/2026-08-17-workflows-compute-node-rename.md:51-55); only the type changes.
  const nodes =
    readable && format < 4 && Array.isArray(version.nodes)
      ? version.nodes.map((node: any) =>
          node?.type === "entity" ? { ...node, type: "compute" } : node
        )
      : version?.nodes;
  if (
    readable &&
    Array.isArray(nodes) &&
    nodes.every(validNode) &&
    Array.isArray(version.edges) &&
    version.edges.every(validEdge)
  ) {
    version = { ...version, nodes };
    const normalize = (value: any): any => {
      if (Array.isArray(value)) return value.map(normalize);
      if (!value || typeof value !== "object") return value;
      const result = Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, normalize(item)])
      );
      if (result.kind === "ref" && result.path === undefined) result.path = [];
      return result;
    };
    const definition: WorkflowDefinition = normalize(version);
    const lookupIds = new Set(
      definition.nodes
        .filter((node) => node.type === "lookup")
        .map((node) => node.id)
    );
    definition.edges = definition.edges.map((edge) =>
      lookupIds.has(edge.source) && edge.sourceHandle === SUCCESS_HANDLE
        ? { ...edge, sourceHandle: DEFAULT_HANDLE }
        : edge
    );
    return { ok: true, definition };
  }
  return {
    ok: false,
    failure: "invalid",
    message: "This workflow version cannot be read."
  };
}
export async function resolveValue(value: ValueOrRef, ctx: any): Promise<any> {
  if (value.kind === "ref") return resolveRef(value, ctx);
  if (value.kind === "item")
    return ctx.item
      ? resolvePath(ctx.item, value.path ?? [], ctx)
      : { ok: false, reason: "The item is unavailable." };
  if (value.kind === "literal") {
    if (value.type.kind === "entity")
      return { ok: true, value: entityValue(value.type.of, value.value) };
    return { ok: true, value: fromColumn(value.type, value.value) };
  }
  if (value.kind === "template") {
    const parts: string[] = [];
    for (const part of value.parts) {
      if (part.kind === "text") {
        parts.push(part.text);
        continue;
      }
      const result = await resolveValue(part, ctx);
      if (!result.ok) return result;
      if (result.value.kind !== "primitive")
        return { ok: false, reason: "This value cannot be rendered as text." };
      parts.push(String(result.value.value ?? ""));
    }
    return { ok: true, value: primitiveValue("string", parts.join("")) };
  }
  return { ok: false, reason: "This value is unavailable." };
}
export function batchCandidates(
  action: CatalogAction,
  inputs: Record<string, ValueOrRef>
): string[] {
  return Object.keys(action.inputs).filter(
    (key) =>
      inputs[key] &&
      inputs[key].kind !== "item" &&
      action.inputs[key]?.type.kind !== "list"
  );
}
export function planBatch(value: Extract<RuntimeValue, { kind: "list" }>): any {
  return {
    items: value.items.slice(0, MAX_LIST_ITEMS),
    dropped: Math.max(0, value.items.length - MAX_LIST_ITEMS)
  };
}
export function itemKeyFor(value: RuntimeValue): string {
  return value.kind === "entity" ? value.id : fnv1a64(JSON.stringify(value));
}
function compareValues(
  left: RuntimeValue,
  operator: Operator,
  right: RuntimeValue
): boolean | undefined {
  const a =
    left.kind === "primitive"
      ? left.value
      : left.kind === "entity"
        ? left.id
        : undefined;
  const b =
    right.kind === "primitive"
      ? right.value
      : right.kind === "entity"
        ? right.id
        : undefined;
  if (a === undefined || b === undefined) return undefined;
  switch (operator) {
    case "eq":
      return a === b;
    case "neq":
      return a !== b;
    case "gt":
      return a != null && b != null && a > b;
    case "gte":
      return a != null && b != null && a >= b;
    case "lt":
      return a != null && b != null && a < b;
    case "lte":
      return a != null && b != null && a <= b;
    case "contains":
      return (
        typeof a === "string" &&
        typeof b === "string" &&
        a.toLowerCase().includes(b.toLowerCase())
      );
    case "startsWith":
      return (
        typeof a === "string" &&
        typeof b === "string" &&
        a.toLowerCase().startsWith(b.toLowerCase())
      );
    case "endsWith":
      return (
        typeof a === "string" &&
        typeof b === "string" &&
        a.toLowerCase().endsWith(b.toLowerCase())
      );
    default:
      return undefined;
  }
}
export function executorFor(node: WorkflowNode): any {
  if (node.type === "condition")
    return {
      permission: () => undefined,
      execute: async (_node: WorkflowNode, ctx: any) => {
        for (const path of node.data.paths) {
          if (path.kind === "else")
            return {
              status: "Succeeded",
              outputs: {},
              handle: path.id,
              branchTaken: path.id
            };
          const results: boolean[] = [];
          for (const clause of path.clauses) {
            const left = await resolveValue(clause.left, ctx),
              right = await resolveValue(clause.right, ctx);
            if (!left.ok || !right.ok)
              return { status: "Skipped", reason: left.reason ?? right.reason };
            const comparison = compareValues(
              left.value,
              clause.operator,
              right.value
            );
            if (comparison === undefined)
              return {
                status: "Skipped",
                reason: "This comparison is unavailable."
              };
            results.push(comparison);
          }
          if (
            path.combinator === "and"
              ? results.every(Boolean)
              : results.some(Boolean)
          )
            return {
              status: "Succeeded",
              outputs: {},
              handle: path.id,
              branchTaken: path.id
            };
        }
        return { status: "Succeeded", outputs: {}, handle: null };
      }
    };
  if (node.type === "filter")
    return {
      permission: () => undefined,
      execute: async (_node: WorkflowNode, ctx: any) => {
        if (!node.data.source)
          return { status: "Skipped", reason: "The source is unavailable." };
        const source = await resolveValue(node.data.source, ctx);
        if (!source.ok) return { status: "Skipped", reason: source.reason };
        let value: RuntimeValue = source.value;
        const cards = node.data.operations ?? [
          {
            operation: node.data.operation ?? "filter",
            combinator: node.data.combinator ?? "and",
            clauses: node.data.clauses ?? [],
            field: node.data.field,
            flatten: node.data.flatten
          }
        ];
        for (const card of cards) {
          if (value.kind !== "list")
            return { status: "Failed", error: "The source is not a list." };
          const items: RuntimeValue[] = value.items;
          if (card.operation === "filter") {
            const kept: RuntimeValue[] = [];
            for (const item of items) {
              const results: boolean[] = [];
              for (const clause of card.clauses) {
                const left = await resolveValue(clause.left, { ...ctx, item });
                const right = await resolveValue(clause.right, {
                  ...ctx,
                  item
                });
                if (!left.ok || !right.ok)
                  return {
                    status: "Skipped",
                    reason: left.reason ?? right.reason
                  };
                const result = compareValues(
                  left.value,
                  clause.operator,
                  right.value
                );
                if (result === undefined)
                  return {
                    status: "Skipped",
                    reason: "This comparison is unavailable."
                  };
                results.push(result);
              }
              if (
                card.combinator === "and"
                  ? results.every(Boolean)
                  : results.some(Boolean)
              )
                kept.push(item);
            }
            value = { ...value, items: kept };
          } else if (card.operation === "count")
            value = primitiveValue("number", items.length);
          else if (card.operation === "first" || card.operation === "last")
            value =
              (card.operation === "first"
                ? items[0]
                : items[items.length - 1]) ?? nullValue();
          else if (card.operation === "pluck" && card.field) {
            const selected: RuntimeValue[] = [];
            for (const item of items) {
              // The builder joins a nested field path with "." (OperationCardEditor.tsx).
              const result = await resolvePath(
                item,
                card.field.split("."),
                ctx
              );
              if (!result.ok)
                return { status: "Skipped", reason: result.reason };
              if (result.value.kind === "list" && card.flatten)
                selected.push(...result.value.items);
              else selected.push(result.value);
            }
            value = { kind: "list", items: selected };
          } else if (card.operation === "join") {
            if (
              items.some(
                (item) =>
                  item.kind !== "primitive" || typeof item.value !== "string"
              )
            )
              return { status: "Failed", error: "The source is not text." };
            value = primitiveValue(
              "string",
              items.map((item: any) => item.value).join(card.field ?? "")
            );
          } else
            return {
              status: "Failed",
              error: "This operation is unavailable."
            };
        }
        return {
          status: "Succeeded",
          outputs: { result: value },
          handle: DEFAULT_HANDLE
        };
      }
    };
  if (node.type === "compute")
    return {
      permission: () =>
        tableReadGate(
          REGISTRY_ENTRIES[WORKFLOW_OPERATIONS[node.data.operation]?.entity]
            ?.table ?? ""
        ).anyOf,
      execute: async (_node: WorkflowNode, ctx: any) => {
        const inputs: Record<string, RuntimeValue> = {};
        for (const [key, ref] of Object.entries(node.data.inputs)) {
          const result = await resolveValue(ref, ctx);
          if (!result.ok) return { status: "Skipped", reason: result.reason };
          inputs[key] = result.value;
          ctx.record?.(key, result.value);
        }
        const result = await ctx.services.runOperation(
          node.data.operation,
          inputs
        );
        return result.ok
          ? {
              status: "Succeeded",
              outputs: { result: result.value },
              handle: DEFAULT_HANDLE
            }
          : { status: "Failed", error: result.error };
      }
    };
  if (node.type === "lookup")
    return {
      permission: () =>
        tableReadGate(REGISTRY_ENTRIES[node.data.entity]?.table ?? "").anyOf,
      execute: async (_node: WorkflowNode, ctx: any) => {
        const criteria = [];
        for (const match of node.data.match) {
          const result = await resolveValue(match.value, ctx);
          if (!result.ok) return { status: "Skipped", reason: result.reason };
          criteria.push({
            field: match.field,
            operator: match.operator,
            value: result.value
          });
        }
        const result = await ctx.services.search({
          entity: node.data.entity,
          returns: node.data.returns,
          criteria
        });
        return result.ok
          ? {
              status: "Succeeded",
              outputs: { result: result.value },
              handle: DEFAULT_HANDLE
            }
          : { status: "Failed", error: result.error };
      }
    };
  if (node.type !== "action") return undefined;
  const action = WORKFLOW_ACTION_CATALOG[node.data.action];
  if (!action || (node.data.action !== "notify" && !action.permission))
    return undefined;
  return {
    permission: () => action.permission,
    execute: async (_node: WorkflowNode, ctx: any) => {
      const inputs: Record<string, RuntimeValue> = {};
      for (const [key, ref] of Object.entries(node.data.inputs)) {
        const resolved = await resolveValue(ref, ctx);
        if (!resolved.ok) return { status: "Skipped", reason: resolved.reason };
        const value =
          ctx.item && resolved.value.kind === "list"
            ? ctx.item
            : resolved.value;
        inputs[key] = value;
        ctx.record?.(key, value);
      }
      const result = await ctx.services.runAction(node.data.action, inputs);
      return result.ok
        ? {
            status: "Succeeded",
            outputs: result.outputs ?? {},
            handle: result.handle ?? SUCCESS_HANDLE
          }
        : { status: "Failed", error: result.error, handle: FAILURE_HANDLE };
    }
  };
}

export function eventGate(pages: any): any {
  return pages;
}
export function gatePages(gate: any): string[] {
  return [
    ...new Set<string>(
      (Array.isArray(gate) ? gate : [gate]).flatMap((part: any) =>
        Object.keys(part)
      )
    )
  ];
}
export async function resolveRef(ref: any, ctx: any): Promise<any> {
  let value: RuntimeValue | undefined = ctx.outputs[ref.nodeId]?.[ref.output];
  if (!value)
    return { ok: false, reason: "The referenced value is unavailable." };
  return resolvePath(value, ref.path ?? [], ctx);
}
async function resolvePath(
  initial: RuntimeValue,
  path: string[],
  ctx: any
): Promise<any> {
  let value: RuntimeValue = initial;
  for (const segment of path) {
    if (value.kind === "entity") {
      const type = ctx.catalog.getEntity(value.of)?.properties[segment];
      if (!type)
        return { ok: false, reason: "The referenced property is unavailable." };
      const row = value.row ?? (await ctx.loader.load(value.of, value.id));
      if (!row)
        return { ok: false, reason: "The referenced record is unavailable." };
      value = fromColumn(type, row[segment]);
    } else if (value.kind === "record") {
      const field = value.fields[segment];
      if (!field)
        return { ok: false, reason: "The referenced property is unavailable." };
      value = field;
    } else
      return { ok: false, reason: "The referenced property is unavailable." };
  }
  return { ok: true, value };
}

export function rendersAsText(type: ValueType): boolean {
  return type.kind === "primitive" || type.kind === "entity";
}
export function canAssign(
  source: ValueType,
  target: ValueType,
  options?: { batching?: boolean }
): boolean {
  if (options?.batching && source.kind === "list" && target.kind !== "list")
    return canAssign(source.of, target);
  if (source.kind !== target.kind) return false;
  if (source.kind === "primitive" && target.kind === "primitive")
    return source.of === target.of;
  if (source.kind === "entity" && target.kind === "entity")
    return source.of === target.of;
  if (source.kind === "list" && target.kind === "list")
    return canAssign(source.of, target.of);
  return false;
}

// packages/database/src/datasets/tiers/workflow-definitions.ts:28: seed workflows use the current format.
export const CURRENT_DEFINITION_FORMAT_VERSION = 4;
