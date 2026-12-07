import { mathjax } from "mathjax-full/js/mathjax.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import { SVG } from "mathjax-full/js/output/svg.js";
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";
import type { LiteElement } from "mathjax-full/js/adaptors/lite/Element.js";

// TeX の拡張は、読み込むだけで MathJax に登録される。`TEX_PACKAGES` と対応させる。
import "mathjax-full/js/input/tex/base/BaseConfiguration.js";
import "mathjax-full/js/input/tex/ams/AmsConfiguration.js";
import "mathjax-full/js/input/tex/amscd/AmsCdConfiguration.js";
import "mathjax-full/js/input/tex/bbox/BboxConfiguration.js";
import "mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js";
import "mathjax-full/js/input/tex/braket/BraketConfiguration.js";
import "mathjax-full/js/input/tex/bussproofs/BussproofsConfiguration.js";
import "mathjax-full/js/input/tex/cancel/CancelConfiguration.js";
import "mathjax-full/js/input/tex/cases/CasesConfiguration.js";
import "mathjax-full/js/input/tex/centernot/CenternotConfiguration.js";
import "mathjax-full/js/input/tex/color/ColorConfiguration.js";
import "mathjax-full/js/input/tex/colortbl/ColortblConfiguration.js";
import "mathjax-full/js/input/tex/configmacros/ConfigMacrosConfiguration.js";
import "mathjax-full/js/input/tex/empheq/EmpheqConfiguration.js";
import "mathjax-full/js/input/tex/enclose/EncloseConfiguration.js";
import "mathjax-full/js/input/tex/extpfeil/ExtpfeilConfiguration.js";
import "mathjax-full/js/input/tex/gensymb/GensymbConfiguration.js";
import "mathjax-full/js/input/tex/html/HtmlConfiguration.js";
import "mathjax-full/js/input/tex/mathtools/MathtoolsConfiguration.js";
import "mathjax-full/js/input/tex/mhchem/MhchemConfiguration.js";
import "mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js";
import "mathjax-full/js/input/tex/noundefined/NoUndefinedConfiguration.js";
import "mathjax-full/js/input/tex/tagformat/TagFormatConfiguration.js";
import "mathjax-full/js/input/tex/textcomp/TextcompConfiguration.js";
import "mathjax-full/js/input/tex/textmacros/TextMacrosConfiguration.js";
import "mathjax-full/js/input/tex/unicode/UnicodeConfiguration.js";
import "mathjax-full/js/input/tex/upgreek/UpgreekConfiguration.js";
import "mathjax-full/js/input/tex/verb/VerbConfiguration.js";

/**
 * 有効にする TeX の拡張。
 *
 * 一括読み込みの `AllPackages.js` は、Obsidian 本体が持つ `MathJax` の読み込み機構を
 * 書き換えるため使わない。`noerrors` は、失敗を呼び出し元で扱うために含めない。
 * 対話操作の `action` は、DOM の代替では描画に失敗し、PDF では操作もできないため含めない。
 */
const TEX_PACKAGES = [
  "base",
  "ams",
  "amscd",
  "bbox",
  "boldsymbol",
  "braket",
  "bussproofs",
  "cancel",
  "cases",
  "centernot",
  "color",
  "colortbl",
  "configmacros",
  "empheq",
  "enclose",
  "extpfeil",
  "gensymb",
  "html",
  "mathtools",
  "mhchem",
  "newcommand",
  "noundefined",
  "tagformat",
  "textcomp",
  "textmacros",
  "unicode",
  "upgreek",
  "verb",
];

/**
 * TeX の数式を HTML 文字列にする関数。
 *
 * `\newcommand` で定義した命令と `\label` は、同じ関数の呼び出しの間で引き継ぐ。
 *
 * @param tex - 区切り記号を除いた TeX の文字列。
 * @param display - 別行立ての数式の場合は `true`。
 * @returns SVG を含む HTML 文字列。描画に失敗した場合はエラー表示の HTML 文字列。
 */
export type MathRenderer = (tex: string, display: boolean) => string;

/** DOM の無い環境でも動く、MathJax の DOM の代替。初回の利用時に作る。 */
let sharedAdaptor: ReturnType<typeof liteAdaptor> | undefined;

/** `sharedAdaptor` を取得する。初回は MathJax への登録も行う。 */
function getAdaptor(): ReturnType<typeof liteAdaptor> {
  if (!sharedAdaptor) {
    sharedAdaptor = liteAdaptor();
    RegisterHTMLHandler(sharedAdaptor);
  }
  return sharedAdaptor;
}

/** 状態を共有しない、MathJax の変換器の一式を作る。 */
function createMathDocument() {
  /** DOM の代替。 */
  const adaptor = getAdaptor();
  /** SVG の出力器。図形を数式ごとに持たせ、数式の間の参照を作らない。 */
  const output = new SVG({ fontCache: "none" });
  /** 変換器。 */
  const document = mathjax.document("", {
    InputJax: new TeX({
      packages: TEX_PACKAGES,
      formatError: (_jax: unknown, error: unknown) => {
        throw error;
      },
    }),
    OutputJax: output,
  });
  return { adaptor, output, document };
}

/**
 * HTML 特殊文字をエスケープする。
 *
 * @param text - エスケープ対象の文字列。
 * @returns エスケープされた文字列。
 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/**
 * 描画に失敗した数式を、TeX の文字列とエラーの内容を示す HTML にする。
 *
 * @param tex - 区切り記号を除いた TeX の文字列。
 * @param display - 別行立ての数式の場合は `true`。
 * @param message - エラーの内容。
 * @returns エラー表示の HTML 文字列。
 */
function renderMathError(tex: string, display: boolean, message: string): string {
  /** エラーの内容の表示。 */
  const log = `Math Error: ${escapeHtml(message)}`;
  if (display) {
    return `<div class="md2pdf-math-error"><div class="md2pdf-error-log">${log}</div><pre><code class="language-latex">$$\n${escapeHtml(tex.trimEnd())}\n$$</code></pre></div>`;
  }
  return `<span class="md2pdf-math-error"><code>$${escapeHtml(tex)}$</code> <span class="md2pdf-error-log">${log}</span></span>`;
}

/**
 * 数式の描画関数を作る。文書ごとに作り直すと、定義した命令が他の文書に残らない。
 *
 * @returns 描画関数。
 */
export function createMathRenderer(): MathRenderer {
  const { adaptor, document } = createMathDocument();

  return (tex, display) => {
    try {
      return adaptor.outerHTML(document.convert(tex, { display }) as LiteElement);
    } catch (error) {
      // MathJax の `TexError` は `Error` を継承しないため、`message` の有無で取り出す。
      const message = (error as { message?: string }).message ?? String(error);
      console.warn(`[obsidian-md2pdf] Math render error: ${message}`);
      return renderMathError(tex, display, message);
    }
  };
}

/** 生成済みの数式用の CSS。 */
let cachedStyleSheet: string | undefined;

/**
 * 描画した数式の配置に必要な CSS を取得する。
 *
 * @returns MathJax の SVG 出力用の CSS 文字列。
 */
export function getMathStyleSheet(): string {
  if (cachedStyleSheet === undefined) {
    const { adaptor, output, document } = createMathDocument();
    cachedStyleSheet = adaptor.textContent(output.styleSheet(document) as LiteElement);
  }
  return cachedStyleSheet;
}
