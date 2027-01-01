// These extensions augment Tiptap commands in word-schema.mjs. The browser
// build must also type-check when the optional Node conversion tools are absent.
import "@tiptap/starter-kit";
import "@tiptap/extension-image";
import "@tiptap/extension-text-align";
import "@tiptap/extension-table";
import "@tiptap/extension-text-style";
import type { Extensions } from "@tiptap/core";
export const wordExtensions: Extensions;
