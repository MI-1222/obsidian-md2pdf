import { describe, it, expect } from "vitest";
import {
  buildThemeCss,
  generateHtmlDocument,
  escapeCssForStyle,
} from "../../src/styles/css-builder";
import { createMathRenderer } from "../../src/compiler/renderers/math";

describe("CSS Builder & HTML Document Generator", () => {
  describe("buildThemeCss", () => {
    it("未指定時はデフォルトのベース CSS、GitHub Light、GitHub ハイライトが結合される。", () => {
      /** 生成された CSS 文字列。 */
      const css = buildThemeCss();

      expect(css).toContain("md2pdf-mermaid-container");
      expect(css).toContain("md2pdf-tikz-container");
      expect(css).toContain("markdown-alert-warning");
      expect(css).toContain(".hljs");
    });

    it("数式の配置と、描画に失敗した数式の CSS が含まれる。", () => {
      /** 生成された CSS 文字列。 */
      const css = buildThemeCss();

      expect(css).toContain('mjx-container[jax="SVG"][display="true"]');
      expect(css).toContain(".md2pdf-math-error");
    });

    it("数式の CSS は、利用者のカスタム CSS より前に置く。", () => {
      /** 生成された CSS 文字列。 */
      const css = buildThemeCss({ customCss: "mjx-container { color: green; }" });

      expect(css.indexOf('mjx-container[jax="SVG"]')).toBeGreaterThan(-1);
      expect(css.indexOf('mjx-container[jax="SVG"]')).toBeLessThan(css.indexOf("color: green"));
    });

    it.each(["info", "warning", "tip", "details"])(
      "カスタムコンテナ %s の枠と背景色が含まれる。",
      (name) => {
        /** 生成された CSS 文字列。 */
        const css = buildThemeCss();

        expect(css).toMatch(
          new RegExp(
            `\\.md2pdf-container\\.${name} \\{[^}]*border-color:[^}]*background-color:[^}]*\\}`
          )
        );
      }
    );

    it("カスタムコンテナに共通の枠線と、太字の題名が含まれる。", () => {
      /** 生成された CSS 文字列。 */
      const css = buildThemeCss();

      expect(css).toMatch(/div\.md2pdf-container \{[^}]*border: 1px solid/);
      expect(css).toMatch(/p\.md2pdf-container-title \{[^}]*font-weight: 700/);
    });

    it.each([
      { name: "info", color: "#0969da" },
      { name: "tip", color: "#1a7f37" },
      { name: "warning", color: "#9a6700" },
    ])("カスタムコンテナ $name の題名に色が付く。", ({ name, color }) => {
      expect(buildThemeCss()).toContain(
        `.md2pdf-container.${name} > p.md2pdf-container-title {\n  color: ${color};`
      );
    });

    it("theme: 'github-dark' 指定時にダークモードスタイルが適用される。", () => {
      /** 生成された CSS 文字列。 */
      const css = buildThemeCss({ theme: "github-dark" });

      expect(css).toContain("#0d1117");
      expect(css).toContain("#c9d1d9");
    });

    it("theme: 'tomorrow' 指定時に Tomorrow スタイルが適用される。", () => {
      /** 生成された CSS 文字列。 */
      const css = buildThemeCss({ theme: "tomorrow" });

      expect(css).toContain("#4d4d4c");
      expect(css).toContain("#c82829");
    });

    it("highlightTheme: 'atom-one-dark' 指定時に Atom One Dark スタイルが適用される。", () => {
      /** 生成された CSS 文字列。 */
      const css = buildThemeCss({ highlightTheme: "atom-one-dark" });

      expect(css).toContain("#abb2bf");
      expect(css).toContain("#282c34");
    });

    it("ユーザー定義の customCss が末尾に正しく追加される。", () => {
      /** 追加カスタム CSS。 */
      const customCss = ".my-custom-class { font-size: 20px; }";
      /** 生成された CSS 文字列。 */
      const css = buildThemeCss({ customCss });

      expect(css).toContain("User Custom CSS");
      expect(css).toContain(".my-custom-class { font-size: 20px; }");
    });
  });

  describe("幅の広い数式", () => {
    /** 入れ子の `@media` の中を含む、すべてのスタイル規則を出現順に集める。 */
    function styleRules(rules: CSSRuleList): CSSStyleRule[] {
      return Array.from(rules).flatMap((rule) => {
        if ("media" in rule) {
          return styleRules((rule as CSSMediaRule).cssRules);
        }
        // jsdom は `@page` も `selectorText` を持つ規則にするため、`@` で始まる規則を除く。
        return "selectorText" in rule && !rule.cssText.startsWith("@")
          ? [rule as CSSStyleRule]
          : [];
      });
    }

    /** 単純なセレクターの詳細度。ID、クラス・属性・擬似クラス、要素の順に重い。 */
    function specificity(selector: string): number {
      const weighted = /(#[\w-]+)|(\[[^\]]*\]|\.[\w-]+|:[\w-]+)/g;
      const found = Array.from(selector.matchAll(weighted));
      const types = selector.replace(weighted, "").match(/[a-z][\w-]*/gi) ?? [];
      return found.reduce((sum, [, id]) => sum + (id ? 10000 : 100), types.length);
    }

    /**
     * 描画した数式の SVG に、文書の CSS から最終的に適用される宣言を求める。
     * 画面と印刷の両方の規則を対象にし、`!important`、詳細度、出現順の順で優先する。
     */
    function declarationsFor(tex: string, display: boolean, wrap = (math: string) => math) {
      const style = document.createElement("style");
      style.textContent = buildThemeCss();
      const host = document.createElement("div");
      host.innerHTML = wrap(createMathRenderer()(tex, display));
      document.head.appendChild(style);
      document.body.appendChild(host);

      const svg = host.querySelector("mjx-container > svg")!;
      const applied: Record<string, string> = {};
      const priorities: Record<string, number> = {};
      for (const rule of styleRules(style.sheet!.cssRules)) {
        const matched = rule.selectorText
          .split(",")
          .map((selector) => selector.trim())
          .filter((selector) => !selector.includes("::") && svg.matches(selector));
        if (matched.length === 0) {
          continue;
        }
        for (const name of ["max-width", "min-width", "height"]) {
          const value = rule.style.getPropertyValue(name);
          const important = rule.style.getPropertyPriority(name) ? 1000000 : 0;
          const priority = important + Math.max(...matched.map(specificity));
          if (value && priority >= (priorities[name] ?? 0)) {
            applied[name] = value;
            priorities[name] = priority;
          }
        }
      }

      style.remove();
      host.remove();
      return applied;
    }

    /** 数式を表のセルに入れる。 */
    const inCell = (math: string) => `<table><tbody><tr><td>${math}</td></tr></tbody></table>`;

    it.each([
      { name: "行内", display: false },
      { name: "別行立て", display: true },
    ])("$name の数式は、縦横比を保って本文の幅まで縮める。", ({ display }) => {
      expect(declarationsFor("a+b", display)).toMatchObject({
        "max-width": "100%",
        height: "auto",
      });
    });

    it.each([
      { name: "本文", wrap: undefined },
      { name: "表の中", wrap: inCell },
    ])("$nameの幅がほぼ 0 の数式は、最小の幅で高さを引き伸ばさない。", ({ wrap }) => {
      expect(declarationsFor("\\mathstrut", false, wrap)["min-width"]).toMatch(/^0(px)?$/);
    });

    it("viewBox の無い \\tag の数式は、高さと幅を変えない。", () => {
      // `min-width: 1px` は MathJax の CSS の指定。
      expect(declarationsFor("a+b \\tag{1}", true)).toEqual({ "min-width": "1px" });
    });

    it("表の中の数式は、列の幅に合わせて縮めない。", () => {
      expect(declarationsFor("a+b", false, inCell)["max-width"]).toBe("none");
    });
  });

  describe("escapeCssForStyle", () => {
    it("</style> タグが安全にエスケープされる。", () => {
      /** 入力 CSS 文字列。 */
      const input = "body { color: red; } </style><script>alert(1)</script>";
      /** エスケープ後 CSS 文字列。 */
      const escaped = escapeCssForStyle(input);

      expect(escaped).toContain("<\\/style>");
      expect(escaped).not.toContain("</style>");
    });
  });

  describe("generateHtmlDocument", () => {
    it("完全な HTML ドキュメント構造を生成し、指定したタイトルと本文を含む。", () => {
      /** 本文 HTML。 */
      const bodyContent = "<h1>Test Document</h1><p>Hello World</p>";
      /** 生成された HTML ドキュメント。 */
      const html = generateHtmlDocument(bodyContent, {
        title: "My PDF Export",
        styleSettings: { theme: "github-light" },
      });

      expect(html).toContain("<!DOCTYPE html>");
      expect(html).toContain('<html lang="ja">');
      expect(html).toContain("<title>My PDF Export</title>");
      expect(html).toContain("<style>");
      expect(html).toContain("<h1>Test Document</h1>");
      expect(html).toContain("</body>");
    });

    it("タイトル内の特殊文字が安全にエスケープされる。", () => {
      /** 生成された HTML ドキュメント。 */
      const html = generateHtmlDocument("<p>content</p>", {
        title: "<Script> & 'Title'",
      });

      expect(html).toContain("<title>&lt;Script&gt; &amp; &#039;Title&#039;</title>");
    });

    it("customHead が <head> タグ内に挿入される。", () => {
      /** 生成された HTML ドキュメント。 */
      const html = generateHtmlDocument("<p>content</p>", {
        customHead: '<link rel="stylesheet" href="custom.css" />',
      });

      expect(html).toContain('<link rel="stylesheet" href="custom.css" />');
    });

    it("layoutSettings が渡された場合に @page ルールが HTML 内のスタイルに反映される。", () => {
      /** 生成された HTML ドキュメント。 */
      const html = generateHtmlDocument("<p>content</p>", {
        layoutSettings: {
          format: "A3",
          orientation: "landscape",
          margin: { top: "30mm", right: "20mm", bottom: "30mm", left: "20mm" },
        },
      });

      expect(html).toContain("size: A3 landscape;");
      expect(html).toContain("margin: 30mm 20mm 30mm 20mm;");
      expect(html).toContain("@media print");
    });
  });
});
