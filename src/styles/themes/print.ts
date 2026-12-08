import type { PdfLayoutSettings, PdfMarginSettings, PdfPaperFormat } from "../../settings/types";

/**
 * 用紙ごとの CSS のキーワードと、縦向きでの短辺と長辺。
 * CSS の `size` に `Tabloid` は無く、書くと宣言ごと無視されるため、同じ寸法の `ledger` を使う。
 */
const PAPER_SIZES: Record<PdfPaperFormat, { keyword: string; short: string; long: string }> = {
  A4: { keyword: "A4", short: "210mm", long: "297mm" },
  A3: { keyword: "A3", short: "297mm", long: "420mm" },
  Letter: { keyword: "Letter", short: "8.5in", long: "11in" },
  Legal: { keyword: "Legal", short: "8.5in", long: "14in" },
  Tabloid: { keyword: "ledger", short: "11in", long: "17in" },
};

/** 縮めた Mermaid の図と同じページに、直前の見出し (2 つ続く場合を含む) を置くための高さ。 */
const MERMAID_HEADING_ALLOWANCE = "45mm";

/**
 * 未指定の余白を既定値の 15mm で補う。
 *
 * @param margin - 余白設定。
 * @returns 四方すべてが指定された余白。
 */
function resolveMargin(margin?: Partial<PdfMarginSettings>): PdfMarginSettings {
  return {
    top: margin?.top || "15mm",
    right: margin?.right || "15mm",
    bottom: margin?.bottom || "15mm",
    left: margin?.left || "15mm",
  };
}

/**
 * 印刷時共通の @media print スタイル定義。
 * 改ページ制御、要素分断防止、ダイアグラム拡縮、印刷用リセットを含む。
 */
export const BASE_PRINT_CSS = `
@media print {
  /* 印刷時カラー調整および背景印刷の強制 */
  *,
  *::before,
  *::after {
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
    color-adjust: exact !important;
  }

  /* 画面表示用余白の解除と紙面全体への展開 */
  body {
    width: 100% !important;
    max-width: none !important;
    min-width: 0 !important;
    margin: 0 !important;
    padding: 0 !important;
    box-shadow: none !important;
    background: transparent !important;
    orphans: 3;
    widows: 3;
  }

  /* 印刷時非表示要素 */
  .no-print,
  button,
  .copy-code-button {
    display: none !important;
  }

  /* 見出し直後での改ページを防止 */
  h1,
  h2,
  h3,
  h4,
  h5,
  h6 {
    break-after: avoid-page !important;
    page-break-after: avoid !important;
    orphans: 3;
    widows: 3;
  }

  /* コンテナの題名の直後での改ページを防止 */
  .md2pdf-container-title {
    break-after: avoid-page !important;
    page-break-after: avoid !important;
  }

  /* ブロック要素・ダイアグラムの途中改ページを防止 */
  pre,
  blockquote,
  table,
  tr,
  figure,
  .callout,
  .markdown-alert,
  .md2pdf-container,
  .md2pdf-mermaid-container,
  .md2pdf-tikz-container,
  .md2pdf-plantuml-container {
    break-inside: avoid !important;
    page-break-inside: avoid !important;
  }

  /* テーブルヘッダーおよびフッターの各ページ繰り返し表示 */
  thead {
    display: table-header-group;
  }

  tfoot {
    display: table-footer-group;
  }

  /* 任意改ページ指定クラス */
  .page-break,
  .page,
  .break-after-page {
    break-after: page !important;
    page-break-after: always !important;
  }

  .break-before-page {
    break-before: page !important;
    page-break-before: always !important;
  }

  /* 段落と引用のウィドウ・オーファン制御 */
  p,
  blockquote,
  li {
    orphans: 2;
    widows: 2;
  }

  /*
   * ダイアグラムおよび画像の紙面はみ出し防止。
   * Mermaid の SVG は width="100%" と、本来の幅を表すインラインの max-width を持つため、対象にしない。
   * ここで max-width を上書きすると、小さな図が本文の幅まで拡大される。
   * useMaxWidth を無効にした図はこの 2 つを持たず、ベース CSS の max-width: 100% で縮む。
   */
  .md2pdf-tikz-container svg,
  .md2pdf-plantuml-container img,
  body img {
    max-width: 100% !important;
    height: auto !important;
    page-break-inside: avoid !important;
  }
}
`;

/**
 * PDF レイアウト設定に基づいて `@page` CSS ルール文字列を動的に生成する。
 *
 * @param layoutSettings - PDF レイアウト設定。
 * @returns 生成された `@page` CSS 文字列。
 */
export function buildPageRule(layoutSettings?: Partial<PdfLayoutSettings>): string {
  /** 用紙サイズ。 */
  const format = layoutSettings?.format || "A4";
  /** ページの向き。 */
  const orientation = layoutSettings?.orientation || "portrait";
  /** 余白設定。 */
  const margin = resolveMargin(layoutSettings?.margin);

  /** CSS の用紙サイズのキーワード。未知の用紙は設定値のまま出力する。 */
  const keyword = PAPER_SIZES[format]?.keyword ?? format;

  return `@page {
  size: ${keyword} ${orientation};
  margin: ${margin.top} ${margin.right} ${margin.bottom} ${margin.left};
}`;
}

/**
 * ページより高い Mermaid の図を、1 ページに収まる大きさへ縮める CSS 規則を生成する。
 * 高さの上限は、用紙の高さから上下の余白と、直前の見出しを同じページに置くための余裕を引いた値。
 *
 * @param layoutSettings - PDF レイアウト設定。省略した項目は `@page` ルールと同じ既定値。
 * @returns `@media print` の CSS 文字列。
 */
export function buildMermaidHeightRule(layoutSettings?: Partial<PdfLayoutSettings>): string {
  /** 用紙の寸法。未知の用紙は A4 とみなす。 */
  const paper = PAPER_SIZES[layoutSettings?.format || "A4"] ?? PAPER_SIZES.A4;
  /** 向きを反映した用紙の高さ。 */
  const paperHeight = layoutSettings?.orientation === "landscape" ? paper.short : paper.long;
  /** 余白設定。 */
  const margin = resolveMargin(layoutSettings?.margin);
  // `calc` の中の単位の無い 0 (`0.0`、`-0` なども含む) は無効になるため、単位を補う。
  const [top, bottom] = [margin.top, margin.bottom].map((value) => {
    const length = value.trim() || "15mm";
    return /^[+-]?(?:0+(?:\.0*)?|\.0+)$/.test(length) ? "0mm" : length;
  });

  return `@media print {
  .md2pdf-mermaid-container svg {
    max-height: calc(${paperHeight} - ${top} - ${bottom} - ${MERMAID_HEADING_ALLOWANCE});
  }
}`;
}

/**
 * 印刷用 CSS (静的 `@media print` スタイル、動的 `@page` ルールと図の高さの上限) を統合して生成する。
 *
 * @param layoutSettings - PDF レイアウト設定。
 * @returns 統合された印刷用 CSS 文字列。
 */
export function buildPrintCss(layoutSettings?: Partial<PdfLayoutSettings>): string {
  /** 動的に構築された `@page` ルール文字列。 */
  const pageRule = buildPageRule(layoutSettings);
  /** 用紙に合わせた Mermaid の図の高さの上限。 */
  const mermaidHeightRule = buildMermaidHeightRule(layoutSettings);
  return `${pageRule}\n${BASE_PRINT_CSS}\n${mermaidHeightRule}`.trim();
}
