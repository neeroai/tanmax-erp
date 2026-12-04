// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useLingui } from "@lingui/react/macro";
import type { RequirementCode } from "../../orders.tanmax.requisitos";

/** The Spanish name Gestión gives each of an order's four papers. */
export function useRequirementLabel() {
  const { t } = useLingui();
  return (code: RequirementCode) => {
    switch (code) {
      case "planos_fichas":
        return t({ message: "Drawings/technical sheets", context: "order" });
      case "cotizacion_firmada":
        return t({ message: "Quote signed and accepted", context: "order" });
      case "oc_sp_cliente":
        return t({ message: "Customer PO or SP", context: "order" });
      case "datos_faltantes":
        return t({ message: "Missing customer data", context: "order" });
    }
  };
}

/** The same paper named as something that is missing. */
export function useMissingRequirementLabel() {
  const { t } = useLingui();
  return (code: RequirementCode) => {
    switch (code) {
      case "planos_fichas":
        return t({ message: "Drawings or sheets", context: "order" });
      case "cotizacion_firmada":
        return t({ message: "Signed quote", context: "order" });
      case "oc_sp_cliente":
        return t({ message: "PO or SP", context: "order" });
      case "datos_faltantes":
        return t({ message: "Customer data", context: "order" });
    }
  };
}
