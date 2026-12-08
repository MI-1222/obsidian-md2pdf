import { describe, it, expect } from "vitest";
import {
  BASE_PRINT_CSS,
  buildMermaidHeightRule,
  buildPageRule,
  buildPrintCss,
} from "../../src/styles/themes/print";
import { buildThemeCss, generateHtmlDocument } from "../../src/styles/css-builder";
import { DEFAULT_SETTINGS } from "../../src/settings/defaults";
import type { PdfLayoutSettings, PdfOrientation, PdfPaperFormat } from "../../src/settings/types";

describe("Print Styles & @page Rules", () => {
  describe("BASE_PRINT_CSS", () => {
    it("印刷時のカラー調整 (-webkit-print-color-adjust) が設定されている。", () => {
      expect(BASE_PRINT_CSS).toContain("-webkit-print-color-adjust: exact !important;");
      expect(BASE_PRINT_CSS).toContain("print-color-adjust: exact !important;");
    });

    it("改ページ制御ルール (break-after, break-inside, page-break-after) が含まれている。", () => {
      /** 見出し直後の改ページ回避。 */
      expect(BASE_PRINT_CSS).toContain("break-after: avoid-page !important;");
      expect(BASE_PRINT_CSS).toContain("page-break-after: avoid !important;");

      /** ブロック要素の途中改ページ回避。 */
      expect(BASE_PRINT_CSS).toContain("break-inside: avoid !important;");
      expect(BASE_PRINT_CSS).toContain("page-break-inside: avoid !important;");

      /** 改ページ指定クラス。 */
      expect(BASE_PRINT_CSS).toContain(".page-break");
      expect(BASE_PRINT_CSS).toContain(".page");
      expect(BASE_PRINT_CSS).toContain(".break-after-page");
      expect(BASE_PRINT_CSS).toContain("break-after: page !important;");
    });

    it("カスタムコンテナの途中と、題名の直後の改ページを避ける。", () => {
      expect(BASE_PRINT_CSS).toMatch(
        /\.md2pdf-container,[^{}]*\{\s*break-inside: avoid !important;/
      );
      expect(BASE_PRINT_CSS).toMatch(/\.md2pdf-container-title[^{}]*\{\s*break-after: avoid-page/);
    });

    it("Mermaid の SVG のインラインの max-width (本来の幅) を上書きしない。", () => {
      /** Mermaid の出力と同じ構造の要素。 */
      const container = document.createElement("div");
      container.className = "md2pdf-mermaid-container";
      container.innerHTML = '<svg width="100%" style="max-width: 87px;"></svg>';
      /** 対象の SVG 要素。 */
      const svg = container.querySelector("svg") as SVGSVGElement;

      /** テーマや画面用の規則も含む、書き出しに使う CSS を解析する要素。 */
      const style = document.createElement("style");
      style.textContent = buildThemeCss(DEFAULT_SETTINGS.style, DEFAULT_SETTINGS.pdf);
      document.head.appendChild(style);
      /** `@media print` 内を含む、すべてのスタイル規則。 */
      const rules = Array.from(style.sheet!.cssRules).flatMap((rule) =>
        "cssRules" in rule ? Array.from((rule as CSSMediaRule).cssRules) : [rule]
      ) as CSSStyleRule[];
      style.remove();

      /** 要素に当たり、max-width を `!important` で指定する規則のセレクター。 */
      const overriding = (element: Element) =>
        rules
          .filter(
            (rule) =>
              rule.style?.getPropertyPriority("max-width") === "important" &&
              // 擬似要素は `matches` で判定できないため、並びの中の残りで調べる。
              rule.selectorText
                ?.split(",")
                .some((part) => !part.includes("::") && element.matches(part.trim()))
          )
          .map((rule) => rule.selectorText);

      /** 同じ規則の対象に残した TikZ の SVG。検出が働くことの対照。 */
      const tikz = document.createElement("div");
      tikz.className = "md2pdf-tikz-container";
      tikz.innerHTML = "<svg></svg>";

      expect(overriding(tikz.querySelector("svg")!)).toHaveLength(1);
      expect(overriding(svg)).toEqual([]);
    });

    it("ダイアグラムと画像の紙面はみ出し防止 (max-width: 100%) が設定されている。", () => {
      expect(BASE_PRINT_CSS).toContain(".md2pdf-tikz-container svg");
      expect(BASE_PRINT_CSS).toContain(".md2pdf-plantuml-container img");
      expect(BASE_PRINT_CSS).toContain("max-width: 100% !important;");
      expect(BASE_PRINT_CSS).toContain("height: auto !important;");
    });

    it("印刷時の不要要素 (.no-print, button) が非表示に設定されている。", () => {
      expect(BASE_PRINT_CSS).toContain(".no-print");
      expect(BASE_PRINT_CSS).toContain("display: none !important;");
    });
  });

  describe("buildPageRule", () => {
    it("未指定時はデフォルト (A4, portrait, 15mm 余白) の @page ルールを生成する。", () => {
      /** 生成された `@page` ルール文字列。 */
      const rule = buildPageRule();

      expect(rule).toContain("@page {");
      expect(rule).toContain("size: A4 portrait;");
      expect(rule).toContain("margin: 15mm 15mm 15mm 15mm;");
    });

    it("カスタム用紙設定 (Letter, landscape, 各種余白) が反映される。", () => {
      /** カスタムレイアウト設定。 */
      const layout: Partial<PdfLayoutSettings> = {
        format: "Letter",
        orientation: "landscape",
        margin: {
          top: "20mm",
          right: "10mm",
          bottom: "25mm",
          left: "10mm",
        },
      };

      /** 生成された `@page` ルール文字列。 */
      const rule = buildPageRule(layout);

      expect(rule).toContain("size: Letter landscape;");
      expect(rule).toContain("margin: 20mm 10mm 25mm 10mm;");
    });
  });

  describe("buildPageRule の size", () => {
    /** 用紙ごとの CSS のキーワード。CSS に `Tabloid` は無く、同じ寸法は `ledger`。 */
    const keywords: Record<PdfPaperFormat, string> = {
      A4: "A4",
      A3: "A3",
      Letter: "Letter",
      Legal: "Legal",
      Tabloid: "ledger",
    };
    /** CSS の仕様にある用紙サイズのキーワードと向きの組。実装や上の表とは独立した判定の基準。 */
    const validSize =
      /size: (?:a5|a4|a3|b5|b4|jis-b5|jis-b4|letter|legal|ledger) (?:portrait|landscape);/i;
    /** すべての用紙と向きの組み合わせ。 */
    const cases = (Object.keys(keywords) as PdfPaperFormat[]).flatMap((format) =>
      (["portrait", "landscape"] as PdfOrientation[]).map((orientation) => ({
        format,
        orientation,
      }))
    );

    it.each(cases)(
      "$format $orientation は CSS で有効な指定になる。",
      ({ format, orientation }) => {
        /** 生成された `@page` ルール文字列。 */
        const rule = buildPageRule({ format, orientation });

        expect(rule).toMatch(validSize);
        expect(rule).toContain(`size: ${keywords[format]} ${orientation};`);
      }
    );
  });

  describe("buildPageRule の未知の用紙", () => {
    it("型に無い用紙は、例外を投げず設定値のまま出力する。", () => {
      expect(buildPageRule({ format: "B5" as PdfPaperFormat })).toContain("size: B5 portrait;");
    });
  });

  describe("buildMermaidHeightRule", () => {
    /** 上下左右が同じ余白の設定を作る。 */
    const uniform = (value: string) => ({ top: value, right: value, bottom: value, left: value });

    it.each<{ name: string; layout?: Partial<PdfLayoutSettings>; expected: string }>([
      { name: "未指定", layout: undefined, expected: "297mm - 15mm - 15mm" },
      {
        name: "A4 横向き",
        layout: { format: "A4", orientation: "landscape" },
        expected: "210mm - 15mm - 15mm",
      },
      { name: "A3 縦向き", layout: { format: "A3" }, expected: "420mm - 15mm - 15mm" },
      {
        name: "A3 横向き",
        layout: { format: "A3", orientation: "landscape" },
        expected: "297mm - 15mm - 15mm",
      },
      { name: "Letter 縦向き", layout: { format: "Letter" }, expected: "11in - 15mm - 15mm" },
      {
        name: "Letter 横向き",
        layout: { format: "Letter", orientation: "landscape" },
        expected: "8.5in - 15mm - 15mm",
      },
      { name: "Legal 縦向き", layout: { format: "Legal" }, expected: "14in - 15mm - 15mm" },
      { name: "Tabloid 縦向き", layout: { format: "Tabloid" }, expected: "17in - 15mm - 15mm" },
      {
        name: "Tabloid 横向き",
        layout: { format: "Tabloid", orientation: "landscape" },
        expected: "11in - 15mm - 15mm",
      },
      {
        name: "上下で異なる余白と単位",
        layout: { margin: { top: "2cm", right: "5mm", bottom: "1in", left: "5mm" } },
        expected: "297mm - 2cm - 1in",
      },
      {
        name: "単位の無い 0 の余白",
        layout: { margin: uniform("0") },
        expected: "297mm - 0mm - 0mm",
      },
      ...["0.0", "00", "-0", "+0", ".0"].map((zero) => ({
        name: `単位の無い ${zero} の余白`,
        layout: { margin: uniform(zero) },
        expected: "297mm - 0mm - 0mm",
      })),
      {
        name: "空白だけの余白",
        layout: { margin: uniform("  ") },
        expected: "297mm - 15mm - 15mm",
      },
      {
        name: "前後に空白のある余白",
        layout: { margin: uniform(" 10mm ") },
        expected: "297mm - 10mm - 10mm",
      },
      { name: "空の余白", layout: { margin: uniform("") }, expected: "297mm - 15mm - 15mm" },
      {
        name: "未知の用紙",
        layout: { format: "B5" as PdfLayoutSettings["format"] },
        expected: "297mm - 15mm - 15mm",
      },
    ])("$name では用紙の高さから余白と余裕を引く。", ({ layout, expected }) => {
      expect(buildMermaidHeightRule(layout)).toContain(`max-height: calc(${expected} - 45mm);`);
    });

    it("印刷時の Mermaid の SVG だけを対象にする。", () => {
      expect(buildMermaidHeightRule()).toMatch(
        /^@media print \{\s*\.md2pdf-mermaid-container svg \{\s*max-height: [^;]+;\s*\}\s*\}$/
      );
    });
  });

  describe("buildPrintCss", () => {
    it("指定した用紙に合わせた Mermaid の高さの上限を含む。", () => {
      /** 生成された印刷用 CSS 文字列。 */
      const css = buildPrintCss({ format: "A3", orientation: "landscape" });

      expect(css).toContain("max-height: calc(297mm - 15mm - 15mm - 45mm);");
    });

    it("@page ルールと BASE_PRINT_CSS が結合されて出力される。", () => {
      /** 生成された印刷用 CSS 文字列。 */
      const css = buildPrintCss({ format: "A3", orientation: "portrait" });

      expect(css).toContain("size: A3 portrait;");
      expect(css).toContain("@media print {");
      expect(css).toContain("-webkit-print-color-adjust: exact !important;");
    });
  });
});

describe("インクルードの失敗の表示のスタイル", () => {
  it("出力する HTML にスタイルを含めることに成功。", () => {
    const html = generateHtmlDocument("", {
      title: "note",
      styleSettings: DEFAULT_SETTINGS.style,
      layoutSettings: DEFAULT_SETTINGS.pdf,
    });

    expect(html).toMatch(/\.md2pdf-include-error\s*\{[^}]*(?<![-\w])color:/);
  });
});
