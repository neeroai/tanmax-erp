// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useLingui } from "@lingui/react/macro";
import { LuCodeXml } from "react-icons/lu";
import type { EditorComponent } from "../types";
import ToolbarButton from "./ToolbarButton";

const CodeBlock: EditorComponent = ({ editor }) => {
  const { t } = useLingui();
  return (
    <ToolbarButton
      label={t`Codeblock`}
      onClick={() => editor.chain().focus().toggleCodeBlock().run()}
      isActive={editor.isActive("codeBlock")}
      icon={<LuCodeXml />}
      disabled={!editor.isEditable}
    />
  );
};

export default CodeBlock;
