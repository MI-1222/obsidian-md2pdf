import { describe, it, expect, vi } from "vitest";
import { MarkdownCompiler, stripFrontmatter } from "@/compiler";

/** 変換し、数式の描画規則に渡った TeX の文字列も返す。 */
function renderCapturingTex(markdown: string): { html: string; tex: string[] } {
  const compiler = new MarkdownCompiler();
  const rules = compiler.getMarkdownItInstance().renderer.rules;
  const tex: string[] = [];
  for (const name of ["math_inline", "math_block"]) {
    const original = rules[name]!;
    rules[name] = (tokens, idx, options, env, self) => {
      tex.push(tokens[idx].content);
      return original(tokens, idx, options, env, self);
    };
  }
  return { html: compiler.render(markdown), tex };
}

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

    expect(html).toContain('<span class="math math-inline"><mjx-container');
    expect(html).toContain('<div class="math math-block"><mjx-container');
    expect(html).not.toContain("\\frac{a}{b} = c");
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

    expect(html).toContain('<div class="md2pdf-container warning">');
    expect(html).toContain("警告エリアの内容です。");
    expect(html).not.toContain("md2pdf-container-title");
  });

  it.each(["info", "warning", "tip", "details"])(
    "カスタムコンテナ %s の題名が、本文の前に出る。",
    (name) => {
      const html = compiler.render(`::: ${name} 注意する点\n本文です。\n:::`);

      expect(html).toBe(
        `<div class="md2pdf-container ${name}">\n` +
          '<p class="md2pdf-container-title">注意する点</p>\n' +
          "<p>本文です。</p>\n</div>\n"
      );
    }
  );

  it.each([
    { name: "空白を挟まない指定", markdown: ":::tip   題名   \n本文\n:::", title: "題名" },
    {
      name: "インラインの記法",
      markdown: "::: info **強調** と `code`\n本文\n:::",
      title: "<strong>強調</strong> と <code>code</code>",
    },
    {
      name: "HTML の特殊文字",
      markdown: '::: info a < b & "c"\n本文\n:::',
      title: 'a &lt; b &amp; "c"',
    },
    {
      name: "参照形式のリンク",
      markdown: "::: info [資料][ref]\n本文\n:::\n\n[ref]: https://example.com",
      title: '<a href="https://example.com">資料</a>',
    },
    {
      name: "%% コメント",
      markdown: "::: info 題名 %%秘密%%\n本文\n:::",
      title: "題名",
    },
    {
      name: "インラインコードの中の %%",
      markdown: "::: info `%%a%%` の説明\n本文\n:::",
      title: "<code>%%a%%</code> の説明",
    },
    {
      name: "URL の中の %%",
      markdown: "::: info https://example.com/%%a%%b\n本文\n:::",
      title: '<a href="https://example.com/%25%25a%25%25b">https://example.com/%%a%%b</a>',
    },
    {
      name: "対の無い %%",
      markdown: "::: info 割合 %% の話\n本文\n:::",
      title: "割合 %% の話",
    },
  ])("コンテナの題名の$nameを処理する。", ({ markdown, title }) => {
    const html = compiler.render(markdown);

    expect(html).toContain(`<p class="md2pdf-container-title">${title}</p>\n<p>本文</p>`);
    expect(html).not.toContain("秘密");
  });

  it("題名が %% コメントだけのコンテナには、題名の要素を出さない。", () => {
    const html = compiler.render("::: info %%秘密%%\n本文\n:::");

    expect(html).toBe('<div class="md2pdf-container info">\n<p>本文</p>\n</div>\n');
  });

  it("入れ子のコンテナは、それぞれの題名を出して閉じる。", () => {
    const html = compiler.render(":::: details 外側\n::: tip 内側\n本文\n:::\n::::\n\n後続");

    expect(html).toBe(
      '<div class="md2pdf-container details">\n<p class="md2pdf-container-title">外側</p>\n' +
        '<div class="md2pdf-container tip">\n<p class="md2pdf-container-title">内側</p>\n' +
        "<p>本文</p>\n</div>\n</div>\n<p>後続</p>\n"
    );
  });

  it("見出しにアンカー ID が付与される。", () => {
    const md = `
# はじめに
## 概要
`;

    const html = compiler.render(md);

    expect(html).toContain('<h1 id="はじめに">');
    expect(html).toContain('<h2 id="概要">');
  });

  /** 見出しの `id` を、出現順に取り出す。 */
  const headingIds = (html: string): string[] =>
    [...html.matchAll(/<h[1-6] id="([^"]*)">/g)].map((match) => match[1]);

  it.each([
    {
      name: "同じ見出しの 2 つ目以降",
      markdown: "## Intro\n\n## Intro\n\n## Intro",
      ids: ["intro", "intro-1", "intro-2"],
    },
    {
      name: "レベルと入れ子が異なる同じ見出し",
      markdown: "# 概要\n\n> ## 概要\n\n- ### 概要\n\n概要\n---",
      ids: ["概要", "概要-1", "概要-2", "概要-3"],
    },
    {
      name: "大文字と小文字だけが異なる見出し",
      markdown: "## Intro\n\n## INTRO",
      ids: ["intro", "intro-1"],
    },
    {
      name: "連番と同じ名前の見出しが後にある場合",
      markdown: "## Intro\n\n## Intro\n\n## Intro-1",
      ids: ["intro", "intro-2", "intro-1"],
    },
    {
      name: "連番と同じ名前の見出しが前にある場合",
      markdown: "## Intro-1\n\n## Intro\n\n## Intro",
      ids: ["intro-1", "intro", "intro-2"],
    },
    {
      name: "連番を付けた見出しと同じ名前が重複する場合",
      markdown: "## a\n\n## a\n\n## a-1\n\n## a-1",
      ids: ["a", "a-2", "a-1", "a-1-1"],
    },
    {
      name: "記号だけで id が空になる見出し",
      markdown: "## 🎉\n\n## 🎉",
      ids: ["", "-1"],
    },
  ])("$name にも、重複しない id が付く。", ({ markdown, ids }) => {
    expect(headingIds(compiler.render(markdown))).toEqual(ids);
  });

  it("見出しの id の連番は、描画のたびに数え直す。", () => {
    const md = "## Intro\n\n## Intro";

    compiler.render(md);

    expect(headingIds(compiler.render(md))).toEqual(["intro", "intro-1"]);
  });

  it.each([
    { markdown: "## 日本語の見出し、その 2。", id: "日本語の見出し、その-2。" },
    { markdown: "## C++ & Rust: 比較", id: "c--rust-比較" },
    { markdown: "## `code` と **強調**", id: "code-と-強調" },
    { markdown: "## [リンク](https://example.com) と ![代替](a.png)", id: "リンク-と-代替" },
    { markdown: "## %%コメント%% 残る", id: "残る" },
    { markdown: "## [ ] 未完了", id: "未完了" },
    { markdown: "## <span>HTML</span> 見出し", id: "spanhtmlspan-見出し" },
    { markdown: "## $a+b$ の数式", id: "ab-の数式" },
    { markdown: "複数行の\n見出し\n---", id: "複数行の見出し" },
  ])("見出し $markdown の id は $id になる。", ({ markdown, id }) => {
    expect(headingIds(compiler.render(markdown))).toEqual([id]);
  });

  it("breaks オプションを有効にすると単一改行が <br> に変換される。", () => {
    const md = `行1
行2`;

    const noBreaksHtml = compiler.render(md, { breaks: false });
    expect(noBreaksHtml).not.toContain("<br>");

    const breaksHtml = compiler.render(md, { breaks: true });
    expect(breaksHtml).toContain("<br>");
  });

  it("fileReader を指定してファイルをインクルードできる。", () => {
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

!!!include(sub.md)!!!
`;

    const html = customCompiler.render(md);

    expect(html).toContain("インクルードされたサブファイルの内容。");
  });

  it.each([
    { name: "既定の設定", options: {}, override: undefined },
    { name: "render の上書きオプション", options: {}, override: { breaks: true } },
    { name: "typographer が undefined", options: { typographer: undefined }, override: undefined },
  ])("$name では、引用符、ダッシュ、(c) などを置き換えない。", ({ options, override }) => {
    const input = `npm --save-exact "double" 'single' (c) (C) (r) (tm) +- ... a--b a -- b a---b ??????`;

    const html = new MarkdownCompiler(options).render(input, override);

    expect(html).toBe(
      `<p>npm --save-exact "double" 'single' (c) (C) (r) (tm) +- ... a--b a -- b a---b ??????</p>\n`
    );
  });

  it("typographer に true を指定すると置き換える。", () => {
    const html = new MarkdownCompiler({ typographer: true }).render("a -- b (c)");

    expect(html).toBe("<p>a – b ©</p>\n");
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
    const html = compiler.render('---\nref: "!!!include(a.md)!!!"\n---\n本文', { fileReader });

    expect(fileReader).not.toHaveBeenCalled();
    expect(html).toBe("<p>本文</p>\n");
  });
});

describe("%% コメント", () => {
  it("行内と複数行のコメントの中身を出力しない。", () => {
    const compiler = new MarkdownCompiler();
    const html = compiler.render("前半 %%秘密1%% 後半\n\n%%\n秘密2\n\n秘密3\n%%\n\n末尾\n");

    expect(html).not.toContain("秘密");
    expect(html).not.toContain("%%");
    expect(html).toContain("前半");
    expect(html).toContain("後半");
    expect(html).toContain("末尾");
  });

  it.each([
    { name: "行内", input: "a %%秘密%% b", expected: "<p>a  b</p>\n" },
    { name: "1 行に 2 つ", input: "a %%秘密%% b %%秘密%% c", expected: "<p>a  b  c</p>\n" },
    { name: "同じ段落の複数行", input: "前 %%\n秘密\n%% 後", expected: "<p>前  後</p>\n" },
    { name: "行全体", input: "%%秘密%%\n本文", expected: "<p>本文</p>\n" },
    {
      name: "段落の途中の行全体",
      input: "本文\n%%秘密%%\n続き",
      expected: "<p>本文\n\n続き</p>\n",
    },
    { name: "後ろに本文がある行頭", input: "%%秘密%% 本文", expected: "<p> 本文</p>\n" },
    { name: "区切りだけの行で挟む", input: "%%\n秘密\n%%\n本文", expected: "<p>本文</p>\n" },
    {
      name: "区切りと同じ行に中身がある",
      input: "%% 秘密1\n\n秘密2 %%\n本文",
      expected: "<p>本文</p>\n",
    },
    {
      name: "段落の直後の行から始まる",
      input: "本文\n%%\n秘密\n\n秘密\n%%",
      expected: "<p>本文</p>\n",
    },
    {
      name: "行頭の閉じ忘れは文書の末尾まで",
      input: "前の行\n\n%%\n秘密\n\n秘密の最後の行",
      expected: "<p>前の行</p>\n",
    },
    {
      name: "閉じの後ろの文字は残る",
      input: "%%\n秘密\n%% 後ろの文字",
      expected: "<p>後ろの文字</p>\n",
    },
    {
      name: "閉じの後ろの深い字下げはコードにしない",
      input: "%%\n秘密\n%%      後ろの文字",
      expected: "<p>後ろの文字</p>\n",
    },
    {
      name: "閉じの行で次のコメントが始まる",
      input: "%%\n秘密1\n%% %%\n秘密2\n\n秘密3\n%%\n末尾",
      expected: "<p>末尾</p>\n",
    },
    {
      name: "コメントの中のコードフェンス",
      input: "%%\n```\n秘密\n```\n%%\n本文",
      expected: "<p>本文</p>\n",
    },
    {
      name: "コメントの中のインラインコードにある区切り",
      input: "a %% 秘密 `%%` 秘密 %% b",
      expected: "<p>a  b</p>\n",
    },
    {
      name: "引用の中",
      input: "> %%\n> 秘密\n>\n> 秘密\n> %%\n> 本文",
      expected: "<blockquote>\n<p>本文</p>\n</blockquote>\n",
    },
    {
      name: "引用の中で `>` の無い行を含む",
      input: "> %%\n秘密\n> %%\n\n本文",
      expected: "<blockquote></blockquote>\n<p>本文</p>\n",
    },
    {
      name: "箇条書きの中",
      input: "- 項目\n\n  %%\n  秘密\n\n  秘密\n  %%\n\n本文",
      expected: "<ul>\n<li>\n<p>項目</p>\n</li>\n</ul>\n<p>本文</p>\n",
    },
    {
      name: "箇条書きの中の閉じ忘れは項目の終わりまで",
      input: "- 項目\n\n  %%\n  秘密\n\n本文",
      expected: "<ul>\n<li>\n<p>項目</p>\n</li>\n</ul>\n<p>本文</p>\n",
    },
  ])("$name のコメントを除く。", ({ input, expected }) => {
    expect(new MarkdownCompiler().render(input)).toBe(expected);
  });

  it.each([
    {
      name: "表のセル",
      input: "| a %%秘密%% | b |\n| --- | --- |\n| c | d %%秘密%% |",
      kept: ["<th>a </th>", "<th>b</th>", "<td>c</td>", "<td>d </td>"],
    },
    { name: "表の直後の行", input: "| a |\n| --- |\n| b |\n%%\n秘密\n%%", kept: ["<td>b</td>"] },
    {
      name: "見出しとその id",
      input: "# 見出し %%秘密%%",
      kept: ['<h1 id="見出し">見出し </h1>'],
    },
    {
      name: "GitHub Alerts の題名",
      input: "> [!NOTE] 題名 %%秘密%%\n> 本文",
      kept: ["</svg>題名</p>", "<p>本文</p>"],
    },
    {
      name: "GitHub Alerts の題名から続く複数行",
      input: "> [!NOTE] 題名 %%\n> 秘密\n> %%",
      kept: ["</svg>題名</p>"],
    },
    {
      name: "GitHub Alerts の本文",
      input: "> [!NOTE]\n> %%\n> 秘密\n> %%\n> 本文",
      kept: ["</svg>Note</p>", "<p>本文</p>"],
    },
  ])("$name のコメントの中身を出力しない。", ({ input, kept }) => {
    const html = new MarkdownCompiler().render(input);

    expect(html).not.toContain("秘密");
    expect(html).not.toContain("%%");
    for (const text of kept) {
      expect(html).toContain(text);
    }
  });

  it("表のセルの対の無い %% を、後ろの行のコメントと対にしない。", () => {
    const html = new MarkdownCompiler().render("| a |\n| --- |\n| 50%% |\n%%\n秘密\n%%");

    expect(html).toContain("<td>50%%</td>");
    expect(html).not.toContain("秘密");
  });

  it.each([
    {
      name: "GitHub Alerts の本文の数式",
      input: "> [!NOTE]\n> $a %% b %% c$",
      expected: "a %% b %% c",
    },
    {
      name: "GitHub Alerts でない callout の数式",
      input: "> [!info] $a %% b %% c$",
      expected: "a %% b %% c",
    },
    {
      name: "コンテナの題名の数式",
      input: "::: info $a %% b %% c$\n本文\n:::",
      expected: "a %% b %% c",
    },
    { name: "数式のブロック", input: "$$\n%% a\n$$", expected: "%% a\n" },
  ])("$name の %%%% を、TeX の文字列に残す。", ({ input, expected }) => {
    const { html, tex } = renderCapturingTex(input);

    expect(tex).toEqual([expected]);
    expect(html).toContain("<mjx-container");
  });

  it("GitHub Alerts の題名で開いたコメントの後ろの文字は、本文に出す。", () => {
    const html = new MarkdownCompiler().render("> [!NOTE] 題名 %%\n> 秘密\n> %% 本文");

    expect(html).toContain("</svg>題名</p>");
    expect(html).toContain("<p>本文</p>");
    expect(html).not.toContain("秘密");
  });

  it("字下げした閉じの行の後ろの文字を、コードにしない。", () => {
    const html = new MarkdownCompiler().render("%%\n秘密\n    %% 後ろの文字");

    expect(html).toBe("<p>後ろの文字</p>\n");
  });

  it("GitHub Alerts の題名のエスケープした %% を残す。", () => {
    const html = new MarkdownCompiler().render("> [!NOTE] \\%%題名%%\n> 本文");

    expect(html).toContain("題名%%</p>");
  });

  it("題名がコメントだけの GitHub Alerts は、既定の題名を出す。", () => {
    const html = new MarkdownCompiler().render("> [!NOTE] %%秘密%%\n> 本文");

    expect(html).toContain("</svg>Note</p>");
    expect(html).toContain("<p>本文</p>");
  });

  it.each([
    { name: "言語の無いコードブロック", input: "```\n%%a%%\n%%\n```" },
    { name: "チルダのコードブロック", input: "~~~text\n%%\n~~~" },
    { name: "字下げのコードブロック", input: "    %%\n    a\n    %%" },
    { name: "インラインコード", input: "`%%a%%` と `%%`" },
    { name: "行の途中の閉じ忘れの後のインラインコード", input: "記号 %% は `%%` と書く" },
    { name: "複数行のインラインコード", input: "`a\n%%\nb`" },
  ])("$name の %%%% を残す。", ({ input }) => {
    const html = new MarkdownCompiler().render(input);

    expect(html.match(/%%/g)).toHaveLength(input.match(/%%/g)!.length);
  });

  it.each([
    {
      name: "行の途中の閉じ忘れ",
      input: "前半 %% 後半\n\n次の段落",
      expected: "<p>前半 %% 後半</p>\n<p>次の段落</p>\n",
    },
    {
      name: "空行をまたぐ行の途中の区切り",
      input: "前半 %% 中身1\n\n中身2 %% 後半",
      expected: "<p>前半 %% 中身1</p>\n<p>中身2 %% 後半</p>\n",
    },
  ])("$name は、すべての文字を残す。", ({ input, expected }) => {
    expect(new MarkdownCompiler().render(input)).toBe(expected);
  });

  it("エスケープした %% と、単独の % を残す。", () => {
    const compiler = new MarkdownCompiler();

    expect(compiler.render("\\%%a%%")).toBe("<p>%%a%%</p>\n");
    expect(compiler.render("100% と 50%")).toBe("<p>100% と 50%</p>\n");
  });

  it.each(["mermaid", "tikz"])("%s の図のソースの %%%% を残す。", (language) => {
    const code = "%%{init: {}}%%\n%% 注釈\n";
    const html = new MarkdownCompiler().render(`\`\`\`${language}\n${code}\`\`\``);

    expect(html).toContain(`data-code="${encodeURIComponent(code)}"`);
  });

  it.each([
    { name: "区切りの行で挟んだ", input: "%%\n@startuml\nA -> B\n@enduml\n%%", expected: "" },
    {
      name: "行の途中から挟んだ",
      input: "本文 %%\n@startuml\nA -> B\n@enduml\n%%",
      expected: "<p>本文 </p>\n",
    },
  ])("$name コメントの中の PlantUML は出力しない。", ({ input, expected }) => {
    expect(new MarkdownCompiler().render(input)).toBe(expected);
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

describe("imageResolver", () => {
  /** 画像の `src` を data URL にする解決関数。`none.png` は解決しない。 */
  const imageResolver = (src: string) =>
    src === "none.png" ? undefined : "data:image/svg+xml;base64,PHN2Zy8+";

  /** 変換の出力にある、画像の `src` の一覧。 */
  function renderSources(markdown: string): (string | null)[] {
    const template = document.createElement("template");
    template.innerHTML = new MarkdownCompiler({ imageResolver }).render(markdown);
    return Array.from(template.content.querySelectorAll("img"), (img) => img.getAttribute("src"));
  }

  it.each([
    ["インラインの画像", "![a](x.svg)"],
    ["参照形式の画像", "![a][ref]\n\n[ref]: x.svg"],
    ["リンクの中の画像", "[![a](x.svg)](https://example.com)"],
    ["コンテナの題名の画像", "::: info ![a](x.svg)\n本文\n:::"],
  ])("%sの src を差し替え、サニタイズの後も残すことに成功。", (_name, markdown) => {
    expect(renderSources(markdown)).toEqual(["data:image/svg+xml;base64,PHN2Zy8+"]);
  });

  it.each([
    ["解決しない画像", "none.png", "none.png"],
    ["差し替えた画像", "x.svg", "data:image/svg+xml;base64,PHN2Zy8+"],
  ])("%sの代替の文字と題名を残すことに成功。", (_name, src, expected) => {
    const html = new MarkdownCompiler({ imageResolver }).render(`![代替](${src} "題")`);

    expect(html).toContain(`src="${expected}"`);
    expect(html).toContain('alt="代替"');
    expect(html).toContain('title="題"');
  });
});
