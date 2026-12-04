// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { formatDateTimeInZone, getTimeZoneOffsetLabel } from "@carbon/utils";
import {
  Body,
  Button,
  Container,
  Heading,
  Hr,
  Img,
  Link,
  Preview,
  Section,
  Text,
  render
} from "react-email";
import { EmailThemeProvider, getEmailThemeClasses } from "./components/Theme";

export type ServiceVisitAcknowledgmentProps = {
  identity: {
    companyName: string;
    legalName: string;
    legalAddress: string;
    logoUrl: string;
    portalUrl: string;
    supportEmail: string;
    buttonColor: string;
    buttonTextColor: string;
  };
  template: {
    subject: string;
    heading: string;
    preheader: string;
    body: string;
    typeLabel: string;
    siteLabel: string;
    windowsLabel: string;
    buttonLabel: string;
    fallbackLabel: string;
    helpText: string;
    reasonText: string;
  };
  facts: {
    typeName: string;
    worksiteName: string;
    windows: {
      startsAt: string;
      endsAt: string;
      timezone: string;
      rank: number;
    }[];
  };
};

export function formatServiceVisitWindow(
  w: ServiceVisitAcknowledgmentProps["facts"]["windows"][number]
) {
  const label = (instant: string) =>
    `${formatDateTimeInZone(instant, w.timezone, "es-MX", { dateStyle: "medium", timeStyle: "short" })} ${getTimeZoneOffsetLabel(instant, w.timezone)}`;
  return `${label(w.startsAt)} – ${label(w.endsAt)} (${w.timezone})`;
}

/** All content comes from an approved company publication and frozen facts. */
export function ServiceVisitAcknowledgmentEmail({
  identity,
  template,
  facts
}: ServiceVisitAcknowledgmentProps) {
  const theme = getEmailThemeClasses();
  const windows = [...facts.windows]
    .sort((a, b) => a.rank - b.rank)
    .map(formatServiceVisitWindow)
    .join("; ");
  return (
    <EmailThemeProvider preview={<Preview>{template.preheader}</Preview>}>
      <Body className={`my-auto mx-auto font-sans ${theme.body}`}>
        <Container
          className={`my-[40px] mx-auto p-[32px] max-w-[600px] ${theme.container}`}
          style={{ border: "1px solid #e5e7eb", borderRadius: 12 }}
        >
          <Img src={identity.logoUrl} alt={identity.companyName} width="160" />
          <Heading as="h1" className={`text-[24px] ${theme.heading}`}>
            {template.heading}
          </Heading>
          <Text className={theme.text} style={{ whiteSpace: "pre-wrap" }}>
            {template.body}
          </Text>
          <Section
            style={{
              border: "1px solid #e5e7eb",
              borderRadius: 8,
              padding: "12px 16px"
            }}
          >
            {[
              { label: template.typeLabel, value: facts.typeName },
              { label: template.siteLabel, value: facts.worksiteName },
              { label: template.windowsLabel, value: windows }
            ].map(({ label, value }) => (
              <Text key={label} className={theme.text}>
                <strong>{label}:</strong> {value}
              </Text>
            ))}
          </Section>
          <Section style={{ textAlign: "center", margin: "24px 0" }}>
            <Button
              href={identity.portalUrl}
              className="email-button"
              style={{
                backgroundColor: identity.buttonColor,
                color: identity.buttonTextColor,
                borderRadius: 8,
                padding: "14px 24px",
                textDecoration: "none"
              }}
            >
              {template.buttonLabel}
            </Button>
          </Section>
          <Text className={theme.mutedText}>
            {template.fallbackLabel}{" "}
            <Link href={identity.portalUrl}>{identity.portalUrl}</Link>
          </Text>
          <Text className={theme.mutedText}>
            {template.helpText}{" "}
            <Link href={`mailto:${identity.supportEmail}`}>
              {identity.supportEmail}
            </Link>
          </Text>
          <Hr className={theme.border} />
          <Text className={theme.mutedText}>
            {template.reasonText}
            <br />
            {identity.legalName}
            <br />
            {identity.legalAddress}
          </Text>
        </Container>
      </Body>
    </EmailThemeProvider>
  );
}

export async function renderServiceVisitAcknowledgment(
  props: ServiceVisitAcknowledgmentProps
) {
  const element = <ServiceVisitAcknowledgmentEmail {...props} />;
  const [html, text] = await Promise.all([
    render(element),
    render(element, { plainText: true })
  ]);
  return { subject: props.template.subject, html, text };
}
