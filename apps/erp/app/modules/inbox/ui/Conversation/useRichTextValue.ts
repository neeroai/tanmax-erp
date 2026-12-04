// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { useRichText } from "@carbon/react/RichText";
import { useEffect, useState } from "react";

/** The plain text of an editor, kept in step with every edit, so a button can tell whether anything was written. */
export function useRichTextValue(editor: ReturnType<typeof useRichText>) {
  const [text, setText] = useState("");
  useEffect(() => {
    if (!editor) return;
    const sync = () => setText(editor.getText());
    editor.on("update", sync);
    return () => {
      editor.off("update", sync);
    };
  }, [editor]);
  return text;
}
