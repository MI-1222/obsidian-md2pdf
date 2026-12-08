import { normalizePath, TFile, type Vault } from "obsidian";
import type { VaultFileSource } from "../compiler/vault-resources";

/**
 * Obsidian の Vault を、書き出しの前の読み込み手段にする。
 * Vault に登録されたファイルだけを読む。名前が `.` で始まるファイルとフォルダは読まない。
 * `.obsidian/` のプラグインの設定には、API キーが含まれるためである。
 *
 * @param vault - 読み込み元の Vault。
 * @returns Vault のファイルを読む手段。
 */
export function createVaultFileSource(vault: Vault): VaultFileSource {
  return {
    async readText(path) {
      /** Obsidian の表記にそろえたパス。 */
      const normalized = normalizePath(path);
      if (normalized.split("/").some((segment) => segment.startsWith("."))) {
        return null;
      }
      /** パスにあるファイルまたはフォルダ。 */
      const file = vault.getAbstractFileByPath(normalized);
      return file instanceof TFile ? vault.read(file) : null;
    },
  };
}
