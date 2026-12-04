// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.
import type { OnshapeBomNode, ReleasePlanItem } from "./index";
export type OnshapeElement = { id: string; name?: string; elementType?: string; [key: string]: any };
export type OnshapePart = {
  partId: string;
  partNumber?: string | null;
  isHidden?: boolean;
  [key: string]: any;
};
export type OnshapePage = { items?: any[]; next?: string | null; [key: string]: any };
export type OnshapeClient = {
  apiOrigin: string;
  getElementsIn: (...args: any[]) => Promise<OnshapeElement[]>;
  getPartsInElement: (...args: any[]) => Promise<OnshapePart[]>;
  getBillOfMaterialsIn: (...args: any[]) => Promise<any>;
  getElementMetadata: (...args: any[]) => Promise<any>;
  getCompanyRevisions: (...args: any[]) => Promise<OnshapePage>;
  getCompanyRevisionsPage: (...args: any[]) => Promise<OnshapePage>;
  getRevisions: (...args: any[]) => Promise<OnshapePage>;
  getWorkspaceSourceStates: (...args: any[]) => Promise<any>;
  [key: string]: any;
};
export type OnshapeTranslation = { [key: string]: any };
export function getOnshapeClient(..._args: any[]): Promise<{ client: OnshapeClient; [key: string]: any }> {
  return Promise.reject(new Error("No disponible en Tanmax v1"));
}
export function readDocumentDrawings(
  ..._args: any[]
): Promise<{ drawings: any[]; assemblyElementIds: string[]; [key: string]: any }> {
  return Promise.resolve({ drawings: [], assemblyElementIds: [] });
}
export function tieDrawings(..._args: any[]): {
  ties: { drawing: any; targetIds: string[]; [key: string]: any }[];
  skipped: any[];
  [key: string]: any;
} {
  return { ties: [], skipped: [] };
}
export type PlanWrite = { partNumber: string; source?: any; [key: string]: any };
export type PlanMethod = { parentPartNumber: string; writes: PlanWrite[]; [key: string]: any };
export type PlanLine = OnshapeBomNode;
export type PlanItem = ReleasePlanItem & { action: string; proposed?: any; itemId: string | null };
export type StoredReleasePlan = { items: PlanItem[]; children: PlanItem[]; methods: PlanMethod[]; bomLinesByElementId: Record<string, PlanLine[] | null>; makeDefault?: any; [key: string]: any };
export type StoredAssemblyPlan = { documentId: string; wv: "v" | "w"; wvId: string; elementId: string; root: any; items: PlanItem[]; methods: PlanMethod[]; nodes: any[]; configuration?: any; options?: any; [key: string]: any };
export type AnyStoredPlan = { documentId: string; wv: "v" | "w"; wvId: string; elementId: string; configuration?: any; options?: any; root: any; rows: any[]; items: PlanItem[]; methods: PlanMethod[]; nodes: any[]; children?: PlanItem[]; bomLinesByElementId?: Record<string, PlanLine[] | null>; [key: string]: any };
export function takePanelPlan(..._args: any[]): Promise<{ plan: AnyStoredPlan; [key: string]: any } | null> {
  return Promise.resolve(null);
}
export function peekPanelPlan(..._args: any[]): Promise<{ plan: AnyStoredPlan; [key: string]: any } | null> {
  return Promise.resolve(null);
}
export function readAssemblyDrawings(
  ..._args: any[]
): Promise<{ tied: any[]; warnings: string[]; [key: string]: any }> {
  return Promise.resolve({ tied: [], warnings: [] });
}

export function chunkFilterValues<T>(values: T[]): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < values.length; i += 100) batches.push(values.slice(i, i + 100));
  return batches;
}

/**
 * Run one `.in()` read per batch of 100 ids and merge the rows. `orderBy`
 * re-sorts the merged rows by those keys, since each batch is ordered on its own.
 */
export async function selectInBatches(
  ids: any[],
  run: (batch: any[]) => any,
  options: { orderBy?: string | string[] } = {}
): Promise<{ data: any[]; error: { message: string; [key: string]: any } | null }> {
  const data: any[] = [];
  for (const batch of chunkFilterValues(ids)) {
    const result = await run(batch);
    if (result.error) return { data: [], error: result.error };
    data.push(...(result.data ?? []));
  }
  const keys = options.orderBy === undefined ? [] : [options.orderBy].flat();
  if (keys.length > 0) {
    data.sort((a, b) => {
      for (const key of keys) {
        const left = a?.[key];
        const right = b?.[key];
        if (left === right) continue;
        if (left === null || left === undefined) return 1;
        if (right === null || right === undefined) return -1;
        return left < right ? -1 : 1;
      }
      return 0;
    });
  }
  return { data, error: null };
}

export const ONSHAPE_V2_INTEGRATION_ID = "onshape-v2";
