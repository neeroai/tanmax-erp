// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createSuggestionItems } from "@carbon/tiptap";
import type { EditorView } from "@tiptap/pm/view";
import {
  LuHeading1,
  LuHeading2,
  LuHeading3,
  LuImage,
  LuList,
  LuListOrdered,
  LuSquareCheck,
  LuText
} from "react-icons/lu";

type SuggestionLabel = { title: string; description: string };

/** Translated copy for each slash-menu item, built by the caller with Lingui. */
export type SuggestionLabels = Record<
  | "text"
  | "todo"
  | "heading1"
  | "heading2"
  | "heading3"
  | "bulletList"
  | "numberedList"
  | "image",
  SuggestionLabel
>;

export const getSuggestionItems = (
  uploadFn: (file: File, view: EditorView, pos: number) => void,
  labels: SuggestionLabels
) => {
  return createSuggestionItems([
    {
      title: labels.text.title,
      description: labels.text.description,
      searchTerms: ["p", "paragraph"],
      icon: <LuText size={18} />,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .toggleNode("paragraph", "paragraph")
          .run();
      }
    },
    {
      title: labels.todo.title,
      description: labels.todo.description,
      searchTerms: ["todo", "task", "list", "check", "checkbox"],
      icon: <LuSquareCheck size={18} />,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).toggleTaskList().run();
      }
    },
    {
      title: labels.heading1.title,
      description: labels.heading1.description,
      searchTerms: ["title", "big", "large"],
      icon: <LuHeading1 size={18} />,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .setNode("heading", { level: 1 })
          .run();
      }
    },
    {
      title: labels.heading2.title,
      description: labels.heading2.description,
      searchTerms: ["subtitle", "medium"],
      icon: <LuHeading2 size={18} />,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .setNode("heading", { level: 2 })
          .run();
      }
    },
    {
      title: labels.heading3.title,
      description: labels.heading3.description,
      searchTerms: ["subtitle", "small"],
      icon: <LuHeading3 size={18} />,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .setNode("heading", { level: 3 })
          .run();
      }
    },
    {
      title: labels.bulletList.title,
      description: labels.bulletList.description,
      searchTerms: ["unordered", "point"],
      icon: <LuList size={18} />,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).toggleBulletList().run();
      }
    },
    {
      title: labels.numberedList.title,
      description: labels.numberedList.description,
      searchTerms: ["ordered"],
      icon: <LuListOrdered size={18} />,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).toggleOrderedList().run();
      }
    },
    // {
    //   title: "Code",
    //   description: "Capture a code snippet.",
    //   searchTerms: ["codeblock"],
    //   icon: <LuCode size={18} />,
    //   command: ({ editor, range }) =>
    //     editor.chain().focus().deleteRange(range).toggleCodeBlock().run(),
    // },
    {
      title: labels.image.title,
      description: labels.image.description,
      searchTerms: ["photo", "picture", "media"],
      icon: <LuImage size={18} />,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).run();
        // upload image
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "image/*";
        input.onchange = async () => {
          if (input.files?.length) {
            const file = input.files[0]!;
            const pos = editor.view.state.selection.from;
            uploadFn(file, editor.view, pos);
          }
        };
        input.click();
      }
    }
  ]);
};
