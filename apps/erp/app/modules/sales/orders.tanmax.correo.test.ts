// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { orderCreatedEmail, recipientsOf } from "./orders.tanmax.correo";

describe("email of a created order (PED-A9)", () => {
  it("sends to nobody when there are no addresses", () => {
    expect(recipientsOf(undefined)).toEqual([]);
    expect(recipientsOf(" , ")).toEqual([]);
  });

  it("reads each address once", () => {
    expect(recipientsOf("a@x.mx, b@x.mx,a@x.mx")).toEqual(["a@x.mx", "b@x.mx"]);
  });

  it("names the folio, the customer and the total; unknown is a dash", () => {
    const email = orderCreatedEmail({
      folio: "PED-000007",
      customer: "Torre",
      total: "$1,160.00",
      url: "https://x/1"
    });
    expect(email.subject).toBe("Pedido PED-000007 creado");
    expect(email.details).toEqual([
      { label: "Cliente", value: "Torre" },
      { label: "Total", value: "$1,160.00" }
    ]);
    expect(
      orderCreatedEmail({ folio: "P", customer: null, total: null, url: "" })
        .details
    ).toEqual([
      { label: "Cliente", value: "—" },
      { label: "Total", value: "—" }
    ]);
  });
});
