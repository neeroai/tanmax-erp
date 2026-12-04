// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// The fixed texts of Tanmax's quote sheet, verbatim from the production quote PDF.

export const DATOS_BANCARIOS = [
  "BANORTE DLLS · CTA 0443388242 · CLABE 072 180 00443388242-2 · Swift MENOMXMTXXX",
  "BANORTE M.N. · CTA 0311151750 · CLABE 072 180 00311151750-2",
  "BANAMEX DLLS · CTA 9812876555 · CLABE 002180700295946689 · Swift BNMXMXMMXXX",
  "BANAMEX M.N. · CTA 9812868775 · CLABE 002180701571594275",
  "BBVA DLLS · CTA 0117300549 · CLABE 012180001173005496 · Swift BCMRMXMMXXX",
  "BBVA M.N. · CTA 0116959601 · CLABE 012180001169596016"
];

export const CONDICIONES = [
  "Condiciones de pago: 80% de anticipo y 20% antes de la instalación.",
  "Tiempo de entrega: de 8 días a 12 semanas (confirmar al ordenar).",
  "No se aceptan cancelaciones ni devoluciones.",
  "Al aceptar favor de proporcionarnos su información fiscal y el mail donde enviaremos su factura electrónica.",
  "El cliente deberá recibir las persianas en máximo OCHO días después del aviso del término de producción una vez liquidados los importes restantes.",
  "Las actividades se realizarán en el transcurso del día, agradeciendo la comprensión.",
  "Debido a la naturaleza de nuestros trabajos personalizados y buscando la completa satisfacción, posiblemente se requerirán varias visitas."
];

export const GARANTIAS = [
  "20 años de garantía en mecanismos.",
  "10 años de garantía en tejidos.",
  "5 años de garantía en motores."
];

/** Replaced by the date when the vigencia is not 15 days (COT-C14). */
export const NOTA_VIGENCIA = "La vigencia de esta cotización es de 15 días.";

export const NOTAS = [
  "El desglose de medidas es según archivo adjunto.",
  "Las medidas fueron tomadas de forma preliminar, por consiguiente antes de mandar a producción es necesario realizar una rectificación de medidas.",
  NOTA_VIGENCIA,
  "Perfiles de color natural.",
  "Es responsabilidad del cliente proporcionar las áreas adecuadas para la debida instalación.",
  "Se requieren contactos eléctricos, no realizamos cableados (solo para el caso de persianas motorizadas).",
  "Todas las persianas enrollables presentan ondulaciones."
];

export const MARCAS =
  "blaumount    ·    Ventex    ·    tecnoShades    ·    surfscreen";
