// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { ServiceVisitAcknowledgmentEmail } from "../ServiceVisitAcknowledgmentEmail";

export default function Preview() {
  return (
    <ServiceVisitAcknowledgmentEmail
      identity={{
        companyName: "Example Company",
        legalName: "Example Company SA",
        legalAddress: "Example street 1",
        logoUrl: "https://example.invalid/logo.png",
        portalUrl: "https://example.invalid/requests",
        supportEmail: "support@example.invalid",
        buttonColor: "#103e78",
        buttonTextColor: "#ffffff"
      }}
      template={{
        subject: "Recibimos tu solicitud",
        heading: "Recibimos tu solicitud",
        preheader: "Revisamos tus horarios y te escribimos para confirmar.",
        body: "Revisamos tu solicitud y te escribimos para confirmar el horario.",
        typeLabel: "Tipo",
        siteLabel: "Proyecto",
        windowsLabel: "Horarios que elegiste",
        buttonLabel: "Ver solicitud",
        fallbackLabel: "También puedes abrir este enlace:",
        helpText: "¿Necesitas ayuda?",
        reasonText: "Recibiste este correo por tu solicitud."
      }}
      facts={{
        typeName: "Servicio",
        worksiteName: "Proyecto de ejemplo",
        windows: [
          {
            startsAt: "2099-01-05T09:00:00Z",
            endsAt: "2099-01-05T10:00:00Z",
            timezone: "UTC",
            rank: 1
          }
        ]
      }}
    />
  );
}
