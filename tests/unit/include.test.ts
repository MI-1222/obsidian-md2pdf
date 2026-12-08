import { describe, expect, it, vi } from "vitest";
import { MarkdownCompiler, resolveIncludes } from "@/compiler";

/** インクルード先を「展開後」にする読み込み関数を作る。 */
function createReader() {
  return vi.fn((_path: string) => "展開後");
}

describe("インクルードの構文", () => {
  it.each([
    ["行全体の `:[]()`", ":[説明](a.md)"],
    ["文中のコロンに続くリンク", "Note:[公式](https://example.com) を参照"],
  ])("%sを展開せずに残すことに成功。", (_name, markdown) => {
    const reader = createReader();

    expect(resolveIncludes(markdown, reader)).toBe(markdown);
    expect(reader).not.toHaveBeenCalled();
  });

  it("文中のコロンに続くリンクを、リンクとして出力することに成功。", () => {
    const html = new MarkdownCompiler().render("Note:[公式](https://example.com) を参照", {
      fileReader: createReader(),
    });

    expect(html).toBe('<p>Note:<a href="https://example.com">公式</a> を参照</p>\n');
  });
});

describe("インクルードを展開する位置", () => {
  it.each([
    ["コードフェンス", "```\n!!!include(a.md)!!!\n```"],
    ["チルダのコードフェンス", "~~~md\n!!!include(a.md)!!!\n~~~"],
    ["閉じていないコードフェンス", "```\n!!!include(a.md)!!!"],
    ["図のコードフェンス", "```mermaid\n!!!include(a.md)!!!\n```"],
    ["字下げのコードブロック", "    !!!include(a.md)!!!"],
    ["箇条書きの中のコードフェンス", "- 項目\n\n  ```\n  !!!include(a.md)!!!\n  ```"],
    ["引用の中のコードフェンス", "> ```\n> !!!include(a.md)!!!\n> ```"],
    ["インラインコード", "書き方は `!!!include(a.md)!!!` である。"],
    ["行をまたぐインラインコード", "`書き方\n!!!include(a.md)!!!`"],
    ["行内の `%%` コメント", "前 %% !!!include(a.md)!!! %% 後"],
    ["複数行の `%%` コメント", "%%\n\n!!!include(a.md)!!!\n\n%%"],
    ["閉じていない `%%` コメント", "%%\n!!!include(a.md)!!!"],
    ["コンテナの題名のコメント", "::: info 題名 %%!!!include(a.md)!!!%%\n本文\n:::"],
    ["アラートの題名のコメント", "> [!NOTE] 題名 %%!!!include(a.md)!!!%%\n> 本文"],
    ["HTML コメントのブロック", "<!--\n!!!include(a.md)!!!\n-->"],
    ["行内の HTML コメント", "前 <!-- !!!include(a.md)!!! --> 後"],
    ["行の途中で開く複数行の HTML コメント", "前 <!--\n!!!include(a.md)!!!\n-->"],
    ["HTML のブロックの中のコメント", "<div>\n<!-- !!!include(a.md)!!! -->\n</div>"],
    ["閉じていない HTML コメントのブロック", "<!--\n!!!include(a.md)!!!"],
    ["行内の数式", "$x + !!!include(a.md)!!!$"],
    ["数式ブロック", "$$\n!!!include(a.md)!!!\n$$"],
    ["コンテナの題名の数式", "::: info $!!!include(a.md)!!!$\n本文\n:::"],
    ["フェンスの外の PlantUML", "@startuml\n!!!include(a.md)!!!\n@enduml"],
  ])("%sの中を展開せずに残すことに成功。", (_name, markdown) => {
    const reader = createReader();

    expect(resolveIncludes(markdown, reader)).toBe(markdown);
    expect(reader).not.toHaveBeenCalled();
  });

  it.each([
    ["単独の行", "!!!include(a.md)!!!"],
    ["文中", "前 !!!include(a.md)!!! 後"],
    ["見出し", "# !!!include(a.md)!!!"],
    ["箇条書き", "- !!!include(a.md)!!!"],
    ["タスクリスト", "- [ ] !!!include(a.md)!!!"],
    ["引用", "> !!!include(a.md)!!!"],
    ["表のセル", "|!!!include(a.md)!!!|\n|-|"],
    ["コンテナの題名", "::: info !!!include(a.md)!!!\n本文\n:::"],
    ["コンテナの本文", "::: info\n!!!include(a.md)!!!\n:::"],
    ["HTML のブロック", "<div>\n!!!include(a.md)!!!\n</div>"],
    ["閉じたコメントの後ろ", "%% 注 %% !!!include(a.md)!!!"],
    ["閉じた HTML コメントの後ろ", "<!-- 注 --> !!!include(a.md)!!!"],
    ["閉じていない行内の `<!--` の後ろ", "矢印 <!-- !!!include(a.md)!!!"],
  ])("%sの展開に成功。", (_name, markdown) => {
    expect(resolveIncludes(markdown, createReader())).toBe(
      markdown.replace("!!!include(a.md)!!!", "展開後")
    );
  });

  it.each([
    ["コードフェンスをまたぐ", "!!!include(\n\n```\n本文のコード\n```\n\n)!!!"],
    ["パスの途中で改行する", "!!!include(a\nb.md)!!!"],
    ["括弧の前で改行する", "!!!include\n(a.md)!!!"],
    ["閉じの前で改行する", "!!!include(a.md)\n!!!"],
  ])("%s記述を、インクルードとして扱わないことに成功。", (_name, markdown) => {
    const reader = createReader();

    expect(resolveIncludes(markdown, reader)).toBe(markdown);
    expect(reader).not.toHaveBeenCalled();
  });

  it.each([
    [
      "インラインコードの",
      "`!!!include(` の後に !!!include(a.md)!!!",
      "`!!!include(` の後に 展開後",
    ],
    [
      "コメントの中の",
      "%% !!!include( %% 本文 !!!include(a.md)!!!",
      "%% !!!include( %% 本文 展開後",
    ],
    [
      "本文の",
      "書き方は !!!include( である。 !!!include(a.md)!!!",
      "書き方は !!!include( である。 展開後",
    ],
  ])(
    "%s閉じていない記述を残し、同じ行の後ろの構文を展開することに成功。",
    (_name, markdown, expected) => {
      const reader = createReader();

      expect(resolveIncludes(markdown, reader)).toBe(expected);
      expect(reader.mock.calls).toEqual([["a.md"]]);
    }
  );

  it("コメントの閉じをまたぐ記述を残し、コメントの中身を出さないことに成功。", () => {
    const html = new MarkdownCompiler().render("前 %% 秘密 !!!include(x %% 公開)!!!", {
      fileReader: createReader(),
    });

    expect(html).not.toContain("秘密");
  });

  it("本文に目印と同じ文字の並びがあっても、コードの中を展開しないことに成功。", () => {
    const markdown = "```\n!!!include(a.md)!!!\n```\n\n\uE0000\uE001";
    const reader = createReader();

    expect(resolveIncludes(markdown, reader)).toBe(markdown);
    expect(reader).not.toHaveBeenCalled();
  });

  it("同じ参照のうち、コードの中を残して外だけを展開することに成功。", () => {
    const reader = createReader();

    const result = resolveIncludes(
      "`!!!include(a.md)!!!`\n\n!!!include(a.md)!!!\n\n```\n!!!include(a.md)!!!\n```",
      reader
    );

    expect(result).toBe("`!!!include(a.md)!!!`\n\n展開後\n\n```\n!!!include(a.md)!!!\n```");
    expect(reader).toHaveBeenCalledTimes(1);
  });

  it("展開先のコードの中のインクルードを展開しないことに成功。", () => {
    const reader = vi.fn((path: string) => (path === "a.md" ? "`!!!include(b.md)!!!`" : "展開後"));

    expect(resolveIncludes("!!!include(a.md)!!!", reader)).toBe("`!!!include(b.md)!!!`");
    expect(reader.mock.calls).toEqual([["a.md"]]);
  });

  it("コメントの中のインクルード先に `%%` があっても、コメントの中身を出さないことに成功。", () => {
    const html = new MarkdownCompiler().render("%%\n秘密1\n\n!!!include(a.md)!!!\n\n秘密2\n%%", {
      fileReader: () => "%%",
    });

    expect(html).not.toContain("秘密");
  });
});

/** インクルードを含む本文を変換し、エラー表示の文字列を取り出す。 */
function renderIncludeErrors(markdown: string, fileReader: (path: string) => string) {
  const html = new MarkdownCompiler().render(markdown, { fileReader });
  const template = document.createElement("template");
  template.innerHTML = html;
  const errors = Array.from(template.content.querySelectorAll(".md2pdf-include-error"));
  return { html, errors: errors.map((element) => element.textContent) };
}

/** 常に失敗する読み込み関数。 */
function failingReader(): string {
  throw new Error("読み込みに失敗しました。");
}

describe("インクルードの失敗の表示", () => {
  it("読み込めない参照先を、本文の位置に表示することに成功。", () => {
    const { html, errors } = renderIncludeErrors(
      "前\n\n!!!include( sub/none.md )!!!\n\n後",
      failingReader
    );

    expect(errors).toEqual(["インクルードに失敗しました: sub/none.md"]);
    expect(html).toMatch(/<p>前<\/p>\n<p><span[^>]*>.*<\/span><\/p>\n<p>後<\/p>/);
  });

  it("循環する参照を表示することに成功。", () => {
    const { errors } = renderIncludeErrors("!!!include(a.md)!!!", () => "!!!include(a.md)!!!");

    expect(errors).toEqual(["インクルードが循環しています: a.md"]);
  });

  it.each([
    ["強調の記号", "_a_*b*.md"],
    ["HTML のタグ", "<img src=x onerror=alert(1>.md"],
    ["実体参照", "a&amp;b.md"],
    ["自動でリンクになる名前", "README.md"],
    ["表の区切り", "a|b.md"],
  ])("%sを含むパスを、文字のまま表示することに成功。", (_name, path) => {
    const { html, errors } = renderIncludeErrors(`!!!include(${path})!!!`, failingReader);

    expect(errors).toEqual([`インクルードに失敗しました: ${path}`]);
    expect(html).not.toMatch(/<(a|img|em)\b/);
  });
});

describe("インクルード先の frontmatter", () => {
  it("入れ子を含むインクルード先の frontmatter を除くことに成功。", () => {
    const files: Record<string, string> = {
      "a.md": "---\ntitle: 秘密A\n---\nA\n\n!!!include(b.md)!!!",
      "b.md": "---\ntags: [秘密B]\n---\nB",
    };

    const html = new MarkdownCompiler().render("!!!include(a.md)!!!", {
      fileReader: (path) => files[path],
    });

    expect(html).toBe("<p>A</p>\n<p>B</p>\n");
  });

  it("frontmatter の中のインクルードを読み込まないことに成功。", () => {
    const reader = vi.fn((_path: string) => '---\nref: "!!!include(b.md)!!!"\n---\nA');

    expect(resolveIncludes("!!!include(a.md)!!!", reader)).toBe("A");
    expect(reader.mock.calls).toEqual([["a.md"]]);
  });

  it("水平線に挟まれた、インクルード先の本文を残すことに成功。", () => {
    const content = "---\n\n本文\n---\n";

    expect(resolveIncludes("!!!include(a.md)!!!", () => content).trim()).toBe(content.trim());
  });
});

/** 閉じていない記述を持つファイルの後ろに置く、親の本文。 */
const FOLLOWING = "\n\n親の本文\n\n%%\n親の秘密\n%%";

/** インクルード先を指定して、親の本文を変換する。 */
function renderWithChild(parent: string, child: string): string {
  return new MarkdownCompiler().render(parent, { fileReader: () => child });
}

describe("インクルード先の閉じていない記述", () => {
  it.each([
    ["行頭の `%%`", "本文A\n\n%%"],
    ["中身のある `%%`", "本文A\n\n%%\n子の秘密"],
    ["段落の末尾の `%%`", "本文A %%"],
    ["コードフェンス", "```\nコード"],
    ["チルダのコードフェンス", "~~~\nコード"],
    ["長いコードフェンス", "````\n```\nコード"],
    ["最後の行で開くコードフェンス", "本文A\n```"],
    ["箇条書きの中のコードフェンス", "- 項目\n\n  ```\n  コード"],
    ["数式ブロック", "$$\nx"],
    ["HTML コメント", "本文A\n\n<!--\n子の秘密"],
    ["HTML のブロックの中のコメント", "<div>\n<!--\n子の秘密"],
  ])("%sが閉じていなくても、親の本文を保つことに成功。", (_name, child) => {
    const html = renderWithChild(`!!!include(c.md)!!!${FOLLOWING}`, child);

    expect(html).toContain("<p>親の本文</p>");
    expect(html).not.toContain("親の秘密");
    expect(html).not.toContain("子の秘密");
  });

  it.each([
    ["次の行", "!!!include(c.md)!!!\n公開 %% 親の秘密 %%"],
    ["同じ行", "!!!include(c.md)!!! 公開 %% 親の秘密 %%"],
  ])("段落の中の対の無い `%%` が、%sのコメントと対にならないことに成功。", (_name, parent) => {
    const html = renderWithChild(parent, "本文A %% B\n");

    expect(html).toContain("本文A %% B");
    expect(html).toContain("公開");
    expect(html).not.toContain("親の秘密");
  });

  it.each([
    ["文中の、閉じたコードフェンス", "前 !!!include(c.md)!!!", "```\nコード\n```"],
    ["文中の、閉じていないコードフェンス", "前 !!!include(c.md)!!!", "```\nコード"],
    ["箇条書きの、閉じたコードフェンス", "- !!!include(c.md)!!!", "```\nコード\n```"],
    ["引用の、閉じたコードフェンス", "> !!!include(c.md)!!!", "```\nコード\n```"],
    ["文中の数式ブロック", "前 !!!include(c.md)!!!", "$$\nx\n$$"],
  ])("%sを差し込んでも、親の本文を保つことに成功。", (_name, parent, child) => {
    const html = renderWithChild(parent + FOLLOWING, child);

    expect(html).toContain("<p>親の本文</p>");
    expect(html).not.toContain("親の秘密");
  });

  it.each([
    ["箇条書き", "- !!!include(c.md)!!!"],
    ["番号付きの箇条書き", "1. !!!include(c.md)!!!"],
    ["引用の中の箇条書き", "> - !!!include(c.md)!!!"],
  ])(
    "%sの行に複数行の `%%` コメントを差し込んでも、中身を出さないことに成功。",
    (_name, parent) => {
      const html = renderWithChild(parent + FOLLOWING, "%%\n子の秘密\n%%");

      expect(html).toContain("<p>親の本文</p>");
      expect(html).not.toContain("秘密");
    }
  );

  it.each([
    ["コードフェンス", "```\nx\n```"],
    ["数式ブロック", "$$\nx\n$$"],
    ["複数行の HTML コメント", "<!--\n子の秘密\n-->"],
    ["1 行の HTML コメント", "<!-- 子の秘密 -->"],
    ["HTML のブロック", "<div>d</div>"],
    ["表", "|a|\n|-|\n|b|"],
    ["箇条書きの中の閉じていないコメント", "- a\n\n  %%\n  子の秘密"],
  ])("構文の後ろの文章を、%sに取り込ませないことに成功。", (_name, child) => {
    const html = renderWithChild("!!!include(c.md)!!! 親の本文 %% 親の秘密 %%", child);

    expect(html).toContain("<p>親の本文 </p>");
    expect(html).not.toContain("秘密");
  });

  it.each([
    ["箇条書きの続きの行の `%%` コメント", "- a\n\n  !!!include(c.md)!!!", "%%\n子の秘密\n%%"],
    ["箇条書きの続きの行のコードフェンス", "- a\n\n  !!!include(c.md)!!!", "```\nx"],
    ["見出しの行の HTML コメント", "# !!!include(c.md)!!!", "<!--\n子の秘密\n-->"],
    ["箇条書きの行の HTML コメント", "- !!!include(c.md)!!!", "<!--\n子の秘密\n-->"],
  ])("%sを差し込んでも、中身を出さずに親の本文を保つことに成功。", (_name, parent, child) => {
    const html = renderWithChild(parent + FOLLOWING, child);

    expect(html).toContain("<p>親の本文</p>");
    expect(html).not.toContain("秘密");
  });

  it("複数行の内容を、前後の文章と行を分けて差し込むことに成功。", () => {
    expect(resolveIncludes("前 !!!include(c.md)!!! 後", () => "一\n二")).toBe(
      "前 \n\n一\n二\n\n 後"
    );
  });

  it.each([
    ["末尾に改行のある 1 行", "- !!!include(c.md)!!!", "項目\n", "- 項目"],
    ["末尾に CRLF のある 1 行", "# !!!include(c.md)!!! の章", "値\r\n", "# 値 の章"],
    ["末尾に空行のある 1 行", "前 !!!include(c.md)!!! 後", "値\n\n", "前 値 後"],
    ["前後に空行のある 1 行", "前 !!!include(c.md)!!! 後", "\n値\n", "前 値 後"],
    ["行内の HTML", "前 !!!include(c.md)!!! 後", "<b>太字</b>", "前 <b>太字</b> 後"],
  ])("%sの内容を、行の中に差し込むことに成功。", (_name, parent, child, expected) => {
    expect(resolveIncludes(parent, () => child)).toBe(expected);
  });

  it("末尾に改行のあるファイルを表のセルに差し込んでも、行を保つことに成功。", () => {
    const html = renderWithChild("|a|b|\n|-|-|\n|!!!include(c.md)!!!|右|", "値\n");

    expect(html).toContain("<td>値</td>\n<td>右</td>");
  });

  it.each([
    [
      "子の箇条書きに、親の次の行",
      "!!!include(c.md)!!!\n親の行",
      "- a\n- b",
      "</ul>\n<p>親の行</p>",
    ],
    [
      "子の引用に、親の次の行",
      "!!!include(c.md)!!!\n親の行",
      "> a\n> b",
      "</blockquote>\n<p>親の行</p>",
    ],
    ["子の水平線で、親の前の行", "親の行\n!!!include(c.md)!!!", "---\n\n下", "<p>親の行</p>\n<hr>"],
    ["親の水平線で、子の末尾の段落", "!!!include(c.md)!!!\n---", "一\n二", "<p>一\n二</p>\n<hr>"],
    [
      "親の段落に、子の番号付きの箇条書き",
      "親の行\n!!!include(c.md)!!!",
      "2. a\n3. b",
      '<p>親の行</p>\n<ol start="2">',
    ],
    [
      "子の HTML のブロックに、親の次の行",
      "!!!include(c.md)!!!\n**親の行**",
      "<div>d</div>",
      "<p><strong>親の行</strong></p>",
    ],
  ])("隣の行との間で、%sを取り込まないことに成功。", (_name, parent, child, expected) => {
    expect(renderWithChild(parent, child)).toContain(expected);
  });

  it.each([
    ["行の途中で開くコメント", "前 <!--\n!!!include(c.md)!!!\n親の秘密\n-->", "一\n二"],
    ["閉じを持つファイルを含むコメント", "<!--\n!!!include(c.md)!!!\n親の秘密\n-->", "x -->"],
  ])("親の%sの中身を、出さないことに成功。", (_name, parent, child) => {
    expect(renderWithChild(parent, child)).not.toContain("親の秘密");
  });

  it.each([
    ["表の行", "|1|2|\n|3|4|\n"],
    ["コメントを含む表の行", "|1 %% 注 %%|2|\n|3 <!-- 注 -->|4|"],
  ])("複数行の%sを、親の表に差し込むことに成功。", (_name, child) => {
    const html = renderWithChild("|a|b|\n|-|-|\n!!!include(c.md)!!!", child);

    expect(html.match(/<table>/g)).toHaveLength(1);
    expect(html).toMatch(/<td>3 ?<\/td>\n<td>4<\/td>/);
    expect(html).not.toContain("注");
  });

  it.each([
    ["後ろ", "!!!include(c.md)!!! 続き", "\n\n|1|\n|2|\n\n 続き"],
    ["前", "続き !!!include(c.md)!!!", "続き \n\n|1|\n|2|\n\n"],
  ])("構文の%sに文章がある表の行を、分けて差し込むことに成功。", (_name, line, expected) => {
    expect(resolveIncludes(line, () => "|1|\n|2|")).toBe(expected);
  });

  it("区切り行のある表を、親の段落と分けて差し込むことに成功。", () => {
    const html = renderWithChild("親の行\n!!!include(c.md)!!!\n次の行", "|c|\n|:-:|\n|d|");

    expect(html).toContain("<p>親の行</p>\n<table>");
    expect(html).toContain("</table>\n<p>次の行</p>");
  });

  it.each([
    ["`%%` コメント", "|%%|\n|子の秘密|%%|"],
    ["HTML コメント", "|a <!--|\n|子の秘密 -->|"],
  ])("行をまたぐ%sのある表の行は、分けて差し込むことに成功。", (_name, child) => {
    const html = renderWithChild("|a|b|\n|-|-|\n!!!include(c.md)!!!", child);

    expect(html).not.toContain("子の秘密");
  });

  it.each([
    ["次の行", "!!!include(c.md)!!!\n続き --> 後", "本文A <!--"],
    ["同じ行", "!!!include(c.md)!!! 続き --> 後", "本文A <!--"],
    ["見出しの同じ行", "# !!!include(c.md)!!! 続き --> 後", "本文A <!--"],
    ["複数行の内容の次の行", "!!!include(c.md)!!!\n続き --> 後", "一\n本文A <!--"],
  ])(
    "段落の途中の閉じていない HTML コメントが、%sの本文を消さないことに成功。",
    (_name, parent, child) => {
      const template = document.createElement("template");
      template.innerHTML = renderWithChild(parent, child);

      // コメントは `textContent` に含まれないため、表示される本文だけを比べる。
      expect(template.content.textContent).toContain("本文A");
      expect(template.content.textContent).toContain("続き");
    }
  );

  it("HTML のブロックの次の行のコメントを、出さないことに成功。", () => {
    const html = renderWithChild("!!!include(c.md)!!!\n公開 %% 親の秘密 %%", "<div>d</div>");

    expect(html).toContain("公開");
    expect(html).not.toContain("親の秘密");
  });

  it("インクルード先に目印と同じ外字があっても、閉じ忘れを見落とさないことに成功。", () => {
    const html = renderWithChild(`!!!include(c.md)!!!${FOLLOWING}`, "\uE000\uE002\n\n```");

    expect(html).toContain("<p>親の本文</p>");
    expect(html).not.toContain("親の秘密");
  });

  it("入れ子のインクルード先の閉じていない記述が、中間のファイルに及ばないことに成功。", () => {
    const files: Record<string, string> = {
      "a.md": "!!!include(b.md)!!!\n\n中間の本文",
      "b.md": "%%\n子の秘密",
    };

    const html = new MarkdownCompiler().render("!!!include(a.md)!!!", {
      fileReader: (path) => files[path],
    });

    expect(html).toBe("<p>中間の本文</p>\n");
  });

  it.each([
    ["コードフェンス", "```\nx\n```"],
    ["行内の `%%` コメント", "前 %% 注 %% 後\n"],
    ["複数行の `%%` コメント", "%%\n注\n%%\n"],
    ["数式ブロック", "$$\ny\n$$"],
    ["HTML コメント", "<!-- 注 -->\n"],
    ["表の中のコメント", "|a|\n|-|\n|%% 注 %%|"],
    ["コード内の区切り", "`%%` と `<!--` の説明"],
    ["コードフェンスの中の開き", "```\n<!--\n```"],
    ["`%%` コメントの中の開き", "%%\n<!--\n%%"],
    ["属性値の中の開き", '<div title="<!--">x</div>'],
    ["目印と同じ外字を含むコメント", "<!-- \uE000 -->"],
    ["本文の矢印", "a <-- b --> c"],
  ])("閉じている%sを、変えずに差し込むことに成功。", (_name, child) => {
    expect(resolveIncludes("!!!include(c.md)!!!", () => child).trim()).toBe(child.trim());
  });
});
