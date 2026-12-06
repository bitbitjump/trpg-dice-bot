import { SheetLibraryStore, sheetCardId } from "../characters/sheet-library.ts";
import type { CocSheetBinding } from "./sheet-client.ts";

export class CocSheetBindingStore extends SheetLibraryStore<CocSheetBinding> {
  override async get(userId: string, scope?: string): Promise<CocSheetBinding | undefined> {
    const binding = await super.get(userId, scope);
    if (!binding || !scope) return binding;
    const san = await this.getSan(userId, scope, sheetCardId(binding));
    if (san !== undefined) {
      (binding.character.summary ??= {}).san = san;
      for (const field of binding.character.values) if (/^(?:san|理智|理智值)$/iu.test(field.name.normalize("NFKC").trim())) field.value = san;
    }
    return binding;
  }
  constructor(token: string, applicationId: string) {
    super(token, applicationId, "coc", (binding, userId) => Boolean(binding && binding.discordUserId === userId
      && typeof binding.spreadsheetId === "string" && typeof binding.sourceUrl === "string" && typeof binding.syncedAt === "string"
      && typeof binding.character?.name === "string" && Array.isArray(binding.character.values)));
  }
}
