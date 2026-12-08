import { describe, it, expect, vi, afterEach } from "vitest";
import mermaid from "mermaid";
import { MarkdownCompiler } from "@/compiler";
import { processMermaidPlaceholders, renderMermaidToSvg } from "@/compiler/renderers/mermaid";

describe("Mermaid Renderer", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("Flowchart (graph TD) をインプロセスで SVG 文字列に変換する。", async () => {
    const code = `
graph TD
    A[開始] --> B{判定}
    B -->|Yes| C[処理 1]
    B -->|No| D[処理 2]
    C --> E[終了]
    D --> E
`;

    const result = await renderMermaidToSvg(code);

    expect(result).toContain('class="md2pdf-mermaid-container"');
    expect(result).toContain("<svg");
    expect(result).toContain("開始");
    expect(result).toContain("終了");
  });

  it("Sequence Diagram (sequenceDiagram) を SVG 文字列に変換する。", async () => {
    const code = `
sequenceDiagram
    autonumber
    Alice->>Bob: メッセージ送信
    Bob-->>Alice: 応答メッセージ
`;

    const result = await renderMermaidToSvg(code);

    expect(result).toContain("<svg");
    expect(result).toContain("メッセージ送信");
    expect(result).toContain("応答メッセージ");
  });

  it("Class Diagram (classDiagram) を SVG 文字列に変換する。", async () => {
    const code = `
classDiagram
    class Animal {
        +String name
        +makeSound()
    }
    class Dog {
        +fetch()
    }
    Animal <|-- Dog
`;

    const result = await renderMermaidToSvg(code);

    expect(result).toContain("<svg");
    expect(result).toContain("Animal");
    expect(result).toContain("Dog");
  });

  it("SVG は width 100% と、本来の幅を表すインラインの max-width を持つ。", async () => {
    // 印刷用 CSS は、図を本来の大きさにするためにこの 2 つの属性に依存する。
    const result = await renderMermaidToSvg("graph TD\n  A --> B");
    const wrapper = document.createElement("div");
    wrapper.innerHTML = result;
    const svg = wrapper.querySelector("svg") as SVGSVGElement;

    expect(svg.getAttribute("width")).toBe("100%");
    expect(svg.style.maxWidth).toMatch(/^[\d.]+px$/);
    /** `viewBox` が表す図の本来の幅。 */
    const viewBoxWidth = Number(svg.getAttribute("viewBox")?.split(" ")[2]);
    expect(viewBoxWidth).toBeGreaterThan(0);
    expect(parseFloat(svg.style.maxWidth)).toBeCloseTo(viewBoxWidth, 1);
  });

  it("構文エラーが発生した場合は例外を投げずエラー表示 HTML へフォールバックする。", async () => {
    const invalidCode = `
graph INVALID_SYNTAX_ERROR???
    A ===>>> B
`;

    const result = await renderMermaidToSvg(invalidCode);

    expect(result).toContain('class="md2pdf-mermaid-error"');
    expect(result).toContain("Mermaid Syntax Error");
    expect(result).toContain("INVALID_SYNTAX_ERROR");
  });

  it("MarkdownCompiler.renderAsync により Markdown 内の mermaid コードブロックが SVG に置換される。", async () => {
    const compiler = new MarkdownCompiler();
    const md = `
# Mermaid テストドキュメント

以下の図を参照してください。

\`\`\`mermaid
flowchart LR
    NodeA[ステップ A] --> NodeB[ステップ B]
\`\`\`

ドキュメントの末尾です。
`;

    const html = await compiler.renderAsync(md);

    expect(html).toContain("<h1");
    expect(html).toContain("Mermaid テストドキュメント");
    expect(html).toContain('class="md2pdf-mermaid-container"');
    expect(html).toContain("<svg");
    expect(html).toContain("ステップ A");
    expect(html).toContain("ステップ B");
    expect(html).not.toContain('class="md2pdf-mermaid-placeholder"');
  });

  /** `String.prototype.replace` が置換パターンとして解釈する文字列を並べたもの。 */
  const dollarPatterns = "price $& and $$5 and $` and $'";

  it.each([
    {
      name: "成功時の SVG",
      code: "graph TD\n  A --> B",
      mockRender: () =>
        vi.spyOn(mermaid, "render").mockResolvedValueOnce({
          svg: `<svg><text>${dollarPatterns}</text></svg>`,
          diagramType: "flowchart",
        }),
      expected: [`<svg><text>${dollarPatterns}</text></svg>`],
    },
    {
      name: "エラー表示",
      code: "graph TD\n  A[$$a$$ and $&$]",
      mockRender: () => vi.spyOn(mermaid, "render").mockRejectedValueOnce(new Error("$& $$ $` $'")),
      expected: ["Mermaid Syntax Error: $&amp; $$ $` $&#039;", "A[$$a$$ and $&amp;$]"],
    },
  ])("$name の $ を置換パターンとして解釈しない。", async ({ code, mockRender, expected }) => {
    mockRender();
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const inputHtml = `<p>Before</p><div class="md2pdf-mermaid-placeholder" data-code="${encodeURIComponent(code)}"></div><p>After</p>`;
    const result = await processMermaidPlaceholders(inputHtml);

    for (const text of expected) {
      expect(result).toContain(text);
    }
    expect(result.startsWith("<p>Before</p><div")).toBe(true);
    expect(result.endsWith("</div><p>After</p>")).toBe(true);
    expect(result).not.toContain("md2pdf-mermaid-placeholder");
  });

  it("Mermaid テーマ設定 (dark) を指定してレンダリングできる。", async () => {
    const compiler = new MarkdownCompiler();
    const md = `
\`\`\`mermaid
graph TD
    X --> Y
\`\`\`
`;

    const html = await compiler.renderAsync(md, {
      mermaid: {
        theme: "dark",
        darkMode: true,
      },
    });

    expect(html).toContain("<svg");
  });
});
