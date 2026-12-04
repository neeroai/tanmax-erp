// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import {
  readEmptyList,
  readNull,
  returnEmptyArray,
  returnNull,
  writeUnavailable
} from "./_inert";

export function runIndirectRatePeriod(
  ..._args: any[]
): Promise<{ data: { id: string; [key: string]: any }[] | null; error: any }> {
  return Promise.resolve({
    data: null,
    error: { message: "No disponible en Tanmax v1" }
  });
}
export const updateBurdenSettings = writeUnavailable;
export const deleteIndirectPool = writeUnavailable;
export function deleteIndirectPoolAccount(
  ..._args: any[]
): Promise<{ data: null; error: any; [key: string]: any }> {
  return Promise.resolve({
    data: null as any,
    error: { message: "No disponible en Tanmax v1" }
  });
}
export const getIndirectPool = readNull;
export const getIndirectPools = readEmptyList;
export const getIndirectRateRuns = readEmptyList;
export const getIndirectRates = readEmptyList;
export const runFinalTrueUp = writeUnavailable;
export function setIndirectRate(..._args: any[]): Promise<{
  data: { id: string; [key: string]: any }[] | null;
  error: { message: string; code?: string } | null;
}> {
  return Promise.resolve({
    data: null,
    error: { message: "No disponible en Tanmax v1" }
  });
}
export function upsertIndirectPool(..._args: any[]): Promise<{
  data: { id: string; [key: string]: any };
  error: any;
  [key: string]: any;
}> {
  return Promise.resolve({
    data: null as any,
    error: { message: "No disponible en Tanmax v1" }
  });
}
export function upsertIndirectPoolAccount(..._args: any[]): Promise<{
  data: { id: string; [key: string]: any };
  error: any;
  [key: string]: any;
}> {
  return Promise.resolve({
    data: null as any,
    error: { message: "No disponible en Tanmax v1" }
  });
}
export const buildIceSchedule = readNull;
export const INDIRECT_POOL_BASE_PROJECT_ACCOUNT: string =
  "indirect-pool-base-project-account";
export const getIndirectExpenseStatement = readNull;
export const getContractRateCeilings = returnEmptyArray;
export const deleteContractRateCeiling = writeUnavailable;
export const upsertContractRateCeiling = writeUnavailable;
export const getBurdenSettings = returnNull;
