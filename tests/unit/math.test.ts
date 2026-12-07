import { describe, it, expect, vi, afterEach } from "vitest";

/**
 * Obsidian 本体が持つ `MathJax` の代わりの値。
 * 読み込み時の副作用を調べるため、`import` より前に設定する。
 * 呼び出しの記録は、モックの復元で消えないように配列で持つ。
 */
const hostMathJax = vi.hoisted(() => {
  const preLoaded: unknown[] = [];
  const host = { loader: { preLoad: (...names: unknown[]) => preLoaded.push(...names) } };
  (globalThis as { MathJax?: unknown }).MathJax = host;
  return { host, preLoaded };
});

import { MarkdownCompiler } from "@/compiler";

/** 描画された数式の SVG の開きタグを数える。 */
function countMathSvg(html: string): number {
  return (html.match(/<mjx-container[^>]*><svg/g) ?? []).length;
}

/** 未定義の命令は赤い文字で描画される。 */
const UNDEFINED_COMMAND_MARK = 'fill="red"';

describe("数式の描画", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("行内の数式を SVG にし、TeX の文字列を残さない。", () => {
    const html = new MarkdownCompiler().render("等式 $E = mc^2$ を示す。");

    expect(html).toContain('<span class="math math-inline"><mjx-container');
    expect(countMathSvg(html)).toBe(1);
    expect(html).not.toContain("$");
    expect(html).not.toContain("mc^2");
    expect(html).not.toContain('display="true"');
  });

  it("ブロックの数式を、別行立ての SVG にする。", () => {
    const html = new MarkdownCompiler().render("$$\n\\frac{a}{b} = c\n$$");

    expect(html).toContain('<div class="math math-block"><mjx-container');
    expect(html).toContain('display="true"');
    expect(countMathSvg(html)).toBe(1);
    expect(html).not.toContain("$");
    expect(html).not.toContain("\\frac");
  });

  it.each([
    { name: "1 行のブロック", input: "$$x+1$$" },
    { name: "引用の中", input: "> $x$" },
    { name: "箇条書きの中", input: "- $x$" },
    { name: "表のセル", input: "| a |\n| --- |\n| $x$ |" },
    { name: "見出し", input: "## $x$ の話" },
    { name: "コンテナの題名", input: "::: info $x$\n本文\n:::" },
    { name: "HTML の特殊文字を含む数式", input: "$a < b > c$" },
  ])("$name の数式を描画する。", ({ input }) => {
    const html = new MarkdownCompiler().render(input);

    expect(countMathSvg(html)).toBe(1);
    expect(html).not.toContain("$");
  });

  it.each([
    { name: "インラインコード", input: "`$x$`", expected: "<code>$x$</code>" },
    { name: "コードブロック", input: "```\n$$x$$\n```", expected: "<code>$$x$$\n</code>" },
    { name: "字下げのコードブロック", input: "    $x$", expected: "<code>$x$\n</code>" },
    { name: "エスケープしたドル記号", input: "\\$x\\$", expected: "<p>$x$</p>" },
    { name: "金額の表記", input: "$5 と $10", expected: "<p>$5 と $10</p>" },
    {
      name: "対の無い $ の後ろのインラインコード",
      input: "変数 $PATH と `$HOME` を確認",
      expected: "<p>変数 $PATH と <code>$HOME</code> を確認</p>",
    },
    {
      name: "金額の後ろのインラインコード",
      input: "価格は $5 です。`$x` を参照",
      expected: "<p>価格は $5 です。<code>$x</code> を参照</p>",
    },
    {
      name: "2 個のバッククォートのインラインコード",
      input: "$a と ``$b`` と書く",
      expected: "<p>$a と <code>$b</code> と書く</p>",
    },
    {
      name: "行をまたぐインラインコード",
      input: "$a と `b\n$c` と書く",
      expected: "<p>$a と <code>b $c</code> と書く</p>",
    },
    {
      name: "行をまたぐインラインコードの中の行頭の $$",
      input: "`a\n$$\nb`",
      expected: "<p><code>a $$ b</code></p>",
    },
  ])("$name の場合は数式にしない。", ({ input, expected }) => {
    const html = new MarkdownCompiler().render(input);

    expect(html).toContain(expected);
    expect(html).not.toContain("<mjx-container");
  });

  it.each([
    { name: "前後にインラインコードがある", input: "`a` と $x$ と `b`" },
    { name: "後ろに $ を含むインラインコードがある", input: "$x$ と `$y`" },
    { name: "TeX の引用符のバッククォートを含む", input: "$\\text{`a'}$" },
    { name: "アクセントの命令を含み、後ろにインラインコードがある", input: "$\\`a$ と `b`" },
  ])("$name 数式は描画する。", ({ input }) => {
    const html = new MarkdownCompiler().render(input);

    expect(countMathSvg(html)).toBe(1);
  });

  it.each([
    "\\ce{2H2 + O2 -> 2H2O}",
    "\\cancel{x}",
    "\\boldsymbol{v}",
    "\\begin{aligned} a &= b \\end{aligned}",
    "\\begin{multline} a \\\\ b \\end{multline}",
    "\\begin{CD} A @>>> B \\end{CD}",
    "\\begin{prooftree}\\AxiomC{A}\\UnaryInfC{B}\\end{prooftree}",
    "\\enclose{circle}{x}",
    "\\braket{a|b}",
    "\\upalpha \\degree \\textcelsius \\verb|y|",
    "\\DeclareMathOperator{\\Tr}{Tr} \\Tr A",
    "\\bbox[yellow]{x}",
    "a \\centernot\\implies b",
    "\\definecolor{c}{RGB}{0,0,255} \\textcolor{c}{x}",
    "\\begin{array}{c} \\rowcolor{yellow} a \\end{array}",
    "\\begin{numcases}{f=} a & b \\end{numcases}",
    "\\begin{empheq}[left=\\empheqlbrace]{align} a \\end{empheq}",
    "\\xtwoheadrightarrow{f}",
    "\\class{note}{x}",
    "a \\coloneqq b",
    "\\unicode{x263A}",
  ])("拡張の記法 %s を描画する。", (tex) => {
    const html = new MarkdownCompiler().render(`$$\n${tex}\n$$`);

    expect(countMathSvg(html)).toBeGreaterThan(0);
    expect(html).not.toContain("md2pdf-math-error");
    expect(html).not.toContain(UNDEFINED_COMMAND_MARK);
  });

  it("\\text の中の命令を、文字のまま出さずに解釈する。", () => {
    const html = new MarkdownCompiler().render("$\\text{\\textbf{a}}$");

    expect(countMathSvg(html)).toBe(1);
    // 解釈できない場合は、命令の先頭の `\` の字形が出る。
    expect(html).not.toContain('data-c="5C"');
  });

  it.each(["\\toggle{a}{b}\\endtoggle", "\\mathtip{a}{b}"])(
    "対話操作の命令 %s は、エラーにせず、未定義の命令として描画する。",
    (tex) => {
      const html = new MarkdownCompiler().render(`$${tex}$`);

      expect(countMathSvg(html)).toBe(1);
      expect(html).toContain(UNDEFINED_COMMAND_MARK);
    }
  );

  it("未定義の命令は、命令の名前を赤い文字にして描画する。", () => {
    const html = new MarkdownCompiler().render("$\\undefinedcommand$");

    expect(countMathSvg(html)).toBe(1);
    expect(html).toContain(UNDEFINED_COMMAND_MARK);
  });

  it.each([
    { name: "行内", input: "$\\frac{1}{$", tag: "span", source: "$\\frac{1}{$" },
    { name: "ブロック", input: "$$\n\\frac{1}{\n$$", tag: "div", source: "\\frac{1}{" },
  ])(
    "描画に失敗した$nameの数式は、TeX の文字列とエラーの内容を出す。",
    ({ input, tag, source }) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});

      const html = new MarkdownCompiler().render(input);

      expect(html).toContain(`<${tag} class="md2pdf-math-error">`);
      expect(html).toContain("Missing close brace");
      expect(html).toContain(source);
      expect(html).not.toContain("<mjx-container");
    }
  );

  it("エラー表示の TeX の文字列とエラーの内容をエスケープする。", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const html = new MarkdownCompiler().render("$\\begin{<img>}\\end{<img>}$");

    expect(html).toContain("md2pdf-math-error");
    expect(html).toContain("&lt;img&gt;");
    expect(html).not.toContain("<img>");
  });

  it("1 つの数式の失敗は、後続の数式の描画に影響しない。", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const html = new MarkdownCompiler().render(
      "$$\n\\begin{align} x \\tag{1} { \\end{align}\n$$\n\n$$\ny \\tag{2}\n$$\n\n$z$"
    );

    expect(html.match(/md2pdf-math-error"/g)).toHaveLength(1);
    expect(countMathSvg(html)).toBe(2);
  });

  it("定義した命令を、同じ文書の後ろの数式とコンテナの題名で使える。", () => {
    const html = new MarkdownCompiler().render(
      "$\\newcommand{\\qq}{Q}$\n\n$\\qq$\n\n::: info $\\qq$\n本文\n:::"
    );

    expect(countMathSvg(html)).toBe(3);
    expect(html).not.toContain(UNDEFINED_COMMAND_MARK);
  });

  it.each([
    { name: "同じ指定", override: undefined },
    { name: "上書きの指定", override: { breaks: true } },
  ])("定義した命令を、$nameの次の変換に持ち越さない。", ({ override }) => {
    const compiler = new MarkdownCompiler();
    compiler.render("$\\newcommand{\\qq}{Q}$", override);

    const html = compiler.render("$\\qq$", override);

    expect(html).toContain(UNDEFINED_COMMAND_MARK);
  });

  it("前の数式に付けた番号を、後ろの数式から参照できる。", () => {
    const html = new MarkdownCompiler().render("$$\nx \\label{k} \\tag{7}\n$$\n\n$\\eqref{k}$");
    const reference = html.slice(html.indexOf('<span class="math math-inline">'));

    // 参照先の番号 `7` の字形があり、解決できない場合の `?` の字形が無いことを調べる。
    expect(reference).toContain('data-c="37"');
    expect(reference).not.toContain('data-c="3F"');
  });

  it("同じ \\label を持つ文書を続けて変換しても、失敗しない。", () => {
    const compiler = new MarkdownCompiler();
    const note = "$$\nx \\label{eq} \\tag{1}\n$$";
    compiler.render(note);

    const html = compiler.render(note);

    expect(html).not.toContain("md2pdf-math-error");
    expect(countMathSvg(html)).toBe(1);
  });

  it("本体が持つ MathJax を変更しない。", () => {
    new MarkdownCompiler().render("$x$");

    expect(hostMathJax.preLoaded).toEqual([]);
    expect((globalThis as { MathJax?: unknown }).MathJax).toBe(hostMathJax.host);
  });
});
