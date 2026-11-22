import { SheetLibraryStore } from "../characters/sheet-library.ts";
import type { CocSheetBinding } from "./sheet-client.ts";

export class CocSheetBindingStore extends SheetLibraryStore<CocSheetBinding> {
  constructor(token: string, applicationId: string) {
    super(token, applicationId, "coc", (binding, userId) => Boolean(binding && binding.discordUserId === userId
      && typeof binding.spreadsheetId === "string" && typeof binding.sourceUrl === "string" && typeof binding.syncedAt === "string"
      && typeof binding.character?.name === "string" && Array.isArray(binding.character.values)));
  }
}
