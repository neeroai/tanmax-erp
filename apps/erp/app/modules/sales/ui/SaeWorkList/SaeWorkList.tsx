// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Badge,
  Button,
  Heading,
  Input,
  Label,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Table,
  Tbody,
  Td,
  Th,
  Thead,
  toast,
  Tr,
  VStack
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { useEffect, useRef, useState } from "react";
import { LuKeyRound } from "react-icons/lu";
import { Link, useFetcher } from "react-router";
import type { CaptureKeyResult } from "~/routes/x+/sales+/sae-capture-key";
import { path } from "~/utils/path";
import { orderRefusal } from "../../orders.tanmax.reglas";

export type SaeWorkRow = {
  recordType: string | null;
  recordId: string | null;
  readableId: string | null;
  state: string | null;
  commandId: string | null;
};

function recordPath(row: SaeWorkRow) {
  const id = row.recordId ?? "";
  switch (row.recordType) {
    case "customer":
      return path.to.customerDetails(id);
    case "quote":
      return path.to.quoteDetails(id);
    default:
      return path.to.salesOrderDetails(id);
  }
}

/** What whoever registers in SAE by hand has to do: one row per document. */
export function SaeWorkList({ rows }: { rows: SaeWorkRow[] }) {
  const { t } = useLingui();
  const [capturing, setCapturing] = useState<SaeWorkRow | null>(null);

  const typeLabel = (type: string | null) =>
    type === "customer"
      ? t({ message: "Customer", context: "sae" })
      : type === "quote"
        ? t({ message: "Quote", context: "sae" })
        : t({ message: "Order", context: "sae" });

  const stateBadge = (state: string | null) =>
    state === "Mismatch" ? (
      <Badge variant="yellow">
        {t({ message: "Mismatch", context: "sae" })}
      </Badge>
    ) : state === "Requested" ? (
      <Badge variant="blue">
        {t({ message: "Requested", context: "sae" })}
      </Badge>
    ) : (
      <Badge variant="gray">
        {t({ message: "To register", context: "sae" })}
      </Badge>
    );

  return (
    <VStack
      spacing={4}
      className="h-full overflow-y-auto p-4 max-md:pb-[calc(var(--dock-height,0px)+env(safe-area-inset-bottom)+1rem)]"
    >
      <Heading size="h3">
        {t({ message: "Send to SAE", context: "sae" })}
      </Heading>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t({
            message: "Nothing waits to be registered in SAE.",
            context: "sae"
          })}
        </p>
      ) : (
        <Table>
          <Thead>
            <Tr>
              <Th>{t({ message: "Type", context: "sae" })}</Th>
              <Th>{t({ message: "Document", context: "sae" })}</Th>
              <Th>{t({ message: "State", context: "sae" })}</Th>
              <Th />
            </Tr>
          </Thead>
          <Tbody>
            {rows.map((row) => (
              <Tr
                key={`${row.recordType}-${row.recordId}`}
                className="border-b"
              >
                <Td>{typeLabel(row.recordType)}</Td>
                <Td>
                  <Link
                    to={recordPath(row)}
                    className="whitespace-nowrap font-bold hover:underline"
                  >
                    {row.readableId}
                  </Link>
                </Td>
                <Td>{stateBadge(row.state)}</Td>
                <Td className="text-right">
                  <Button
                    variant="secondary"
                    leftIcon={<LuKeyRound />}
                    onClick={() => setCapturing(row)}
                  >
                    {t({ message: "Capture SAE key", context: "sae" })}
                  </Button>
                </Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
      )}
      <Modal
        open={capturing !== null}
        onOpenChange={(next) => !next && setCapturing(null)}
      >
        <ModalContent>
          {capturing ? (
            <CaptureKeyForm
              row={capturing}
              onClose={() => setCapturing(null)}
            />
          ) : null}
        </ModalContent>
      </Modal>
    </VStack>
  );
}

// Mounted only while the modal is open, so each opening starts clean.
function CaptureKeyForm({
  row,
  onClose
}: {
  row: SaeWorkRow;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const document = row.readableId ?? "";
  const fetcher = useFetcher<CaptureKeyResult>();
  const handled = useRef<unknown>(null);
  const result = fetcher.data;

  useEffect(() => {
    if (fetcher.state !== "idle" || !result || handled.current === result) {
      return;
    }
    handled.current = result;
    if (!result.ok) return;
    if (result.result === "Confirmed") {
      toast.success(
        t({ message: "SAE confirmed the document", context: "sae" })
      );
    } else {
      toast.warning(
        t({
          message:
            "The SAE document differs from the request. A case was opened to review it",
          context: "sae"
        })
      );
    }
    onClose();
  }, [fetcher.state, result, onClose, t]);

  const refusal =
    result && !result.ok
      ? result.code
        ? t(orderRefusal[result.code])
        : t({ message: "The key could not be captured", context: "sae" })
      : null;

  return (
    <fetcher.Form method="post" action={path.to.saeCaptureKey}>
      <ModalHeader>
        <ModalTitle>
          {t({ message: "Capture SAE key", context: "sae" })}
        </ModalTitle>
      </ModalHeader>
      <ModalBody>
        <input type="hidden" name="recordType" value={row.recordType ?? ""} />
        <input type="hidden" name="recordId" value={row.recordId ?? ""} />
        <div className="flex min-w-0 flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            {t({
              message: `Type the key SAE gave ${document}, exactly as SAE shows it.`,
              context: "sae"
            })}
          </p>
          <div className="flex flex-col gap-1">
            <Label htmlFor="sae-key">
              {t({ message: "SAE key", context: "sae" })}
            </Label>
            <Input
              id="sae-key"
              name="saeKey"
              autoComplete="off"
              autoFocus
              className="min-h-11"
            />
          </div>
          {refusal ? (
            <p role="alert" className="text-sm text-destructive">
              {refusal}
            </p>
          ) : null}
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" size="lg" onClick={onClose}>
          {t({ message: "Cancel", context: "sae" })}
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="lg"
          isLoading={fetcher.state !== "idle"}
          isDisabled={fetcher.state !== "idle"}
        >
          {t({ message: "Capture SAE key", context: "sae" })}
        </Button>
      </ModalFooter>
    </fetcher.Form>
  );
}
