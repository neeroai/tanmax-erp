// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useLingui } from "@lingui/react/macro";
import { LuMinus } from "react-icons/lu";
import type { EditorComponent } from "../types";
import ToolbarButton from "./ToolbarButton";

const HorizontalRule: EditorComponent = ({ editor }) => {
  const { t } = useLingui();
  return (
    <ToolbarButton
      label={t`Horizontal rule`}
      onClick={() => editor.chain().focus().setHorizontalRule().run()}
      icon={<LuMinus />}
      disabled={!editor.isEditable}
    />
  );
};

export default HorizontalRule;
