import { describe, it, expect, vi } from "vitest";
import { MarkdownCompiler, stripFrontmatter } from "@/compiler";

describe("MarkdownCompiler", () => {
  const compiler = new MarkdownCompiler();

  it("標準的な Markdown 構文 (見出し、段落、リスト、テーブル、リンク) を正しく HTML に変換する。", () => {
    const md = `
# タイトル見出し

これは段落です。**太字** と *斜体* を含みます。

- 項目 1
- 項目 2

| 列 1 | 列 2 |
| ---- | ---- |
| A    | B    |

https://example.com
`;

    const html = compiler.render(md);

    expect(html).toContain("<h1");
    expect(html).toContain("タイトル見出し");
    expect(html).toContain("<strong>太字</strong>");
    expect(html).toContain("<em>斜体</em>");
    expect(html).toContain("<ul>");
    expect(html).toContain("<li>項目 1</li>");
    expect(html).toContain("<table>");
    expect(html).toContain("<td>A</td>");
    expect(html).toContain('<a href="https://example.com">');
  });

  it("highlight.js によるコードブロックのシンタックスハイライトが適用される。", () => {
    const md = `
\`\`\`typescript
const greeting: string = "Hello, World!";
console.log(greeting);
\`\`\`
`;

    const html = compiler.render(md);

    expect(html).toContain("<pre>");
    expect(html).toContain("<code");
    expect(html).toContain("hljs-");
    expect(html).toContain("Hello, World!");
  });

  it("未登録言語のコードブロックも安全に HTML エスケープされて描画される。", () => {
    const md = `
\`\`\`unknownlang
<script>alert('xss');</script>
\`\`\`
`;

    const html = compiler.render(md);

    expect(html).toContain("&lt;script&gt;alert('xss');&lt;/script&gt;");
    expect(html).not.toContain("<script>alert");
  });

  it("数式プラグインによりインライン数式およびブロック数式がレンダリングされる。", () => {
    /** テスト Markdown 文字列。 */
    const md = `
インライン数式: $E = mc^2$

ブロック数式:
$$
\\frac{a}{b} = c
$$
`;

    /** レンダリング後 HTML 文字列。 */
    const html = compiler.render(md);

    expect(html).toContain('<span class="math math-inline">$E = mc^2$</span>');
    expect(html).toContain('<div class="math math-block">');
    expect(html).toContain("\\frac{a}{b} = c");
  });

  it("markdown-it-github-alerts による GitHub スタイルアラートがレンダリングされる。", () => {
    const md = `
> [!NOTE]
> これはノートの本文です。

> [!WARNING]
> これは警告の本文です。
`;

    const html = compiler.render(md);

    expect(html).toMatch(/markdown-alert|markdown-alert-note|markdown-alert-warning|alert/i);
    expect(html).toContain("これはノートの本文です。");
  });

  it("markdown-it-checkbox によるタスクリストがレンダリングされる。", () => {
    const md = `
- [ ] 未完了タスク
- [x] 完了タスク
`;

    const html = compiler.render(md);

    expect(html).toContain('type="checkbox"');
    expect(html).toContain("未完了タスク");
    expect(html).toContain("完了タスク");
  });

  it("markdown-it-container によるカスタムコンテナがレンダリングされる。", () => {
    const md = `
::: warning
警告エリアの内容です。
:::
`;

    const html = compiler.render(md);

    expect(html).toContain('<div class="warning">');
    expect(html).toContain("警告エリアの内容です。");
  });

  it("markdown-it-named-headers により見出しにアンカー ID が付与される。", () => {
    const md = `
# はじめに
## 概要
`;

    const html = compiler.render(md);

    expect(html).toContain('<h1 id="はじめに">');
    expect(html).toContain('<h2 id="概要">');
  });

  it("breaks オプションを有効にすると単一改行が <br> に変換される。", () => {
    const md = `行1
行2`;

    const noBreaksHtml = compiler.render(md, { breaks: false });
    expect(noBreaksHtml).not.toContain("<br>");

    const breaksHtml = compiler.render(md, { breaks: true });
    expect(breaksHtml).toContain("<br>");
  });

  it("fileReader を指定して markdown-it-include を利用できる。", () => {
    const customCompiler = new MarkdownCompiler({
      fileReader: (filePath: string) => {
        if (filePath.includes("sub.md")) {
          return "インクルードされたサブファイルの内容。";
        }
        return "";
      },
    });

    const md = `
メインファイル。

:[include](sub.md)
`;

    const html = customCompiler.render(md);

    expect(html).toContain("インクルードされたサブファイルの内容。");
  });

  it("文書の先頭の frontmatter を見出しや本文として出力しない。", () => {
    const html = compiler.render("---\ntitle: 秘密の題名\ntags: [a]\n---\n# 本文の見出し\n");

    expect(html).not.toContain("秘密の題名");
    expect(html).not.toContain("tags");
    expect(html).not.toContain("<hr");
    expect(html).toContain("本文の見出し</h1>");
  });

  it("水平線の --- に挟まれた、キーの無い本文を残す。", () => {
    const html = compiler.render("---\n\n本文\n---\n");

    expect(html).toContain("本文");
  });

  it("本文の途中の水平線とコードブロックの中の --- を残す。", () => {
    const html = compiler.render("---\ntitle: X\n---\n前\n\n---\n\n```text\n---\n```\n");

    expect(html.match(/<hr>/g)).toHaveLength(1);
    expect(html).toMatch(/<code class="language-text">---\n<\/code>/);
  });

  it("render の上書きオプションを指定しても frontmatter を除く。", () => {
    const html = compiler.render("---\ntitle: X\n---\n本文", { breaks: true });

    expect(html).toBe("<p>本文</p>\n");
  });

  it("frontmatter の中のインクルード構文は読み込まない。", () => {
    const fileReader = vi.fn(() => "読み込んだ内容");
    const html = compiler.render('---\nref: ":[a](a.md)"\n---\n本文', { fileReader });

    expect(fileReader).not.toHaveBeenCalled();
    expect(html).toBe("<p>本文</p>\n");
  });
});

describe("stripFrontmatter", () => {
  it.each([
    { name: "通常の frontmatter", input: "---\ntitle: X\n---\n本文\n", expected: "本文\n" },
    { name: "空の frontmatter", input: "---\n---\n本文\n", expected: "本文\n" },
    {
      name: "空の frontmatter の後に水平線がある",
      input: "---\n---\n本文\n\n---\n続き",
      expected: "本文\n\n---\n続き",
    },
    { name: "CRLF の改行", input: "---\r\ntitle: X\r\n---\r\n本文\r\n", expected: "本文\r\n" },
    { name: "CR の改行", input: "---\rtitle: X\r---\r本文", expected: "本文" },
    { name: "区切り行の末尾の空白とタブ", input: "--- \ntitle: X\n---\t\n本文", expected: "本文" },
    { name: "先頭の BOM", input: "\uFEFF---\ntitle: X\n---\n本文", expected: "本文" },
    { name: "閉じの行で文書が終わる", input: "---\ntitle: X\n---", expected: "" },
    { name: "空行を含む YAML", input: "---\na: 1\n\nb: 2\n---\n本文", expected: "本文" },
    {
      name: "値の中や字下げした --- では閉じない",
      input: "---\na: x---\nb: |\n  ---\n---\n本文",
      expected: "本文",
    },
    {
      name: "最初の閉じの行まで",
      input: "---\ntitle: X\n---\n本文\n\n---\n続き",
      expected: "本文\n\n---\n続き",
    },
    { name: "空行だけの中身", input: "---\n\n---\n本文", expected: "本文" },
    { name: "空行の後にキーがある", input: "---\n\nkey: 値\n---\n本文", expected: "本文" },
    {
      name: "コメントの後にキーがある",
      input: "---\n# 注記\nkey: 値\n---\n本文",
      expected: "本文",
    },
    { name: "値が次の行にあるキー", input: "---\ntags:\n  - a\n---\n本文", expected: "本文" },
    { name: "日本語のキー", input: "---\n題名: X\n---\n本文", expected: "本文" },
    { name: "空白を含むキー", input: "---\ndate created: X\n---\n本文", expected: "本文" },
    { name: "引用符で囲んだキー", input: '---\n"a: b": X\n---\n本文', expected: "本文" },
    { name: "JSON 形式の中身", input: '---\n{"title": "X"}\n---\n本文', expected: "本文" },
  ])("$name の場合は frontmatter を除く。", ({ input, expected }) => {
    expect(stripFrontmatter(input)).toBe(expected);
  });

  it.each([
    { name: "空文字列", input: "" },
    { name: "frontmatter の無い本文", input: "# 見出し\n本文" },
    { name: "閉じの行が無い", input: "---\ntitle: X\n本文" },
    { name: "区切り行だけ", input: "---" },
    { name: "本文の途中の水平線", input: "本文\n\n---\n\n続き\n\n---\n" },
    { name: "空行の後の ---", input: "\n---\ntitle: X\n---\n本文" },
    { name: "字下げした開始の行", input: " ---\ntitle: X\n---\n本文" },
    { name: "4 つのハイフン", input: "----\ntitle: X\n----\n本文" },
    { name: "閉じの位置の行が 4 つのハイフン", input: "---\ntitle: X\n----\n本文" },
    { name: "開始の行に続く文字", input: "--- title\ntitle: X\n---\n本文" },
    { name: "コードブロックの中の ---", input: "```yaml\n---\na: 1\n---\n```\n" },
    { name: "キーの無い本文", input: "---\n\n本文\n---\n" },
    { name: "コロンの後に空白が無い行", input: "---\nhttps://example.com\n---\n" },
    { name: "全角のコロン", input: "---\n注意:本文\n---\n" },
    { name: "キーより前に本文がある", input: "---\n本文\nkey: 値\n---\n" },
    { name: "見出しと本文", input: "---\n\n# 章\n本文\n\n---\n" },
    { name: "見出しだけ", input: "---\n\n# 章\n\n---\n" },
    { name: "コロンを含む箇条書き", input: "---\n- 項目: 値\n---\n" },
    { name: "コロンを含む強調の行", input: "---\n**注意**: 本文\n---\n" },
    { name: "コロンを含む引用", input: "---\n> 注意: 本文\n---\n" },
    { name: "行末のコメントの中だけのコロン", input: "---\n本文 # 注: 値\n---\n" },
  ])("$name の場合は入力を変えない。", ({ input }) => {
    expect(stripFrontmatter(input)).toBe(input);
  });
});
