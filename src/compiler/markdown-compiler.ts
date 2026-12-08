import MarkdownIt from "markdown-it";
import hljs from "highlight.js";
import markdownItGithubAlerts from "markdown-it-github-alerts";
import markdownItCheckbox from "markdown-it-checkbox";
import { obsidianCommentPlugin } from "./plugins/comment";
import { containerPlugin } from "./plugins/container";
import { headingIdPlugin } from "./plugins/heading-id";
import { mathPlugin } from "./plugins/math";
import { plantUmlBlockPlugin } from "./plugins/plantuml";
import { sanitizeNoteHtml } from "./sanitize";

import type { MarkdownCompilerOptions } from "./types";

type MarkdownItInstance = ReturnType<typeof MarkdownIt>;

/**
 * highlight.js を使用してコード文字列を安全に HTML ハイライト文字列へ変換する。
 * 未登録言語や解析エラー時は HTML エスケープして安全な文字列を返す。
 *
 * @param code - ハイライト対象のソースコード。
 * @param language - 指定された言語識別子。
 * @returns ハイライトされた HTML 文字列。
 */
function highlightCode(code: string, language: string): string {
  if (language && hljs.getLanguage(language)) {
    try {
      return hljs.highlight(code, { language, ignoreIllegals: true }).value;
    } catch {
      return "";
    }
  }
  return "";
}

/**
 * 見出し文字列からアンカー ID (スラグ) を生成する。
 * 日本語・全角文字およびハイフンを保持し、英字を小文字化する。
 *
 * @param text - 見出しテキスト。
 * @returns 生成されたスラグ文字列。
 */
export function defaultSlugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(
      /[^\w\-\u3000-\u303f\u3040-\u309f\u30a0-\u30ff\uff00-\uff9f\u4e00-\u9faf\u3400-\u4dbf]+/g,
      ""
    );
}

/**
 * 文書の先頭の `---` の行で挟まれた範囲に一致する正規表現。1 番目のグループは挟まれた中身。
 * `m` フラグを付けず、`^` と `$` を文書の先頭と末尾に限る。
 */
const FRONTMATTER_RE =
  /^\uFEFF?---[ \t]*(?:\r\n|\r|\n)((?:[\s\S]*?(?:\r\n|\r|\n))??)---[ \t]*(?:\r\n|\r|\n|$)/;

/**
 * YAML の最上位のキーで始まる行 (引用符で囲んだキーと、そのままのキー)、
 * または JSON 形式の開き括弧で始まる行に一致する正規表現。
 * キーのコロンは、直後が空白か行末のものに限る。
 * 箇条書き、引用、強調など、Markdown の記号で始まる行には一致しない。
 */
const YAML_KEY_LINE_RE =
  /^(?:\{|(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')[ \t]*:(?:[ \t]|$)|(?![-?][ \t])[^\s#"'[\]{}&*!|>%@`](?:(?![ \t]#).)*?:(?:[ \t]|$))/;

/**
 * `---` の行で挟まれた中身が、プロパティの定義かを判定する。
 * 空行だけの場合と、空行とコメントを除いた最初の行がキーで始まる場合を定義とみなす。
 * コメントだけの中身は、Markdown の見出しと区別できないため定義とみなさない。
 *
 * @param body - 区切り行を除いた中身。
 * @returns プロパティの定義とみなす場合は `true`。
 */
function isPropertiesBlock(body: string): boolean {
  /** 中身の行のうち、空行でないもの。 */
  const lines = body.split(/\r\n|\r|\n/).filter((line) => line.trim() !== "");
  if (lines.length === 0) {
    return true;
  }

  /** コメントでない最初の行。 */
  const firstLine = lines.find((line) => !line.trimStart().startsWith("#"));
  return firstLine !== undefined && YAML_KEY_LINE_RE.test(firstLine);
}

/**
 * 文書の先頭の frontmatter (`---` の行で挟まれた YAML) を取り除く。
 *
 * 1 行目が `---` で、後続に閉じの `---` の行があり、中身が空か `キー: 値` の形で
 * 始まる場合だけを frontmatter とみなす。それ以外は、水平線で挟んだ本文として残す。
 * 区切り行は末尾の空白とタブを許し、先頭の BOM は無視する。
 * 最初のキーより後の YAML の妥当性は検査しない。
 *
 * @param markdown - 入力 Markdown テキスト。
 * @returns frontmatter を除いた Markdown テキスト。frontmatter が無い場合は入力のまま。
 */
export function stripFrontmatter(markdown: string): string {
  /** 先頭の `---` で挟まれた範囲の一致結果。 */
  const match = FRONTMATTER_RE.exec(markdown);
  if (!match || !isPropertiesBlock(match[1])) {
    return markdown;
  }
  return markdown.slice(match[0].length);
}

/**
 * ファイルインクルード構文 `!!!include(パス)!!!` に一致する正規表現。1 番目のグループはパス。
 * 構文は 1 行に収まるものに限り、パスに `!!!` と `%%` を含めない。閉じていない記述が、
 * 間にあるコードブロック、同じ行の後ろの構文、コメントの区切りまで取り込まないためである。
 */
const INCLUDE_RE = /!{3}[ \t]*include[ \t]*\(((?:(?!!{3}|%%)[^)\r\n])+)\)[ \t]*!{3}/gi;

/**
 * 展開の対象にするインクルード構文を調べる。
 * コードブロック、インラインコード、`%%` コメントの中は対象にしない。
 *
 * 範囲の判定を変換と一致させるため、各構文を目印に差し替えて描画し、出力に残る目印を調べる。
 * リンク先の URL など、構文がそのまま出力に残らない位置も対象にならない。
 *
 * @param markdown - 調べる Markdown テキスト。
 * @returns 対象にする構文の番号 (出現順、0 始まり)。
 */
function findExpandableIncludes(markdown: string): Set<number> {
  /** 見つかった構文の数。 */
  let count = 0;
  /** 構文を、番号を持つ目印に差し替えた本文。目印の外字は、本文から先に取り除く。 */
  const probe = markdown
    .replace(/[\uE000\uE001]/g, "\uFFFD")
    .replace(INCLUDE_RE, () => `\uE000${count++}\uE001`);
  /** 対象の番号。 */
  const expandable = new Set<number>();
  if (count === 0) {
    return expandable;
  }

  /** 変換と同じ記法を解析するインスタンス。 */
  const md = new MarkdownCompiler().getMarkdownItInstance();
  for (const name of ["code_inline", "code_block", "fence"]) {
    md.renderer.rules[name] = () => "";
  }
  // 数式とフェンスの外の PlantUML はコードとして扱わないため、中身を出力に残す。
  for (const name of ["math_inline", "math_block", "plantuml_block"]) {
    md.renderer.rules[name] = (tokens, idx) => tokens[idx].content;
  }

  for (const match of md.render(probe).matchAll(/\uE000(\d+)\uE001/g)) {
    expandable.add(Number(match[1]));
  }
  return expandable;
}

/**
 * 展開できなかったインクルードの、本文に残す表示を作る。
 * パスは Markdown や HTML として解釈されないように、ASCII の記号を文字参照にする。
 *
 * @param reason - 展開できなかった理由。
 * @param path - インクルード構文に書かれたパス。
 * @returns 行内に置ける HTML。
 */
function formatIncludeError(reason: string, path: string): string {
  /** 文字として表示するパス。 */
  const literalPath = path.replace(/[!-/:-@[-`{-~]/g, (char) => `&#${char.charCodeAt(0)};`);
  return `<span class="md2pdf-include-error">${reason}: ${literalPath}</span>`;
}

/**
 * ファイルインクルード構文 `!!!include(パス)!!!` を再帰的に解決する。
 * コードブロック、インラインコード、`%%` コメントの中の構文は、展開せずに残す。
 * 読み込んだ内容の先頭の frontmatter は除く。
 * 読み込みの失敗と循環した参照は、`md2pdf-include-error` の要素に置き換える。
 * ファイルの読み込みは `fileReader` に任せるため、Node.js の fs が無い環境でも動作する。
 *
 * @param markdown - 入力 Markdown テキスト。
 * @param fileReader - ファイル読み込み関数。
 * @param processed - 循環インクルード検出用の処理済みパス一覧。
 * @returns インクルード解決後の Markdown テキスト。
 */
export function resolveIncludes(
  markdown: string,
  fileReader: (filePath: string) => string,
  processed: Set<string> = new Set()
): string {
  /** 展開の対象にする構文の番号。 */
  const expandable = findExpandableIncludes(markdown);
  /** 次の構文の番号。 */
  let index = 0;

  return markdown.replace(INCLUDE_RE, (match: string, filePath: string): string => {
    if (!expandable.has(index++)) {
      return match;
    }

    /** トリム済みファイルパス。 */
    const trimmedPath = filePath.trim();
    if (processed.has(trimmedPath)) {
      return formatIncludeError("インクルードが循環しています", trimmedPath);
    }

    try {
      /** インクルード対象ファイルの、frontmatter を除いた本文。 */
      const content = stripFrontmatter(fileReader(trimmedPath));
      /** 循環参照検出用パスセット。 */
      const nextProcessed = new Set(processed);
      nextProcessed.add(trimmedPath);
      return resolveIncludes(content, fileReader, nextProcessed);
    } catch {
      return formatIncludeError("インクルードに失敗しました", trimmedPath);
    }
  });
}

import { processMermaidPlaceholders } from "./renderers/mermaid";
import { renderPlantUmlToHtml } from "./renderers/plantuml";
import { processTikzPlaceholders } from "./renderers/tikz";

/** markdown-it コアエンジンおよび各種拡張プラグインを統合した Markdown コンパイラクラス。 */
export class MarkdownCompiler {
  /** 内部で保持する markdown-it インスタンス。 */
  private md: MarkdownItInstance;

  /** 現在の設定オプション。 */
  private options: MarkdownCompilerOptions;

  /**
   * MarkdownCompiler のコンストラクタ。
   *
   * @param options - コンパイラ設定オプション。
   */
  constructor(options: MarkdownCompilerOptions = {}) {
    this.options = {
      html: true,
      linkify: true,
      typographer: false,
      breaks: false,
      ...options,
    };

    this.md = this.createMarkdownItInstance(this.options);
  }

  /**
   * 指定されたオプションに基づいて markdown-it インスタンスを生成・設定する。
   *
   * - 数式の SVG への描画 (MathJax3)
   * - GitHub スタイルアラート (> [!NOTE] 等)
   * - Obsidian の `%%` コメントの除去。
   * - タスクリスト / チェックボックス (- [ ] / - [x])
   * - 文書の中で重複しない見出しアンカー ID。
   * - 題名付きのカスタムコンテナ (::: warning 等)
   * - Mermaid / PlantUML / TikZ フェンスブロックのレンダリング。
   * - フェンスの外の `@startuml` 〜 `@enduml` のレンダリング (PlantUML)。
   *
   * @param options - コンパイラオプション。
   * @returns 初期化された MarkdownIt インスタンス。
   */
  private createMarkdownItInstance(options: MarkdownCompilerOptions): MarkdownItInstance {
    /** markdown-it インスタンス。 */
    const md = new MarkdownIt({
      html: options.html ?? true,
      linkify: options.linkify ?? true,
      typographer: options.typographer ?? false,
      breaks: options.breaks ?? false,
      highlight: highlightCode,
    });

    md.use(mathPlugin);
    md.use(plantUmlBlockPlugin, options.plantuml);

    if (markdownItGithubAlerts) {
      md.use(markdownItGithubAlerts);
    }
    // GitHub Alerts の題名より先に処理するため、アラートのプラグインより後に登録する。
    md.use(obsidianCommentPlugin);

    if (markdownItCheckbox) {
      md.use(markdownItCheckbox);
    }

    // チェックボックスの記号を除いた見出しから `id` を作るため、チェックボックスより後に登録する。
    md.use(headingIdPlugin, defaultSlugify);

    md.use(containerPlugin);

    /** デフォルトのフェンスレンダラー関数。 */
    const defaultFence = md.renderer.rules.fence?.bind(md.renderer.rules);
    md.renderer.rules.fence = (tokens, idx, fenceOptions, env, slf) => {
      /** 対象トークン。 */
      const token = tokens[idx];
      /** 言語識別子。 */
      const info = token.info ? token.info.trim().toLowerCase() : "";

      if (info === "mermaid") {
        /** URI エンコードされた Mermaid コード。 */
        const encodedCode = encodeURIComponent(token.content);
        return `<div class="md2pdf-mermaid-placeholder" data-code="${encodedCode}"></div>\n`;
      }

      if (info === "plantuml" || info === "puml") {
        return `${renderPlantUmlToHtml(token.content, options.plantuml)}\n`;
      }

      if (
        info === "tikz" ||
        ((info === "latex" || info === "tex") && token.content.includes("\\begin{tikzpicture}"))
      ) {
        /** URI エンコードされた TikZ コード。 */
        const encodedCode = encodeURIComponent(token.content);
        return `<div class="md2pdf-tikz-placeholder" data-code="${encodedCode}"></div>\n`;
      }

      if (defaultFence) {
        return defaultFence(tokens, idx, fenceOptions, env, slf);
      }
      return slf.renderToken(tokens, idx, fenceOptions);
    };

    return md;
  }

  /**
   * Markdown 文字列を同期的に HTML 文字列にレンダリングする。
   * (Mermaid や TikZ 等の非同期要素はプレースホルダーのまま出力される)。
   * 文書の先頭の frontmatter と、`%%` コメントは出力しない。
   * ノート内のスクリプトとイベント属性などは、`sanitizeNoteHtml` で除く。
   *
   * @param markdown - 入力 Markdown テキスト。
   * @param overrideOptions - レンダリング時の一時的な上書きオプション (任意)。
   * @returns レンダリングされた HTML 文字列。
   */
  render(markdown: string, overrideOptions?: MarkdownCompilerOptions): string {
    /** 有効なコンパイラオプション。 */
    const activeOptions = overrideOptions ? { ...this.options, ...overrideOptions } : this.options;

    /** 処理中 Markdown 文字列。 */
    let processedMd = stripFrontmatter(markdown);
    if (activeOptions.fileReader) {
      processedMd = resolveIncludes(processedMd, activeOptions.fileReader);
    }

    /** 変換に使う markdown-it インスタンス。上書きオプションがある場合は一時的に作る。 */
    const md = overrideOptions ? this.createMarkdownItInstance(activeOptions) : this.md;
    return sanitizeNoteHtml(md.render(processedMd));
  }

  /**
   * Markdown 文字列を非同期にレンダリングし、Mermaid や TikZ などの非同期要素を完全な SVG / HTML に解決する。
   *
   * @param markdown - 入力 Markdown テキスト。
   * @param overrideOptions - レンダリング時の一時的な上書きオプション (任意)。
   * @returns 非同期要素がすべて解決された完全な HTML 文字列。
   */
  async renderAsync(markdown: string, overrideOptions?: MarkdownCompilerOptions): Promise<string> {
    /** 有効なコンパイラオプション。 */
    const activeOptions = overrideOptions ? { ...this.options, ...overrideOptions } : this.options;
    /** 同期レンダリング後の初期 HTML 文字列。 */
    const initialHtml = this.render(markdown, overrideOptions);

    /** 非同期要素置換後の HTML 文字列。 */
    let html = await processMermaidPlaceholders(initialHtml, activeOptions.mermaid);
    html = await processTikzPlaceholders(html, activeOptions.tikz);
    return html;
  }

  /**
   * 内部の markdown-it インスタンスへの直接参照を取得する (高度なカスタマイズ用)。
   * このインスタンスの出力はサニタイズしないため、書き出しには `render` か `renderAsync` を使う。
   *
   * @returns MarkdownIt インスタンス。
   */
  getMarkdownItInstance(): MarkdownItInstance {
    return this.md;
  }
}
