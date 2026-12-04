// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { ValidatedForm } from "@carbon/form";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  HStack,
  VStack
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import {
  Boolean,
  Employee,
  FormGroup,
  Hidden,
  Input,
  Number as NumberInput,
  Submit,
  TextArea
} from "~/components/Form";
import { usePermissions } from "~/hooks";
import { path } from "~/utils/path";
import {
  agentOptionForm,
  agentProfileForm,
  knowledgeForm
} from "../../inbox.models";
import type {
  InboxAccount,
  InboxAgentOption,
  InboxAgentProfile,
  InboxKnowledge
} from "../../types";
import RowAction from "./RowAction";

/** What the chat agent says on each account, and the answers it may use. */
export default function AgentSettings({
  accounts,
  profiles,
  options,
  knowledge
}: {
  accounts: InboxAccount[];
  profiles: InboxAgentProfile[];
  options: InboxAgentOption[];
  knowledge: InboxKnowledge[];
}) {
  return (
    <div className="space-y-4">
      <ProfilesCard accounts={accounts} profiles={profiles} />
      <OptionsCard accounts={accounts} options={options} />
      <KnowledgeCard knowledge={knowledge} />
    </div>
  );
}

function ProfilesCard({
  accounts,
  profiles
}: {
  accounts: InboxAccount[];
  profiles: InboxAgentProfile[];
}) {
  const { t } = useLingui();
  const canEdit = usePermissions().has({ "inbox.settings": "Edit" });
  const [editing, setEditing] = useState<string | null>(null);
  const profile = profiles.find((p) => p.accountId === editing);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t`AI agent`}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {accounts.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {t`Add a chat account first.`}
          </p>
        )}
        <ul className="divide-y">
          {accounts.map((a) => (
            <li
              key={a.id}
              className="flex items-center justify-between gap-2 py-2 text-sm"
            >
              <span className="truncate">{a.label}</span>
              <span className="flex items-center gap-2">
                {a.agentEnabled ? (
                  <Badge variant="green">{t`On`}</Badge>
                ) : (
                  <Badge variant="secondary">{t`Off`}</Badge>
                )}
                {canEdit && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setEditing(a.id)}
                  >
                    {t`Edit`}
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
        {canEdit && editing !== null && (
          <ValidatedForm
            key={editing}
            validator={agentProfileForm}
            method="post"
            action={path.to.inboxSettingsAgent}
            defaultValues={{
              intent: "profile",
              accountId: editing,
              instructions: profile?.instructions ?? "",
              consentMessage: profile?.consentMessage ?? "",
              handoffMessage: profile?.handoffMessage ?? "",
              outOfHoursMessage: profile?.outOfHoursMessage ?? "",
              resumeMessage: profile?.resumeMessage ?? "",
              fallbackMessage: profile?.fallbackMessage ?? "",
              errorMessage: profile?.errorMessage ?? "",
              optOutMessage: profile?.optOutMessage ?? "",
              confirmHandoffMessage: profile?.confirmHandoffMessage ?? "",
              menuMessage: profile?.menuMessage ?? "",
              menuLabel: profile?.menuLabel ?? "",
              nextStepMessage: profile?.nextStepMessage ?? "",
              linkFollowUpMessage: profile?.linkFollowUpMessage ?? "",
              surveyMessage: profile?.surveyMessage ?? "",
              fileMessage: profile?.fileMessage ?? "",
              canHandOff: profile?.canHandOff ?? true,
              handoffAssignee: profile?.handoffAssignee ?? ""
            }}
          >
            <Hidden name="intent" value="profile" />
            <Hidden name="accountId" value={editing} />
            <VStack spacing={4}>
              <FormGroup title={t`Conversation`}>
                <TextArea
                  name="instructions"
                  label={t`Who the agent is and what it helps with`}
                />
                <TextArea
                  name="consentMessage"
                  label={t`Privacy notice, sent once`}
                />
                <TextArea
                  name="fallbackMessage"
                  label={t`When a reply is not allowed`}
                />
                <TextArea
                  name="errorMessage"
                  label={t`When it could not answer`}
                />
                <TextArea
                  name="optOutMessage"
                  label={t`When the customer opts out`}
                />
              </FormGroup>
              <FormGroup title={t`Hand over to a person`}>
                <Boolean
                  name="canHandOff"
                  label={t`Can hand over to a person`}
                />
                <Employee
                  name="handoffAssignee"
                  type="assignee"
                  label={t`Who receives the chat`}
                />
                <TextArea
                  name="confirmHandoffMessage"
                  label={t`Question before it hands over (empty: it does not ask)`}
                />
                <TextArea
                  name="handoffMessage"
                  label={t`When it hands over to a person`}
                />
                <TextArea
                  name="outOfHoursMessage"
                  label={t`When it hands over out of hours`}
                />
                <TextArea
                  name="resumeMessage"
                  label={t`When it takes back an unattended chat`}
                />
              </FormGroup>
              <FormGroup title={t`Menu, reminder and survey`}>
                <TextArea name="menuMessage" label={t`Text above the menu`} />
                <Input name="menuLabel" label={t`Name of the menu button`} />
                <TextArea
                  name="nextStepMessage"
                  label={t`Text above the buttons after a reply`}
                />
                <TextArea
                  name="linkFollowUpMessage"
                  label={t`Reminder when the customer says nothing after a link (empty: none)`}
                />
                <TextArea
                  name="fileMessage"
                  label={t`Text above the buttons when the customer sends a file (empty: no buttons)`}
                />
                <TextArea
                  name="surveyMessage"
                  label={t`Survey question when the ticket closes (empty: no survey)`}
                />
              </FormGroup>
              <HStack>
                <Submit>{t`Save`}</Submit>
                <Button variant="solid" onClick={() => setEditing(null)}>
                  {t`Cancel`}
                </Button>
              </HStack>
            </VStack>
          </ValidatedForm>
        )}
      </CardContent>
    </Card>
  );
}

function OptionsCard({
  accounts,
  options
}: {
  accounts: InboxAccount[];
  options: InboxAgentOption[];
}) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const canEdit = permissions.has({ "inbox.settings": "Edit" });
  const canDelete = permissions.has({ "inbox.settings": "Full" });
  const [editing, setEditing] = useState<{
    accountId: string;
    id: string | null;
  } | null>(null);
  const current = options.find((o) => o.id === editing?.id);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t`Menu`}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {accounts.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {t`Add a chat account first.`}
          </p>
        )}
        {accounts.map((a) => (
          <div key={a.id} className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-medium">{a.label}</span>
              {canEdit && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setEditing({ accountId: a.id, id: null })}
                >
                  {t`Add option`}
                </Button>
              )}
            </div>
            <ul className="divide-y">
              {options
                .filter((o) => o.accountId === a.id)
                .map((o) => (
                  <li
                    key={o.id}
                    className="flex items-center justify-between gap-2 py-2 text-sm"
                  >
                    <span className="truncate">{o.title}</span>
                    <span className="flex items-center gap-2">
                      {o.isQuickReply && (
                        <Badge variant="secondary">{t`Button`}</Badge>
                      )}
                      {!o.active && (
                        <Badge variant="yellow">{t`Inactive`}</Badge>
                      )}
                      {canEdit && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            setEditing({ accountId: a.id, id: o.id })
                          }
                        >
                          {t`Edit`}
                        </Button>
                      )}
                      {canDelete && (
                        <RowAction
                          action={path.to.inboxSettingsAgent}
                          fields={{ intent: "deleteOption", id: o.id }}
                          label={t`Delete`}
                          variant="destructive"
                        />
                      )}
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        ))}
        {canEdit && editing !== null && (
          <ValidatedForm
            key={`${editing.accountId}:${editing.id ?? "new"}`}
            validator={agentOptionForm}
            method="post"
            action={path.to.inboxSettingsAgent}
            defaultValues={{
              intent: "option",
              id: current?.id,
              accountId: editing.accountId,
              title: current?.title ?? "",
              description: current?.description ?? "",
              answer: current?.answer ?? "",
              url: current?.url ?? "",
              instructions: current?.instructions ?? "",
              isQuickReply: current?.isQuickReply ?? false,
              isFileReply: current?.isFileReply ?? false,
              sortOrder: current?.sortOrder ?? 0,
              active: current?.active ?? true
            }}
          >
            <Hidden name="intent" value="option" />
            <Hidden name="id" value={current?.id ?? ""} />
            <Hidden name="accountId" value={editing.accountId} />
            <VStack spacing={4}>
              <Input name="title" label={t`Title`} />
              <Input name="description" label={t`Description`} />
              <TextArea
                name="answer"
                label={t`Answer, sent word for word (empty: the agent writes it)`}
              />
              <Input name="url" label={t`Link it opens`} />
              <TextArea
                name="instructions"
                label={t`What the agent should do when it is chosen`}
              />
              <Boolean
                name="isQuickReply"
                label={t`Offer it as a button after each reply`}
              />
              <Boolean
                name="isFileReply"
                label={t`Offer it as a button when the customer sends a file`}
              />
              <NumberInput
                name="sortOrder"
                label={t({ message: "Order", context: "inbox sort" })}
                minValue={0}
              />
              <Boolean name="active" label={t`Active`} />
              <HStack>
                <Submit>{t`Save`}</Submit>
                <Button variant="solid" onClick={() => setEditing(null)}>
                  {t`Cancel`}
                </Button>
              </HStack>
            </VStack>
          </ValidatedForm>
        )}
      </CardContent>
    </Card>
  );
}

function KnowledgeCard({ knowledge }: { knowledge: InboxKnowledge[] }) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const canEdit = permissions.has({ "inbox.settings": "Edit" });
  const canDelete = permissions.has({ "inbox.settings": "Full" });
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const current = knowledge.find((k) => k.id === editing);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t`Approved answers`}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="divide-y">
          {knowledge.map((k) => (
            <li
              key={k.id}
              className="flex items-center justify-between gap-2 py-2 text-sm"
            >
              <span className="truncate">{k.title}</span>
              <span className="flex items-center gap-2">
                {!k.active && <Badge variant="yellow">{t`Inactive`}</Badge>}
                {canEdit && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setEditing(k.id)}
                  >
                    {t`Edit`}
                  </Button>
                )}
                {canDelete && (
                  <RowAction
                    action={path.to.inboxSettingsAgent}
                    fields={{ intent: "deleteKnowledge", id: k.id }}
                    label={t`Delete`}
                    variant="destructive"
                  />
                )}
              </span>
            </li>
          ))}
        </ul>
        {canEdit && editing === null && (
          <Button onClick={() => setEditing("new")}>{t`Add answer`}</Button>
        )}
        {canEdit && editing !== null && (
          <ValidatedForm
            key={editing}
            validator={knowledgeForm}
            method="post"
            action={path.to.inboxSettingsAgent}
            defaultValues={{
              intent: "knowledge",
              id: current?.id,
              title: current?.title ?? "",
              body: current?.body ?? "",
              source: current?.source ?? "",
              active: current?.active ?? true
            }}
          >
            <Hidden name="intent" value="knowledge" />
            <Hidden name="id" value={current?.id ?? ""} />
            <VStack spacing={4}>
              <Input name="title" label={t`Title`} />
              <TextArea name="body" label={t`Answer`} />
              <Input name="source" label={t`Source`} />
              <Boolean name="active" label={t`Active`} />
              <HStack>
                <Submit>{t`Save`}</Submit>
                <Button variant="solid" onClick={() => setEditing(null)}>
                  {t`Cancel`}
                </Button>
              </HStack>
            </VStack>
          </ValidatedForm>
        )}
      </CardContent>
    </Card>
  );
}
