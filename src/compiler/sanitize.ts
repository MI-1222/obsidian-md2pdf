import DOMPurify, { type Config, type DOMPurify as Purifier } from "dompurify";

/**
 * ノートから作った HTML のサニタイズの設定。
 * ノートの表示に使う要素と属性が除かれないように、DOMPurify の既定の一部を緩める。
 */
const NOTE_HTML_CONFIG: Config = {
  // 文書の先頭の `<style>` が、解析で `<head>` へ移されて消えないようにする。
  FORCE_BODY: true,
  // 有効にすると、`title` や `location` など、`document` の持つ名前と同じ見出しの `id` が消える。
  SANITIZE_DOM: false,
  // `obsidian:` などのリンクを残す。`javascript:` などのスクリプトの URL は除かれる。
  ALLOW_UNKNOWN_PROTOCOLS: true,
  // MathJax の SVG 出力の要素と属性。
  ADD_TAGS: ["mjx-container"],
  ADD_ATTR: ["jax", "justify", "focusable"],
};

/** TikZ の SVG のサニタイズの設定。 */
const SVG_CONFIG: Config = {
  USE_PROFILES: { svg: true, svgFilters: true },
  // dvisvgm は文字の図形を `<use>` で参照する。参照先はフックで文書内に限る。
  ADD_TAGS: ["use"],
};

/** サニタイザー。初回の利用時に作る。 */
let sharedPurifier: Purifier | undefined;

/**
 * `sharedPurifier` を取得する。
 * Mermaid が追加するフックと混ざらないように、専用のインスタンスを使う。
 *
 * @returns サニタイザー。
 * @throws DOM が無く、サニタイズできない環境の場合。
 */
function getPurifier(): Purifier {
  if (!sharedPurifier) {
    const purifier = DOMPurify(window);
    // 対応していない環境の `sanitize` は入力をそのまま返すため、失敗として扱う。
    if (!purifier.isSupported) {
      throw new Error("ノート内のスクリプトを除去できない環境のため、変換を中止しました。");
    }
    purifier.addHook("uponSanitizeAttribute", (node, data) => {
      if (
        node.nodeName === "use" &&
        (data.attrName === "href" || data.attrName === "xlink:href") &&
        !data.attrValue.startsWith("#")
      ) {
        data.keepAttr = false;
      }
    });
    sharedPurifier = purifier;
  }
  return sharedPurifier;
}

/**
 * ノートから作った HTML から、スクリプトにつながる内容を除く。
 *
 * `<script>`、`on*` 属性、`javascript:` の URL を除く。このほか、`<iframe>`、`<object>`、
 * `<meta>`、`<link>`、独自の名前のタグ (中の文字は残る)、`target` 属性、HTML のコメント、
 * 直接書いた SVG の `<use>` と `<foreignObject>`、値に `-->` などを含む属性も除く。
 * 戻り値は解析し直した HTML のため、除く内容が無くても入力と表記が異なることがある。
 *
 * @param html - サニタイズする HTML の断片。
 * @returns サニタイズした HTML の断片。
 */
export function sanitizeNoteHtml(html: string): string {
  return getPurifier().sanitize(html, NOTE_HTML_CONFIG);
}

/**
 * TikZ の描画で得た SVG から、スクリプトにつながる内容を除く。
 *
 * TeX のソースはノートから来るため、SVG には任意の内容が含まれうる。
 * SVG 以外の要素と、`<use>` の文書外への参照も除く。
 *
 * @param svg - サニタイズする SVG の文字列。
 * @returns サニタイズした SVG の文字列。
 */
export function sanitizeSvg(svg: string): string {
  return getPurifier().sanitize(svg, SVG_CONFIG);
}
