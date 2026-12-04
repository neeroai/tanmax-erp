// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { round } from "@carbon/utils";

// A USD amount in Spanish words, as Tanmax's quote prints it:
// 20128.53 -> "VEINTE MIL CIENTO VEINTIOCHO DÓLARES 53/100 USD". Cents are a /100 fraction.

const UNIDADES = [
  "",
  "uno",
  "dos",
  "tres",
  "cuatro",
  "cinco",
  "seis",
  "siete",
  "ocho",
  "nueve",
  "diez",
  "once",
  "doce",
  "trece",
  "catorce",
  "quince",
  "dieciséis",
  "diecisiete",
  "dieciocho",
  "diecinueve",
  "veinte",
  "veintiuno",
  "veintidós",
  "veintitrés",
  "veinticuatro",
  "veinticinco",
  "veintiséis",
  "veintisiete",
  "veintiocho",
  "veintinueve"
];
const DECENAS = [
  "",
  "",
  "",
  "treinta",
  "cuarenta",
  "cincuenta",
  "sesenta",
  "setenta",
  "ochenta",
  "noventa"
];
const CENTENAS = [
  "",
  "ciento",
  "doscientos",
  "trescientos",
  "cuatrocientos",
  "quinientos",
  "seiscientos",
  "setecientos",
  "ochocientos",
  "novecientos"
];

/** Integer division, without a rounding call. */
function intDiv(a: number, b: number): number {
  return (a - (a % b)) / b;
}

/** 0..999 en palabras. */
function seccion(n: number): string {
  if (n === 0) return "";
  if (n === 100) return "cien";
  const c = intDiv(n, 100);
  const resto = n % 100;
  const parts: string[] = [];
  if (c > 0) parts.push(CENTENAS[c]);
  if (resto > 0) {
    if (resto < 30) {
      parts.push(UNIDADES[resto]);
    } else {
      const d = intDiv(resto, 10);
      const u = resto % 10;
      parts.push(u > 0 ? `${DECENAS[d]} y ${UNIDADES[u]}` : DECENAS[d]);
    }
  }
  return parts.join(" ");
}

/** Apócope: "veintiuno"→"veintiún", "uno"→"un" (antes de mil/millones). */
function apocope(s: string): string {
  return s.replace(/veintiuno$/, "veintiún").replace(/\buno$/, "un");
}

/** Entero ≥ 0 en palabras. */
function enteroEnLetras(n: number): string {
  if (n === 0) return "cero";
  const millones = intDiv(n, 1_000_000);
  const miles = intDiv(n % 1_000_000, 1000);
  const resto = n % 1000;
  const parts: string[] = [];
  if (millones > 0)
    parts.push(
      millones === 1 ? "un millón" : `${apocope(seccion(millones))} millones`
    );
  if (miles > 0)
    parts.push(miles === 1 ? "mil" : `${apocope(seccion(miles))} mil`);
  if (resto > 0) parts.push(seccion(resto));
  return parts.join(" ");
}

/** The total in words (0 to 999,999,999.99). */
export function montoEnLetras(monto: number): string {
  const total = round(Math.abs(monto), 2);
  const entero = round(total - (total % 1), 0);
  const centavos = round((total - entero) * 100, 0);
  const letras = enteroEnLetras(entero).toUpperCase();
  return `${letras} DÓLARES ${String(centavos).padStart(2, "0")}/100 USD`;
}
