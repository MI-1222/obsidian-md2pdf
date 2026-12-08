import { describe, expect, it, vi } from "vitest";
import { MarkdownCompiler, resolveIncludes } from "@/compiler";
import * as mathModule from "@/compiler/renderers/math";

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
    ["行内の数式", "$x + !!!include(a.md)!!!$"],
    ["数式ブロック", "$$\n!!!include(a.md)!!!\n$$"],
    ["フェンスの外の PlantUML", "@startuml\n!!!include(a.md)!!!\n@enduml"],
    ["閉じたコメントの後ろ", "%% 注 %% !!!include(a.md)!!!"],
  ])("%sの展開に成功。", (_name, markdown) => {
    expect(resolveIncludes(markdown, createReader())).toBe(
      markdown.replace("!!!include(a.md)!!!", "展開後")
    );
  });

  it.each([
    ["行内の数式", "$x + !!!include(a.md)!!!$"],
    ["数式ブロック", "$$\n!!!include(a.md)!!!\n$$"],
  ])("%sを、数式の描画結果に頼らずに展開することに成功。", (_name, markdown) => {
    // 入力の文字が残らない描画結果を模擬する。
    const spy = vi.spyOn(mathModule, "createMathRenderer").mockReturnValue(() => "<svg></svg>");

    expect(resolveIncludes(markdown, createReader())).toContain("展開後");
    spy.mockRestore();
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

    expect(resolveIncludes("!!!include(a.md)!!!", () => content)).toBe(content);
  });
});
