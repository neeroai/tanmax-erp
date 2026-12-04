// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import {
  inertValue,
  looseValidator,
  readLoose,
  returnNull,
  writeUnavailable
} from "./_inert";

export const getCarbonOrderStatus = returnNull;
export const getCustomerIdAndContactId = returnNull;
export const getCustomerLocationIds = readLoose;
export const getEmployeeAndSalesPersonId = returnNull;
export const getOrderLocationId = returnNull;
export function getPaperlessParts(..._args: any[]): any {
  return inertValue();
}
export const insertOrderLines = writeUnavailable;
export const insertQuoteLines = writeUnavailable;
export const OrderSchema: any = looseValidator();
export type OrderSchema = any;
