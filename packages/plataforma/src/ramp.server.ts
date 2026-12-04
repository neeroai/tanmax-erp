// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import {
  inertValue,
  looseValidator,
  readNull,
  returnEmptyArray,
  returnFalse,
  returnNull,
  writeUnavailable
} from "./_inert";

export const patchRampSettings = writeUnavailable;
export const buildRampClient = returnNull;
export const exchangeRampOAuthCode = writeUnavailable;
export const isRampSeatConflict = returnFalse;
export const patchRampOAuthCredentials = writeUnavailable;
export const resolveConnectedProviderName = returnNull;
export const completeWebhookVerification = writeUnavailable;
export const getRampIntegration = readNull;
export const RampWebhookEventSchema: any = looseValidator();
export type RampWebhookEventSchema = any;
export const confirmSyncs = writeUnavailable;
export type RampBill = any;
export function codeSelections(..._args: any[]): any {
  return { accountId: null, costCenterId: null, projectId: null };
}
export const resolveRampSupplier = readNull;
export type RampTransaction = any;
export const normalizeRampTransactionAmount = returnNull;
export type RampCashback = any;
export type RampTransfer = any;
export const resolveMerchantSupplier = readNull;
export const scaleLinesToTotal = returnEmptyArray;
export type RampIntegrationMetadata = any;
export const isRampInboundFamilyEnabled = returnFalse;
export type RampInboundFamily = any;
export type RampReimbursement = any;
export const patchRampCursor = writeUnavailable;
export type RampRepayment = any;
export const scaleRepaymentLines = returnEmptyArray;
export const buildRampIdempotencyKey = returnNull;
export function parseVerifiedRampMinorAmount(..._args: any[]): any {
  return { ok: false, error: "No disponible en Tanmax v1" };
}
export const rampMinorAmountToMajor = returnNull;
export function validateRampCurrencyDecimals(..._args: any[]): any {
  return { ok: false, error: "No disponible en Tanmax v1" };
}
export function validateRampExchangeRate(..._args: any[]): any {
  return { ok: false, error: "No disponible en Tanmax v1" };
}
export const pushChartOfAccounts = writeUnavailable;
export const pushCostCenters = writeUnavailable;
export const pushProjects = writeUnavailable;
export const RampProvider: any = inertValue();
export type RampProvider = any;

import { createHmac, timingSafeEqual } from "node:crypto";
export type RampBillPayment = {
  details?: { transaction_ids?: string[] | null; [key: string]: any };
  [key: string]: any;
};
export type RampClient = {
  request<T = any>(...args: any[]): Promise<T>;
  listBills: (...args: any[]) => AsyncGenerator<any[], void, unknown>;
  [key: string]: any;
};

export function verifyRampWebhookSignature({
  signature,
  body,
  secret
}: {
  signature: string;
  body: string;
  secret: string;
}): boolean {
  if (!secret || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  const actual = Buffer.from(signature, "base64");
  return (
    actual.length === expected.length &&
    actual.toString("base64") === signature &&
    timingSafeEqual(expected, actual)
  );
}
