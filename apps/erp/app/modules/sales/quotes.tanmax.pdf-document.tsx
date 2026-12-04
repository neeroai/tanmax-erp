// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { formatMoney, formatQuantity } from "@carbon/utils";
import {
  Document,
  Page,
  Path,
  StyleSheet,
  Svg,
  Text,
  View
} from "@react-pdf/renderer";
import { montoEnLetras } from "./quotes.tanmax.monto-letras";
import type { QuotePdfRows } from "./quotes.tanmax.pdf";
import { QUOTE_IVA_PCT } from "./quotes.tanmax.pdf";
import {
  CONDICIONES,
  DATOS_BANCARIOS,
  GARANTIAS,
  MARCAS,
  NOTA_VIGENCIA,
  NOTAS
} from "./quotes.tanmax.pdf-textos";
import { notaDeVigencia } from "./quotes.tanmax.vigencia";

// Tanmax's quote sheet: header, customer block, seven columns, totals, footer.

const TANMAX_RED = "#96262B";
const NAVY = "#0b2340";
const INK = "#1a2433";
const MUTED = "#5b6472";
const LINE = "#d5dae1";

const ISOTYPE_PATH =
  "M233.2 0.132945C254.962 -0.0874932 334.435 -1.17814 352.109 9.93666C394.902 36.8483 464.412 104.899 491.253 150.592C496.107 158.856 499.491 200.572 499.383 210.309C498.867 256.914 504.279 306.618 490.388 351.478C487.051 361.528 459.195 393.79 450.177 402.664C422.729 429.674 381.165 477.33 346.326 492.26C332.052 498.376 284.665 499.419 269.1 499.791C235.251 500 179.118 501.755 147.596 489.841C136.575 485.676 105.148 458.439 95.2998 448.285C68.1973 420.343 23.3286 382.104 7.57614 346.433C2.69073 335.37 0.081251 292.146 0.227509 278.357C0.630865 240.358 -3.16476 183.808 9.64841 148.156C13.8964 136.337 44.5473 101.902 54.8564 91.8497C80.3996 66.9437 121.508 20.4564 154.209 7.37611C169.503 1.25867 216.564 0.450063 233.2 0.132945ZM249.758 110.283C206.411 144.655 204.952 144.007 150.924 151.212C145.96 201.986 141.913 210.364 110.053 250.023C141.42 288.626 146.362 298.731 150.965 348.865C183.275 352.249 205.163 354.364 231.232 375.146C234.287 377.581 248.313 388.691 250.395 389.395C288.223 359.458 298.964 352.808 348.722 348.897C355.664 294.775 355.626 293.452 389.736 249.954C352.847 202.711 357.505 207.349 348.728 151.125C334.133 149.325 320.97 147.288 306.588 144.546C283.235 140.094 268.636 121.548 249.758 110.283Z";

const TANMAX = {
  nombre: "TANMAX",
  tagline: "solar architecture & finishings",
  rfc: "TAN000316DZ3",
  direccion:
    "Montes Urales No. 755 Piso 5 Int. Oficina 5595, Col. Lomas de Chapultepec I Sección, CP 11000, Miguel Hidalgo, CDMX, México",
  razon: "TANMAX, S.A. DE C.V.",
  tel: "Tel. 7652-4410 / 4411",
  webs: "www.blaumount.com    ·    www.ventex1.com"
};

const s = StyleSheet.create({
  page: {
    paddingTop: 28,
    paddingBottom: 40,
    paddingHorizontal: 36,
    fontFamily: "Helvetica",
    color: INK,
    fontSize: 8.5
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start"
  },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 9 },
  brand: {
    fontFamily: "Helvetica-Bold",
    fontSize: 20,
    color: NAVY,
    letterSpacing: 1
  },
  tagline: {
    fontSize: 6.5,
    color: MUTED,
    letterSpacing: 1,
    textTransform: "uppercase"
  },
  metaRight: { alignItems: "flex-end" },
  metaLabel: { fontFamily: "Helvetica-Bold", fontSize: 8.5, color: INK },
  metaNumber: { fontFamily: "Helvetica-Bold", fontSize: 13, color: NAVY },
  addr: {
    marginTop: 6,
    fontSize: 7.5,
    color: MUTED,
    lineHeight: 1.4,
    maxWidth: 320
  },
  hr: { borderBottomWidth: 1, borderBottomColor: LINE, marginVertical: 6 },
  clienteBox: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 16
  },
  clienteName: { fontFamily: "Helvetica-Bold", fontSize: 10, color: INK },
  small: { fontSize: 7.5, color: MUTED, lineHeight: 1.4 },
  tHead: {
    flexDirection: "row",
    backgroundColor: NAVY,
    paddingVertical: 4,
    paddingHorizontal: 4,
    marginTop: 8
  },
  tHeadCell: {
    fontFamily: "Helvetica-Bold",
    fontSize: 7,
    color: "#ffffff",
    textTransform: "uppercase"
  },
  tRow: {
    flexDirection: "row",
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderBottomWidth: 0.5,
    borderBottomColor: LINE
  },
  tRowAlt: { backgroundColor: "#f4f6f9" },
  cCant: { width: "11%" },
  cClave: { width: "14%" },
  cDesc: { width: "39%", paddingRight: 4 },
  cNum: { width: "9%", textAlign: "right" },
  cImporte: { width: "18%", textAlign: "right" },
  cell: { fontSize: 8, color: INK },
  totalsWrap: {
    flexDirection: "row",
    justifyContent: "flex-end",
    marginTop: 8
  },
  totals: { width: 220 },
  totalRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 2
  },
  totalLabel: {
    fontSize: 8,
    color: MUTED,
    textTransform: "uppercase",
    letterSpacing: 0.5
  },
  totalValue: { fontSize: 9, color: INK, fontFamily: "Helvetica-Bold" },
  grand: {
    borderTopWidth: 1,
    borderTopColor: NAVY,
    marginTop: 4,
    paddingTop: 4
  },
  grandLabel: { fontFamily: "Helvetica-Bold", fontSize: 10, color: NAVY },
  grandValue: { fontFamily: "Helvetica-Bold", fontSize: 13, color: NAVY },
  warn: { marginTop: 4, fontSize: 8, color: TANMAX_RED, textAlign: "right" },
  vigencia: { marginTop: 2, fontSize: 7.5, color: MUTED },
  letras: {
    marginTop: 6,
    fontFamily: "Helvetica-Bold",
    fontSize: 8,
    color: INK,
    textTransform: "uppercase"
  },
  brandStrip: {
    textAlign: "center",
    fontFamily: "Helvetica-Bold",
    fontSize: 10,
    color: NAVY,
    letterSpacing: 1,
    paddingVertical: 3
  },
  usd: {
    marginTop: 4,
    fontSize: 7,
    color: MUTED,
    textTransform: "uppercase",
    letterSpacing: 1
  },
  p2Title: {
    fontFamily: "Helvetica-Bold",
    fontSize: 9,
    color: "#ffffff",
    backgroundColor: NAVY,
    paddingVertical: 3,
    paddingHorizontal: 6,
    textTransform: "uppercase",
    letterSpacing: 1,
    marginTop: 8
  },
  p2Item: { flexDirection: "row", marginTop: 1.5, paddingHorizontal: 4 },
  p2Num: { width: 14, fontSize: 7.5, color: MUTED },
  p2Text: { flex: 1, fontSize: 7.5, color: INK, lineHeight: 1.4 },
  cierre: { marginTop: 10, fontSize: 7.5, color: MUTED, textAlign: "center" },
  footer: {
    position: "absolute",
    bottom: 20,
    left: 36,
    right: 36,
    borderTopWidth: 1,
    borderTopColor: NAVY,
    paddingTop: 4,
    flexDirection: "row",
    justifyContent: "space-between"
  },
  footerText: { fontSize: 6.5, color: MUTED }
});

export type TanmaxQuotePdfProps = {
  folio: string;
  /** YYYY-MM-DD */
  fecha: string;
  /** YYYY-MM-DD, null when the quote has none yet. */
  vigencia: string | null;
  currency: string;
  customerName: string;
  customerAddress: string[];
  customerTaxId: string | null;
  solicitante: string | null;
  data: QuotePdfRows;
};

/** YYYY-MM-DD as DD/MM/YYYY. */
function dmy(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

export function TanmaxQuotePdf(props: TanmaxQuotePdfProps) {
  const { data, currency } = props;
  const money = (n: number) => formatMoney(n, "en-US", currency, 2);
  const num = (n: number) => formatQuantity(n, "en-US");
  const dash = "—";

  return (
    <Document title={`Cotización ${props.folio}`} author="Tanmax">
      <Page size="A4" wrap style={s.page}>
        <View style={s.headerRow}>
          <View style={s.brandRow}>
            <Svg width={34} height={34} viewBox="0 0 500 500">
              <Path d={ISOTYPE_PATH} fill={TANMAX_RED} />
            </Svg>
            <View>
              <Text style={s.brand}>{TANMAX.nombre}</Text>
              <Text style={s.tagline}>{TANMAX.tagline}</Text>
            </View>
          </View>
          <View style={s.metaRight}>
            <Text style={s.metaLabel}>COTIZACIÓN No.</Text>
            <Text style={s.metaNumber}>{props.folio}</Text>
            <Text style={s.small}>R.F.C. {TANMAX.rfc}</Text>
            <Text style={s.small}>Fecha {dmy(props.fecha)}</Text>
            {props.vigencia ? (
              <Text style={s.small}>Vigente hasta {dmy(props.vigencia)}</Text>
            ) : null}
          </View>
        </View>
        <Text style={s.addr}>{TANMAX.direccion}</Text>

        <View style={s.hr} />

        <View style={s.clienteBox}>
          <View style={{ flex: 1 }}>
            <Text style={s.clienteName}>{props.customerName}</Text>
            {props.customerAddress.map((l) => (
              <Text key={l} style={s.small}>
                {l}
              </Text>
            ))}
            {props.customerTaxId ? (
              <Text style={s.small}>R.F.C. {props.customerTaxId}</Text>
            ) : null}
          </View>
          <View style={{ alignItems: "flex-end" }}>
            {props.solicitante ? (
              <Text style={s.small}>Solicitante: {props.solicitante}</Text>
            ) : null}
          </View>
        </View>

        <View style={s.tHead}>
          <Text style={[s.tHeadCell, s.cCant]}>Cantidad</Text>
          <Text style={[s.tHeadCell, s.cClave]}>Clave</Text>
          <Text style={[s.tHeadCell, s.cDesc]}>Descripción</Text>
          <Text style={[s.tHeadCell, s.cNum]}>P/U</Text>
          <Text style={[s.tHeadCell, s.cNum]}>% Desc</Text>
          <Text style={[s.tHeadCell, s.cNum]}>PU Desc</Text>
          <Text style={[s.tHeadCell, s.cImporte]}>Importe</Text>
        </View>
        {data.rows.map((r, i) => (
          <View
            key={`${r.clave}-${i}`}
            style={i % 2 === 1 ? [s.tRow, s.tRowAlt] : [s.tRow]}
            wrap={false}
          >
            <Text style={[s.cell, s.cCant]}>
              {num(r.cantidad)} {r.unidad}
            </Text>
            <Text style={[s.cell, s.cClave]}>{r.clave || dash}</Text>
            <View style={s.cDesc}>
              <Text style={s.cell}>
                {r.opcional ? `Opcional · ${r.descripcion}` : r.descripcion}
              </Text>
            </View>
            <Text style={[s.cell, s.cNum]}>
              {r.pu === null ? dash : money(r.pu)}
            </Text>
            <Text style={[s.cell, s.cNum]}>
              {r.descPct === null ? dash : formatQuantity(r.descPct, "en-US")}
            </Text>
            <Text style={[s.cell, s.cNum]}>
              {r.puDesc === null ? dash : money(r.puDesc)}
            </Text>
            <Text style={[s.cell, s.cImporte]}>
              {r.importe === null ? dash : money(r.importe)}
            </Text>
          </View>
        ))}

        <View style={s.totalsWrap}>
          <View style={s.totals}>
            <View style={s.totalRow}>
              <Text style={s.totalLabel}>Precio de lista</Text>
              <Text style={s.totalValue}>{money(data.lista)}</Text>
            </View>
            <View style={s.totalRow}>
              <Text style={s.totalLabel}>Desc. partidas</Text>
              <Text style={s.totalValue}>{money(data.descPartidas)}</Text>
            </View>
            <View style={s.totalRow}>
              <Text style={s.totalLabel}>Desc. global</Text>
              <Text style={s.totalValue}>{money(data.descGlobal)}</Text>
            </View>
            <View style={s.totalRow}>
              <Text style={s.totalLabel}>Subtotal</Text>
              <Text style={s.totalValue}>{money(data.neto)}</Text>
            </View>
            <View style={s.totalRow}>
              <Text style={s.totalLabel}>I.V.A. ({QUOTE_IVA_PCT}%)</Text>
              <Text style={s.totalValue}>{money(data.iva)}</Text>
            </View>
            <View style={[s.totalRow, s.grand]}>
              <Text style={s.grandLabel}>Total</Text>
              <Text style={s.grandValue}>{money(data.total)}</Text>
            </View>
          </View>
        </View>
        {data.opcionales > 0 ? (
          <Text style={s.usd}>
            Las partidas opcionales no están en el total; suman{" "}
            {money(data.opcionales)} más IVA.
          </Text>
        ) : null}
        {data.incompleta ? (
          <Text style={s.warn}>Total incompleto: hay partidas sin precio.</Text>
        ) : null}

        {data.incompleta ? null : (
          <Text style={s.letras}>{montoEnLetras(data.total)}</Text>
        )}
        {props.vigencia ? (
          <Text style={s.vigencia}>
            La cotización será vigente hasta el día {dmy(props.vigencia)}.
          </Text>
        ) : null}
        <Text style={s.usd}>Cotización en USD</Text>

        <View wrap={false}>
          <Text style={s.p2Title}>Datos bancarios</Text>
          {DATOS_BANCARIOS.map((b) => (
            <View key={b} style={s.p2Item}>
              <Text style={s.p2Text}>{b}</Text>
            </View>
          ))}
        </View>

        <Text style={s.brandStrip}>{MARCAS}</Text>

        <Text style={s.p2Title}>Notas</Text>
        {NOTAS.map((n, i) => (
          <View key={n} style={s.p2Item}>
            <Text style={s.p2Num}>{i + 1}.-</Text>
            <Text style={s.p2Text}>
              {n === NOTA_VIGENCIA && props.vigencia
                ? notaDeVigencia(props.vigencia, props.fecha)
                : n}
            </Text>
          </View>
        ))}

        <Text style={s.p2Title}>Condiciones de venta</Text>
        {CONDICIONES.map((n, i) => (
          <View key={n} style={s.p2Item}>
            <Text style={s.p2Num}>{i + 1}.-</Text>
            <Text style={s.p2Text}>{n}</Text>
          </View>
        ))}

        <Text style={s.p2Title}>Garantías</Text>
        {GARANTIAS.map((g) => (
          <View key={g} style={s.p2Item}>
            <Text style={s.p2Num}>•</Text>
            <Text style={s.p2Text}>{g}</Text>
          </View>
        ))}

        <Text style={s.cierre}>
          Sin más por el momento nos despedimos esperando vernos favorecidos con
          su preferencia.
        </Text>

        <View style={s.footer} fixed>
          <Text style={s.footerText}>
            {TANMAX.razon} · {TANMAX.tel}
          </Text>
          <Text style={s.footerText}>{TANMAX.webs}</Text>
        </View>
      </Page>
    </Document>
  );
}
