import { describe, it, expect } from "vitest";
import plantumlEncoder from "plantuml-encoder";
import { MarkdownCompiler } from "@/compiler";
import {
  encodePlantUml,
  generatePlantUmlUrl,
  renderPlantUmlToHtml,
} from "@/compiler/renderers/plantuml";

/** 出力の HTML にある PlantUML の画像 URL を、出現順に復号する。 */
function decodeDiagrams(html: string): string[] {
  return [...html.matchAll(/<img src="[^"]*\/svg\/([^"/]+)"/g)].map((match) =>
    plantumlEncoder.decode(match[1])
  );
}

/** 復号した結果と比べるための、図 1 つ分のソース。 */
const DIAGRAM = "@startuml\nAlice -> Bob : 認証要求\n@enduml";

describe("PlantUML Renderer", () => {
  const sampleCode = `
class User {
  +String name
  +login()
}
`;

  it("PlantUML コードを Deflate + 64進数文字列にエンコードする。", () => {
    const encoded = encodePlantUml(sampleCode);

    expect(encoded).toBeDefined();
    expect(typeof encoded).toBe("string");
    expect(encoded.length).toBeGreaterThan(0);
  });

  it("既に @startuml と @enduml を含むコードも正常にエンコードする。", () => {
    const fullCode = `@startuml\nBob -> Alice : Hello\n@enduml`;
    const encoded = encodePlantUml(fullCode);

    expect(encoded).toBeDefined();
    expect(encoded.length).toBeGreaterThan(0);
  });

  it("デフォルト設定で正しい SVG 画像 URL を生成する。", () => {
    const url = generatePlantUmlUrl(sampleCode);

    expect(url).toMatch(/^https:\/\/www\.plantuml\.com\/plantuml\/svg\//);
  });

  it("カスタムサーバー URL および PNG フォーマットを指定して URL を生成できる。", () => {
    const url = generatePlantUmlUrl(sampleCode, {
      serverUrl: "https://custom-puml.example.com/plantuml/",
      format: "png",
    });

    expect(url).toMatch(/^https:\/\/custom-puml\.example\.com\/plantuml\/png\//);
  });

  it("renderPlantUmlToHtml により img タグを含む HTML 要素が生成される。", () => {
    const html = renderPlantUmlToHtml(sampleCode);

    expect(html).toContain('class="md2pdf-plantuml-container"');
    expect(html).toContain('<img src="https://www.plantuml.com/plantuml/svg/');
    expect(html).toContain('alt="PlantUML Diagram"');
  });

  it("MarkdownCompiler で ```plantuml コードブロックが画像要素に変換される。", () => {
    const compiler = new MarkdownCompiler();
    const md = `
\`\`\`plantuml
[Component A] -> [Component B]
\`\`\`
`;

    const html = compiler.render(md);

    expect(html).toContain('class="md2pdf-plantuml-container"');
    expect(html).toContain('<img src="https://www.plantuml.com/plantuml/svg/');
  });

  it("MarkdownCompiler で ```puml コードブロックが画像要素に変換される。", () => {
    const compiler = new MarkdownCompiler();
    const md = `
\`\`\`puml
actor User
User -> (Start)
\`\`\`
`;

    const html = compiler.render(md);

    expect(html).toContain('class="md2pdf-plantuml-container"');
    expect(html).toContain('<img src="https://www.plantuml.com/plantuml/svg/');
  });

  it("MarkdownCompiler.renderAsync でも PlantUML と Mermaid が両立してレンダリングされる。", async () => {
    const compiler = new MarkdownCompiler();
    const md = `
\`\`\`plantuml
Alice -> Bob : Ping
\`\`\`

\`\`\`mermaid
graph TD
    A --> B
\`\`\`
`;

    const html = await compiler.renderAsync(md);

    expect(html).toContain('class="md2pdf-plantuml-container"');
    expect(html).toContain('class="md2pdf-mermaid-container"');
    expect(html).toContain("<svg");
  });
});

describe("PlantUML の検出範囲", () => {
  const compiler = new MarkdownCompiler();

  it.each(["plantuml", "puml"])(
    "@startuml を含む %s フェンスは、元のソースのまま符号化される。",
    (language) => {
      const html = compiler.render(`\`\`\`${language}\n${DIAGRAM}\n\`\`\``);

      expect(decodeDiagrams(html)).toEqual([DIAGRAM]);
    }
  );

  it.each([
    ["バッククォートのフェンス", `\`\`\`text\n${DIAGRAM}\n\`\`\``],
    ["チルダのフェンス", `~~~\n${DIAGRAM}\n~~~`],
    ["字下げのコードブロック", DIAGRAM.replace(/^/gm, "    ")],
  ])("%sの中の @startuml は変わらない。", (_name, markdown) => {
    const html = compiler.render(markdown);

    expect(html).not.toContain("md2pdf-plantuml-container");
    expect(html).toContain("<pre><code");
    expect(html).toContain("@startuml\nAlice -&gt; Bob : 認証要求\n@enduml");
  });

  it("インラインコードの中の @startuml は変わらない。", () => {
    const html = compiler.render("Use `@startuml ... @enduml` markers.");

    expect(html).toBe("<p>Use <code>@startuml ... @enduml</code> markers.</p>\n");
  });

  it.each([
    ["段落", `Use \`\n${DIAGRAM}\n\` here.`],
    ["2 連のバッククォート", `Use \`\`a \` b\n${DIAGRAM}\n\`\` here.`],
    ["引用", `Use \`\n${DIAGRAM}\n\` here.`.replace(/^/gm, "> ")],
    ["Setext 見出し", `Use \`\n${DIAGRAM}\n\` here.\n---`],
  ])("%sの複数行のインラインコードの中の @startuml は変わらない。", (_name, markdown) => {
    const html = compiler.render(markdown);

    expect(html).not.toContain("md2pdf-plantuml-container");
    expect(html).toMatch(/<code>[^<]*@startuml Alice -&gt; Bob : 認証要求 @enduml[^<]*<\/code>/);
  });

  it.each([
    ["閉じたインラインコード", `\`code\` の説明。\n${DIAGRAM}`],
    ["対になる記号の無いバッククォート", `記号 \` の説明。\n${DIAGRAM}`],
    ["エスケープしたバッククォート", `記号 \\\` の説明。\n${DIAGRAM}\n\``],
    ["空行を挟んだバッククォート", `記号 \` の説明。\n${DIAGRAM}\n\n\``],
  ])("%sが前にあっても、段落の直後の図は画像になる。", (_name, markdown) => {
    const html = compiler.render(markdown);

    expect(decodeDiagrams(html)).toEqual([DIAGRAM]);
  });

  it("行の途中の @startuml は図にしない。", () => {
    const html = compiler.render("text @startuml inline @enduml text");

    expect(html).toBe("<p>text @startuml inline @enduml text</p>\n");
  });

  it.each([
    ["前後に空行がある", `# 構成\n\n${DIAGRAM}\n\n末尾。`],
    ["段落の直後に続く", `説明の段落。\n${DIAGRAM}\n末尾。`],
    ["引用の中にある", `${DIAGRAM}\n末尾。`.replace(/^/gm, "> ")],
    ["箇条書きの中にある", `- 項目\n\n${DIAGRAM.replace(/^/gm, "  ")}\n\n末尾。`],
  ])("フェンスの外の図は、%s場合も画像になる。", (_name, markdown) => {
    const html = compiler.render(markdown);

    expect(decodeDiagrams(html)).toEqual([DIAGRAM]);
    expect(html).not.toContain("@startuml");
    expect(html).toContain("末尾。");
  });

  it("フェンスの外の複数の図は、それぞれ別の画像になる。", () => {
    const second = "@startuml\n\nBob -> Carol\n@enduml";
    const html = compiler.render(`${DIAGRAM}\n${second}`);

    expect(decodeDiagrams(html)).toEqual([DIAGRAM, second]);
  });

  it("閉じていない @startuml は本文のまま残る。", () => {
    const html = compiler.render("@startuml\nAlice -> Bob");

    expect(html).toBe("<p>@startuml\nAlice -&gt; Bob</p>\n");
  });

  it.each([
    ["フェンス", `\`\`\`text\n${DIAGRAM}\n\`\`\``],
    ["字下げのコードブロック", DIAGRAM.replace(/^/gm, "    ")],
  ])("閉じていない @startuml は、後に続く%sを取り込まない。", (_name, codeBlock) => {
    const html = compiler.render(`@startuml\n\n${codeBlock}`);

    expect(html).not.toContain("md2pdf-plantuml-container");
    expect(html).toContain("<p>@startuml</p>");
    expect(html).toContain("<pre><code");
  });

  it.each([
    ["後に続くフェンスの中", "@startuml\n\n```text\n@enduml\n```"],
    ["後に続くチルダのフェンスの中", "@startuml\n\n~~~\n@enduml\n~~~"],
    ["後に続く字下げのコードブロックの中", "@startuml\n\n    @enduml"],
    ["箇条書きの外", "- @startuml\n\n本文\n@enduml"],
    ["引用の外", "> @startuml\n\n@enduml"],
  ])("%sの @enduml は、終了行とみなさない。", (_name, markdown) => {
    const html = compiler.render(markdown);

    expect(html).not.toContain("md2pdf-plantuml-container");
    expect(html).toContain("@startuml");
    expect(html).toContain("@enduml");
  });

  it("閉じていない @startuml は、後に続く別の図とその間の本文を取り込まない。", () => {
    const html = compiler.render(`@startuml は開始の記法。\n\n間の本文。\n\n${DIAGRAM}`);

    expect(decodeDiagrams(html)).toEqual([DIAGRAM]);
    expect(html).toContain("<p>@startuml は開始の記法。</p>\n<p>間の本文。</p>");
  });

  it("フェンスの外の図にも、上書きオプションのサーバー URL を使う。", () => {
    const html = compiler.render(DIAGRAM, {
      plantuml: { serverUrl: "https://custom-puml.example.com/plantuml" },
    });

    expect(html).toContain('<img src="https://custom-puml.example.com/plantuml/svg/');
  });
});
