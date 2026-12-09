import { deepClone, deepMerge, isPlainObject, type DeepReadonly } from "../utils/object";
import { DEFAULT_SETTINGS } from "./defaults";
import {
  HIGHLIGHT_THEMES,
  MARKDOWN_THEMES,
  PDF_ORIENTATIONS,
  PDF_PAPER_FORMATS,
  type Md2PdfSettings,
} from "./types";

/**
 * 値を既定値の形に合わせる。
 *
 * - 既定値がオブジェクトの場合は、キーごとに再帰して合わせる。値がオブジェクトでなければ既定値の複製になる。
 * - 既定値がプリミティブ値の場合は、型が合う有限の値だけを採用する。
 *
 * @param value - 合わせる値。
 * @param fallback - 形の基準で、戻し先でもある既定値。
 * @returns 新しいオブジェクト (または採用したプリミティブ値)。
 */
function conformToShape(value: unknown, fallback: unknown): unknown {
  if (isPlainObject(fallback)) {
    const source = isPlainObject(value) ? value : {};
    const result = deepClone(source);
    for (const [key, fallbackChild] of Object.entries(fallback)) {
      result[key] = conformToShape(source[key], fallbackChild);
    }
    return result;
  }
  const isSameType = typeof value === typeof fallback;
  const isFinite = typeof value !== "number" || Number.isFinite(value);
  return isSameType && isFinite ? value : fallback;
}

/**
 * 一覧に含まれる値だけを採用する。
 *
 * @template T - 許可する値の型。
 * @param value - 検証する値。
 * @param allowed - 許可する値の一覧。
 * @param fallback - 一覧に無い場合の戻し先。
 * @returns 一覧に含まれる値、または既定値。
 */
function pickAllowed<T extends string>(value: T, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value) ? value : fallback;
}

/**
 * 読み込んだ設定の値を検証し、不正な値を既定値に戻す。
 *
 * - 既定値と型が合わない値 (オブジェクトの欠落、`null`、文字列の代わりの数値など) は既定値に戻す。
 * - 数値は有限であることを求める。`tikz.timeoutMs` は正の値に限る (範囲への丸めは送信時に行う)。
 * - 列挙型 (`pdf.format`、`pdf.orientation`、`style.theme`、`style.highlightTheme`) は、一覧に無い値を既定値に戻す。
 * - 既定値に無いキーは、そのまま残す。
 *
 * @param settings - 検証する設定 (既定値とのマージ後のもの)。
 * @param defaults - 不正な値の戻し先とする既定値。
 * @returns 検証済みの新しい設定。引数のオブジェクトとは共有しない。
 */
export function sanitizeSettings(
  settings: unknown,
  defaults: DeepReadonly<Md2PdfSettings>
): Md2PdfSettings {
  const result = conformToShape(settings, defaults) as Md2PdfSettings;

  result.pdf.format = pickAllowed(result.pdf.format, PDF_PAPER_FORMATS, defaults.pdf.format);
  result.pdf.orientation = pickAllowed(
    result.pdf.orientation,
    PDF_ORIENTATIONS,
    defaults.pdf.orientation
  );
  result.style.theme = pickAllowed(result.style.theme, MARKDOWN_THEMES, defaults.style.theme);
  result.style.highlightTheme = pickAllowed(
    result.style.highlightTheme,
    HIGHLIGHT_THEMES,
    defaults.style.highlightTheme
  );
  if (!(result.tikz.timeoutMs > 0)) {
    result.tikz.timeoutMs = defaults.tikz.timeoutMs;
  }

  return result;
}

/**
 * 保存データから、検証済みで既定値と共有しない設定を作る。
 *
 * @param loaded - `loadData()` の結果 (未保存なら `null`)。
 * @returns 既定値で補い、検証した設定。
 */
export function resolveSettings(loaded: unknown): Md2PdfSettings {
  return sanitizeSettings(deepMerge<Md2PdfSettings>(DEFAULT_SETTINGS, loaded), DEFAULT_SETTINGS);
}
