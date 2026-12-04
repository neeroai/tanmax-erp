// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { ValidatedForm } from "@carbon/form";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  VStack
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { Submit, TextArea } from "~/components/Form";
import { usePermissions } from "~/hooks";
import { path } from "~/utils/path";
import { signatureForm } from "../../inbox.models";

/** The caller's own signature, added under every email they send. */
export default function SignatureSettings({
  signature
}: {
  signature: string;
}) {
  const { t } = useLingui();
  const canEdit = usePermissions().has({ "inbox.conversations": "Edit" });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t`My signature`}</CardTitle>
      </CardHeader>
      <CardContent>
        <ValidatedForm
          validator={signatureForm}
          method="post"
          action={path.to.inboxSignature}
          defaultValues={{ signature }}
        >
          <VStack spacing={4}>
            <TextArea
              name="signature"
              label={t`Signature`}
              characterLimit={500}
              isDisabled={!canEdit}
            />
            <Submit isDisabled={!canEdit}>{t`Save`}</Submit>
          </VStack>
        </ValidatedForm>
      </CardContent>
    </Card>
  );
}
