import { arrayBufferToBase64, normalizePath, TFile, type App } from "obsidian";
import type { VaultFileSource } from "../compiler/vault-resources";

/** 埋め込む画像の拡張子と MIME タイプ。 */
const IMAGE_TYPES = new Map([
  ["avif", "image/avif"],
  ["bmp", "image/bmp"],
  ["gif", "image/gif"],
  ["jpeg", "image/jpeg"],
  ["jpg", "image/jpeg"],
  ["png", "image/png"],
  ["svg", "image/svg+xml"],
  ["webp", "image/webp"],
]);

/** 名前が `.` で始まるファイルかフォルダを含むパスかを調べる。 */
function isHiddenPath(path: string): boolean {
  return path.split("/").some((segment) => segment.startsWith("."));
}

/**
 * Obsidian の Vault を、書き出しの前の読み込み手段にする。
 * Vault に登録されたファイルだけを読む。名前が `.` で始まるファイルとフォルダは読まない。
 * `.obsidian/` のプラグインの設定には、API キーが含まれるためである。
 *
 * 画像は、Obsidian のリンクと同じ検索で探し、見つからなければ解決したパスで探す。
 * 画像の拡張子を持つファイルだけを読み、data URL にする。
 *
 * @param app - 読み込み元の Vault と、リンクの検索を持つ App。
 * @param notePath - 書き出すノートの、Vault のルートからのパス。画像の検索の基準にする。
 * @returns Vault のファイルを読む手段。
 */
export function createVaultFileSource(
  app: Pick<App, "vault" | "metadataCache">,
  notePath: string
): VaultFileSource {
  const { vault, metadataCache } = app;

  return {
    async readText(path) {
      /** Obsidian の表記にそろえたパス。 */
      const normalized = normalizePath(path);
      if (isHiddenPath(normalized)) {
        return null;
      }
      /** パスにあるファイルまたはフォルダ。 */
      const file = vault.getAbstractFileByPath(normalized);
      return file instanceof TFile ? vault.read(file) : null;
    },

    async readImage(path, linkpath) {
      /** Obsidian の表記にそろえたパス。 */
      const normalized = normalizePath(path);
      if (isHiddenPath(normalized)) {
        return null;
      }
      /** 参照が指すファイルまたはフォルダ。 */
      const file =
        metadataCache.getFirstLinkpathDest(linkpath, notePath) ??
        vault.getAbstractFileByPath(normalized);
      if (!(file instanceof TFile) || isHiddenPath(file.path)) {
        return null;
      }
      /** 拡張子に対応する MIME タイプ。画像でなければ `undefined`。 */
      const type = IMAGE_TYPES.get(file.extension.toLowerCase());
      if (!type) {
        return null;
      }
      return `data:${type};base64,${arrayBufferToBase64(await vault.readBinary(file))}`;
    },
  };
}
