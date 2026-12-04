// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { readNull, returnNull, writeUnavailable } from "./_inert";

export const linkFinancingPayment = writeUnavailable;
export const markFinancingRequestsPaid = writeUnavailable;
export function getFinancingRequest(..._args: any[]): Promise<{
  events: { eventCode: string; [key: string]: any }[];
  [key: string]: any;
}> {
  return Promise.reject(new Error("No disponible en Tanmax v1"));
}
export const approveFinancingRequest = writeUnavailable;
export const financingRefusal = returnNull;
export const overrideRequestLine = writeUnavailable;
export const submitFinancingRequest = writeUnavailable;
export const withdrawFinancingRequest = writeUnavailable;
export const addFinancingRate = writeUnavailable;
export const completePbpEvent = writeUnavailable;
export const createFinancingRequest = writeUnavailable;
export const getContractFinancing = returnNull;
export const upsertContractFinancing = writeUnavailable;
export const upsertPbpEvent = writeUnavailable;
export const getExpectedLiquidation = readNull;
