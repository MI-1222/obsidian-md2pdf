import { normalizePath, requireApiVersion, type App } from "obsidian";
import { resolveUniquePath, PdfNotifier, type SavePdfOptions } from "./pdf-saver";
import type { PdfLayoutSettings, PdfMarginSettings, PdfPaperFormat } from "../settings/types";

/** ネイティブの PDF 出力を使える、モバイル版 Obsidian の最小の版。 */
const MIN_NATIVE_PDF_VERSION = "1.15.0";

/** HTML の中のスクリプトとイベント属性の実行を禁じる指定。 */
const NO_SCRIPT_POLICY = `<meta http-equiv="Content-Security-Policy" content="script-src 'none'">`;

/** モバイルの PDF 出力オプション。 */
export interface MobilePdfOptions {
  /** PDF の題名。共有の画面に出るファイル名になる。 */
  title: string;
  /** PDF レイアウト設定。反映するのは、用紙、向き、余白の有無である。 */
  layoutSettings?: Partial<PdfLayoutSettings>;
}

/** ネイティブの `printToPdf` に渡す引数。 */
interface NativePrintToPdfOptions {
  title: string;
  pageSize: PdfPaperFormat;
  landscape: boolean;
  /** 余白の種類。0 は既定、1 は余白なし。 */
  marginsType: 0 | 1;
  html: string;
  baseUrl: string;
}

/**
 * Obsidian のモバイル版が内部で使う Capacitor のブリッジ。
 * 公開 API ではないため、Obsidian の更新で変わりうる。
 */
interface CapacitorWindow {
  Capacitor?: {
    Plugins?: {
      App?: {
        printToPdf(options: NativePrintToPdfOptions): Promise<void>;
      };
    };
  };
}

/** 値が 0 の長さ (`0`、`0mm`、`-0.0em`、`0%` など) かどうかを判定する。 */
function isZeroLength(value: string): boolean {
  return /^\s*[+-]?(?:0+(?:\.0*)?|\.0+)\s*(?:mm|cm|q|in|px|pt|pc|em|rem|ex|ch|%)?\s*$/i.test(value);
}

/**
 * 余白の設定をネイティブの `marginsType` に変換する。
 * ネイティブの余白は任意の長さを指定できないため、四方とも 0 の場合だけ余白なしにする。
 */
function toMarginsType(margin: PdfMarginSettings | undefined): 0 | 1 {
  if (!margin) {
    return 0;
  }
  return [margin.top, margin.right, margin.bottom, margin.left].every(isZeroLength) ? 1 : 0;
}

/**
 * HTML 文書の `head` の先頭に、スクリプトを禁じる指定を足す。
 * ネイティブの描画はアプリと同じオリジンでスクリプトを実行するため、
 * サニタイズの漏れがあっても動かないようにする。
 *
 * @throws 文書の先頭が `<html>`、`<head>` の並び (前の `<!DOCTYPE>` は任意) でない場合。
 * コメントや本文の中の `<head>` には足さない。
 */
function disallowScripts(htmlContent: string): string {
  const documentStart = /^\s*(?:<!doctype[^>]*>\s*)?<html(?:\s[^>]*)?>\s*<head(?:\s[^>]*)?>/i;
  if (!documentStart.test(htmlContent)) {
    throw new Error("スクリプトを禁止できないため、PDF の書き出しを中止しました。");
  }
  return htmlContent.replace(documentStart, (start) => `${start}${NO_SCRIPT_POLICY}`);
}

/**
 * モバイル環境で、Obsidian のネイティブの PDF 出力に HTML を渡す。
 * PDF の保存先や共有先は、表示される画面で利用者が選ぶ。
 * 渡す HTML には、スクリプトの実行を禁じる CSP を足す。
 *
 * @param htmlContent - 出力対象の完全な HTML 文字列。
 * @param options - モバイルの PDF 出力オプション。
 * @returns ネイティブの呼び出しの完了プロミス。利用者が共有先を選ぶ前に解決しうる。
 * @throws Obsidian が 1.15.0 より古い場合、ネイティブの機能が見つからない場合、
 * HTML の先頭に `head` が無い場合、呼び出しに失敗した場合。
 */
export async function printMobileDocument(
  htmlContent: string,
  options: MobilePdfOptions
): Promise<void> {
  if (!requireApiVersion(MIN_NATIVE_PDF_VERSION)) {
    throw new Error(
      `モバイルで PDF を書き出すには、Obsidian ${MIN_NATIVE_PDF_VERSION} 以上が必要です。`
    );
  }

  /**
   * ネイティブの `App` プラグイン。
   * 存在しないメソッド名にも関数を返すため、`typeof` では対応の有無を判定できない。
   */
  const nativeApp = (window as Window & CapacitorWindow).Capacitor?.Plugins?.App;
  if (!nativeApp) {
    throw new Error("この環境では、PDF の書き出し機能を呼び出せません。");
  }

  const layout = options.layoutSettings;
  await nativeApp.printToPdf({
    title: options.title,
    pageSize: layout?.format ?? "A4",
    landscape: layout?.orientation === "landscape",
    marginsType: toMarginsType(layout?.margin),
    html: disallowScripts(htmlContent),
    baseUrl: document.baseURI,
  });
}

/**
 * モバイル環境用に完全なスタンドアロン HTML ファイルを Vault 内へ保存する。
 *
 * @param app - Obsidian App インスタンス。
 * @param vaultRelativePath - Vault 内の保存先パス (拡張子 .html)。
 * @param htmlContent - 保存する HTML 文字列。
 * @param options - 保存オプション。
 * @returns 実際に保存された Vault 内相対パス。
 */
export async function saveMobileHtmlToVault(
  app: App,
  vaultRelativePath: string,
  htmlContent: string,
  options: SavePdfOptions = {}
): Promise<string> {
  /** DataAdapter インスタンス。 */
  const adapter = app.vault.adapter;
  /** 上書きフラグ。 */
  const overwrite = options.overwrite ?? false;
  /** 通知表示フラグ。 */
  const showNotice = options.showNotice ?? true;

  /** 解決後の保存先パス。 */
  let targetPath = normalizePath(vaultRelativePath);

  if (!overwrite) {
    targetPath = await resolveUniquePath(targetPath, async (p) => adapter.exists(p));
  }

  /** 親ディレクトリパス。 */
  const lastSlashIndex = targetPath.lastIndexOf("/");
  if (lastSlashIndex > 0) {
    /** ディレクトリパス。 */
    const parentDir = targetPath.slice(0, lastSlashIndex);
    /** ディレクトリ存在確認。 */
    const dirExists = await adapter.exists(parentDir);
    if (!dirExists) {
      await adapter.mkdir(parentDir);
    }
  }

  try {
    await adapter.write(targetPath, htmlContent);
    if (showNotice) {
      PdfNotifier.success(targetPath);
    }
    return targetPath;
  } catch (error) {
    if (showNotice) {
      PdfNotifier.error(error);
    }
    throw error;
  }
}
