// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useLingui } from "@lingui/react/macro";
import { LuStrikethrough } from "react-icons/lu";
import type { EditorComponent } from "../types";
import ToolbarButton from "./ToolbarButton";

const Strike: EditorComponent = ({ editor }) => {
  const { t } = useLingui();
  return (
    <ToolbarButton
      label={t`Strike`}
      onClick={() => editor.chain().focus().toggleStrike().run()}
      isActive={editor.isActive("strike")}
      icon={<LuStrikethrough />}
      disabled={!editor.isEditable}
    />
  );
};

export default Strike;
