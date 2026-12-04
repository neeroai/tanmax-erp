// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import type { ComponentType, ReactNode } from "react";
import { z } from "zod";

export const UNAVAILABLE_MESSAGE = "No disponible en Tanmax v1";

export const unavailableError = () => ({ message: UNAVAILABLE_MESSAGE });

/** Write: nothing is persisted, the caller receives an error result. */
export type InertResult<T = any> = {
  data: T;
  error: any;
  count?: number;
  success?: boolean;
  message?: string;
  [key: string]: any;
};

export function writeUnavailable(..._args: any[]): Promise<any> {
  return Promise.resolve({
    data: null,
    error: unavailableError(),
    success: false,
    message: UNAVAILABLE_MESSAGE
  });
}

/** Write whose result is read as a `{ data, error }` envelope (passed to `unwrap`). */
export function writeEnvelope(..._args: any[]): Promise<InertResult<any>> {
  return writeUnavailable();
}

/** Read of a collection: empty list. */
export function readEmptyList(..._args: any[]): Promise<InertResult<any[]>> {
  return Promise.resolve({ data: [], error: null, count: 0 });
}

/** Read of a single row: null. */
export function readNull(..._args: any[]): Promise<any> {
  return Promise.resolve({ data: null, error: null });
}

/** Event emitter / hook point: does nothing. */
export function noop(..._args: any[]): Promise<any> {
  return Promise.resolve();
}

export const returnFalse = (..._args: any[]): any => false;
export const returnTrue = (..._args: any[]): any => true;
export const returnNull = (..._args: any[]): any => null;
/** An array that call sites may also treat as a record (Map-like or keyed). */
export type LooseArray = any[] & { [key: string]: any };

export const returnEmptyArray = (..._args: any[]): LooseArray => [];

/**
 * A list read whose call sites may use it as a plain array or as a
 * Supabase-style `{ data, error }` result: both shapes are present and empty.
 */
export type LooseList = any[] & InertResult<any[]> & { [key: string]: any };
export function readLoose(..._args: any[]): Promise<LooseList> {
  return Promise.resolve(
    Object.assign([] as any[], { data: [] as any[], error: null, count: 0 })
  );
}

/** Async read of a plain list. */
export const readArray = (..._args: any[]): Promise<LooseArray> =>
  Promise.resolve([]);
export const returnEmptyString = (..._args: any[]): any => "";

/** Function that throws, for helpers that only make sense with a live engine. */
export function unavailableThrow(..._args: any[]): never {
  throw new Error(UNAVAILABLE_MESSAGE);
}

/**
 * A client of an integration v1 does not ship (Jira, Linear). Building it never
 * throws: routes build it when their module loads, and a throw there stops the
 * whole dev server. Every method rejects with the unavailable message.
 */
export function unavailableClient<T extends object>(): T {
  return new Proxy(
    {},
    {
      get: (_target, key) =>
        key === "then"
          ? undefined
          : () => Promise.reject(new Error(UNAVAILABLE_MESSAGE))
    }
  ) as T;
}

/**
 * Inert constant: callable, iterable (empty), every property is the same inert
 * value, and it coerces to an empty string / 0. Stands in for catalogs,
 * registries and enums that only exist in the commercial engines.
 */
export function inertValue(): any {
  // An arrow function: callable (the apply trap) yet with no non-configurable
  // `prototype`, so `ownKeys: () => []` keeps the Proxy invariant and
  // `Object.keys` (zod's z.enum at module load) answers [] instead of throwing.
  const target = (() => {}) as any;
  const handler: ProxyHandler<any> = {
    get(_t, prop) {
      if (prop === Symbol.iterator) return function* () {};
      if (prop === Symbol.toPrimitive) return () => "";
      if (prop === "then") return undefined;
      if (prop === "length") return 0;
      if (prop === "toString" || prop === "toJSON") return () => "";
      if (prop === "valueOf") return () => 0;
      if (
        prop === "map" ||
        prop === "filter" ||
        prop === "flatMap" ||
        prop === "slice"
      )
        return () => [];
      if (prop === "forEach") return () => undefined;
      if (prop === "find" || prop === "at") return () => undefined;
      if (prop === "some" || prop === "includes" || prop === "has")
        return () => false;
      if (prop === "every") return () => true;
      return proxy;
    },
    apply: () => proxy,
    has: () => false,
    ownKeys: () => [],
    getOwnPropertyDescriptor: () => undefined
  };
  const proxy: any = new Proxy(target, handler);
  return proxy;
}

/** Zod validator that accepts any object; the feature behind it is not available. */
export const looseValidator = (): any => z.object({}).passthrough();

export function Placeholder({
  name,
  children
}: {
  name?: string;
  children?: ReactNode;
}) {
  // Plain markup, not @carbon/react's Card: every stub module imports this
  // file, and the UI kit pulls the docs glossary (Lingui macros) into jobs and
  // their tests, which then cannot load.
  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-card p-6 text-card-foreground">
      <h3 className="text-lg font-semibold">{name ?? "Tanmax"}</h3>
      <p className="text-sm text-muted-foreground">Próximamente en Tanmax</p>
      {children}
    </div>
  );
}

/** Placeholder React component. */
export type InertComponent = ComponentType<{ [key: string]: any }>;

export function placeholderComponent<P extends object = {}>(
  name: string
): ComponentType<P & { [key: string]: any }> {
  const Component = (_props: P & { [key: string]: any }) => (
    <Placeholder name={name} />
  );
  Component.displayName = name;
  return Component;
}

/** Upgrade overlays never show. */
export const NullComponent: InertComponent = (_props: any) => null;

/** Hook returning empty state. */
export function emptyHook<_T = any>(..._args: any[]): any {
  return {
    data: [],
    items: [],
    violations: [],
    errors: {},
    isLoading: false,
    error: null
  };
}
