import { SheetLibraryStore } from "../characters/sheet-library.ts";
import type { DndSheetBinding } from "./sheet-client.ts";

export class DndSheetBindingStore extends SheetLibraryStore<DndSheetBinding> {
  constructor(token: string, applicationId: string) {
    super(token, applicationId, "dnd", (binding, userId) => Boolean(binding && binding.discordUserId === userId
      && typeof binding.spreadsheetId === "string" && typeof binding.sourceUrl === "string" && typeof binding.syncedAt === "string"
      && typeof binding.character?.name === "string" && Array.isArray(binding.character.fields)));
  }
}
