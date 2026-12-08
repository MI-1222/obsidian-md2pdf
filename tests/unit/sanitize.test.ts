import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MarkdownCompiler } from "@/compiler";
import { clearTikzCache, tikzEngine } from "@/compiler/renderers/tikz";
import { sanitizeNoteHtml } from "@/compiler/sanitize";

/** 実行されうる内容を持つ要素と、外部の文書を読み込む要素。 */
const ACTIVE_ELEMENTS = "script, iframe, object, embed, foreignObject, meta, base, link";

/** HTML 文字列を、スクリプトを実行しない断片にする。 */
function parseFragment(html: string): DocumentFragment {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
}

/** 実行されうる要素、イベント属性、スクリプトの URL を列挙する。 */
function findActiveContent(html: string): string[] {
  const fragment = parseFragment(html);
  const found = Array.from(fragment.querySelectorAll(ACTIVE_ELEMENTS), (el) => el.nodeName);

  for (const element of Array.from(fragment.querySelectorAll("*"))) {
    for (const { name, value } of Array.from(element.attributes)) {
      // ブラウザは URL の中の空白や改行を無視するため、除いてから調べる。
      const compact = value.replace(/[\u0000- ]/g, "");
      if (name.startsWith("on") || /^(?:javascript|vbscript):/i.test(compact)) {
        found.push(`${element.nodeName} ${name}`);
      }
    }
  }
  return found;
}

describe("ノートの HTML のサニタイズ", () => {
  const compiler = new MarkdownCompiler();

  it.each([
    ["script 要素", '<script>parent.document.title = "x";</script>'],
    ["行内の script 要素", "本文 <script>alert(1)</script> 本文"],
    ["img の onerror 属性", '<img src="x" onerror="alert(1)">'],
    ["svg の onload 属性", '<svg onload="alert(1)"></svg>'],
    ["details の ontoggle 属性", '<details open ontoggle="alert(1)">a</details>'],
    ["javascript: のリンク", '<a href="javascript:alert(1)">x</a>'],
    ["大文字と実体参照の javascript: のリンク", '<a href="JaVa&#x0A;ScRiPt:alert(1)">x</a>'],
    ["button の formaction", '<form><button formaction="javascript:alert(1)">x</button></form>'],
    ["srcdoc を持つ iframe", '<iframe srcdoc="<script>alert(1)</script>"></iframe>'],
    ["object と embed", '<object data="x.html"></object><embed src="x.html">'],
    ["meta の自動遷移", '<meta http-equiv="refresh" content="0;url=https://example.com">'],
    ["外部のスタイルシートの link", '<link rel="stylesheet" href="https://example.com/a.css">'],
    ["アラートの題名の中の属性", "> [!NOTE] <img src=x onerror=alert(1)>\n> 本文"],
    ["コンテナの題名の中の属性", "::: info <img src=x onerror=alert(1)>\n本文\n:::"],
    ["表のセルの中の属性", "| a |\n| - |\n| <img src=x onerror=alert(1)> |"],
    ["数式の href", "$\\href{javascript:alert(1)}{x}$"],
  ])("%s を出力に残さない。", (_name, markdown) => {
    // 入力が出力に現れない場合は、サニタイズを検査できていない。
    expect(findActiveContent(compiler.getMarkdownItInstance().render(markdown))).not.toEqual([]);

    const html = compiler.render(markdown);

    expect(findActiveContent(html)).toEqual([]);
  });

  it("script 要素の中身を本文の文字として残さない。", () => {
    const html = compiler.render("<script>\nconst secret = 1;\n</script>\n\n本文");

    expect(html).not.toContain("secret");
    expect(html).toContain("<p>本文</p>");
  });

  it("上書きオプションを指定した変換でもサニタイズする。", () => {
    const html = compiler.render('<img src="x" onerror="alert(1)">', { breaks: true });

    expect(findActiveContent(html)).toEqual([]);
  });

  it("html オプションの指定によらず、数式の href をサニタイズする。", () => {
    const html = new MarkdownCompiler({ html: false }).render("$\\href{javascript:alert(1)}{x}$");

    expect(findActiveContent(html)).toEqual([]);
  });

  it("インクルードしたファイルの内容もサニタイズする。", () => {
    const html = compiler.render("!!!include(a.md)!!!", {
      fileReader: () => '<img src="x" onerror="alert(1)">',
    });

    expect(findActiveContent(html)).toEqual([]);
    expect(html).toContain('<img src="x">');
  });

  it("MathJax の配置の指定を持つ要素と属性を残す。", () => {
    const html =
      '<mjx-container jax="SVG" display="true" justify="left" width="full"></mjx-container>';

    expect(sanitizeNoteHtml(html)).toBe(html);
  });

  it("コードの中のスクリプトは文字として残す。", () => {
    const html = compiler.render("`<script>a</script>`\n\n```html\n<img onerror=b>\n```");
    const text = parseFragment(html).textContent;

    expect(text).toContain("<script>a</script>");
    expect(text).toContain("<img onerror=b>");
  });

  it.each([
    ["見出し", "# 日本語の見出し"],
    ["document の持つ名前と同じ見出し", "# title\n\n# location\n\n# images\n\n# body"],
    ["タスクリスト", "- [x] 完了\n- [ ] 未完了"],
    ["アラート", "> [!WARNING]\n> 本文"],
    ["コンテナ", "::: details 題名\n本文\n:::"],
    ["表と寄せ", "| a | b |\n| :-: | --: |\n| 1 | 2 |"],
    ["コードの着色", "```typescript\nconst a: number = 1;\n```"],
    ["行内の数式", "式 $x^2 + \\sqrt{y}$ と $\\text{日本語}$"],
    [
      "別行立ての数式",
      "$$\\begin{align} a &= \\cancel{b} \\tag{1} \\\\ c &= \\style{color:red}{d} \\end{align}$$",
    ],
    ["数式の中の属性の指定", "$\\class{k}{a} \\cssId{i}{b} \\bbox[border:1px solid red]{c}$"],
    ["数式の中のリンク", "$\\href{https://example.com}{x}$"],
    ["Mermaid と TikZ の仮の要素", "```mermaid\ngraph TD; A-->B\n```\n\n```tikz\n\\draw;\n```"],
    ["PlantUML の画像", "```plantuml\nA -> B\n```"],
    [
      "折りたたみとキーと添字",
      "<details><summary>要約</summary>\n\n<kbd>K</kbd> H<sub>2</sub>O\n\n</details>",
    ],
    ["文書の先頭の style 要素", "<style>.a { page-break-before: always; }</style>\n\n本文"],
    ["data URL の画像", '<img src="data:image/png;base64,iVBORw0KGgo=" width="10">'],
    ["Markdown の data URL の画像", "![a](data:image/gif;base64,R0lGODlh)"],
    ["独自の方式のリンク", '[開く](obsidian://open?vault=a) <a href="zotero://select/1">z</a>'],
    ["style と class の属性", '<div class="page-break" style="page-break-after: always"></div>'],
  ])("%s はサニタイズの前後で変わらない。", (_name, markdown) => {
    // チェックボックスの `id` の連番がそろうように、比較の両側でインスタンスを分ける。
    const unsanitized = new MarkdownCompiler().getMarkdownItInstance().render(markdown);
    const sanitized = new MarkdownCompiler().render(markdown);

    const expected = document.createElement("div");
    expected.innerHTML = unsanitized;
    // サニタイズは属性値の前後の空白を除くため、期待値もそろえる。
    for (const element of Array.from(expected.querySelectorAll("*"))) {
      for (const attribute of Array.from(element.attributes)) {
        attribute.value = attribute.value.trim();
      }
    }
    const actual = document.createElement("div");
    actual.innerHTML = sanitized;

    // 数式の描画は毎回同じ結果になるため、要素と属性の一致を調べる。
    expect(actual.innerHTML).toBe(expected.innerHTML);
    // 数式の描画に失敗した出力どうしの一致は、保持の確認にならない。
    expect(actual.querySelector(".md2pdf-math-error")).toBeNull();
  });
});

describe("サニタイズに対応していない環境", () => {
  afterEach(() => {
    vi.doUnmock("dompurify");
    vi.resetModules();
  });

  it("入力をそのまま返さず、例外にする。", async () => {
    vi.resetModules();
    // 対応していない環境の DOMPurify は、`sanitize` が入力をそのまま返す。
    vi.doMock("dompurify", () => ({
      default: () => ({
        isSupported: false,
        addHook: () => {},
        sanitize: (html: string) => html,
      }),
    }));
    const sanitize = await import("@/compiler/sanitize");

    expect(() => sanitize.sanitizeNoteHtml("<script></script>")).toThrow("除去できない環境");
    expect(() => sanitize.sanitizeSvg("<svg></svg>")).toThrow("除去できない環境");
  });
});

describe("TikZ の SVG のサニタイズ", () => {
  /** dvisvgm の `--no-fonts` の出力の形式。文字は `use` で図形を参照する。 */
  const dvisvgmSvg = `<?xml version='1.0' encoding='UTF-8'?>
<!-- This file was generated by dvisvgm -->
<svg version='1.1' xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink' width='20pt' height='10pt' viewBox='0 0 20 10'>
<defs>
<path id='g0-65' d='M1 1L2 2'/>
<clipPath id='clip1'><path d='M0 0H20V10H0Z'/></clipPath>
</defs>
<g id='page1' clip-path='url(#clip1)'>
<use x='1' y='2' xlink:href='#g0-65'/>
<path d='M0 0L10 10' stroke='#000' fill='none' stroke-miterlimit='10' stroke-width='.4'/>
</g>
</svg>`;

  beforeEach(() => {
    clearTikzCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** 指定した SVG を返す描画器で、TikZ のブロックを変換する。 */
  async function renderTikzWith(svg: string): Promise<Element> {
    vi.spyOn(tikzEngine, "renderLocal").mockResolvedValue(svg);
    vi.spyOn(tikzEngine, "renderRemote").mockResolvedValue(svg);
    const html = await new MarkdownCompiler().renderAsync("```tikz\n\\draw;\n```");

    const root = document.createElement("div");
    root.innerHTML = html;
    return root;
  }

  it("SVG の中のスクリプトとイベント属性を残さない。", async () => {
    const root = await renderTikzWith(
      `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script>` +
        `<a href="javascript:alert(3)"><circle r="1" onclick="alert(4)"/></a>` +
        `<foreignObject><img src="x" onerror="alert(5)"></foreignObject></svg>`
    );

    expect(findActiveContent(root.innerHTML)).toEqual([]);
    expect(root.querySelector("circle")).not.toBeNull();
  });

  it("SVG の外に続く HTML の要素を残さない。", async () => {
    const root = await renderTikzWith(
      '<svg><circle r="1"/></svg><img src="https://example.com/a.png"><p>本文</p>'
    );

    expect(root.querySelector("img, p")).toBeNull();
    expect(root.querySelector("circle")).not.toBeNull();
  });

  it("dvisvgm の出力の図形と、文書内の図形の参照を残す。", async () => {
    const root = await renderTikzWith(dvisvgmSvg);
    const expected = document.createElement("div");
    expected.innerHTML = dvisvgmSvg;

    const actualSvg = root.querySelector(".md2pdf-tikz-container > svg");
    expect(actualSvg?.outerHTML).toBe(expected.querySelector("svg")!.outerHTML);
  });

  it.each([
    ["外部のファイル", "https://example.com/a.svg#x"],
    ["data URL", "data:image/svg+xml;base64,PHN2Zz4=#x"],
    ["相対パス", "a.svg#x"],
  ])("use 要素の %s の参照を除く。", async (_name, reference) => {
    const root = await renderTikzWith(
      `<svg><use href="${reference}"/><use xlink:href="${reference}"/></svg>`
    );
    const uses = Array.from(root.querySelectorAll("use"));

    expect(uses).toHaveLength(2);
    expect(uses.flatMap((use) => Array.from(use.attributes, (a) => a.value))).toEqual([]);
  });
});
