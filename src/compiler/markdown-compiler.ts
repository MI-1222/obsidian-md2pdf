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
 * 記法の範囲を調べるための markdown-it インスタンスを作る。
 * 変換と同じ記法を解析し、コード、数式、PlantUML の中身は出力しない。`%%` コメントは本文と同じく除く。
 *
 * @returns markdown-it インスタンス。
 */
function createProbeInstance(): MarkdownItInstance {
  const md = new MarkdownCompiler().getMarkdownItInstance();
  for (const name of [
    "code_inline",
    "code_block",
    "fence",
    "math_inline",
    "math_block",
    "plantuml_block",
  ]) {
    md.renderer.rules[name] = () => "";
  }
  return md;
}

/**
 * HTML の文字列にあるコメントの中身を取り出す。
 *
 * @param html - 解析する HTML。
 * @returns コメントの中身の一覧。
 */
function collectHtmlComments(html: string): string[] {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const walker = parsed.createTreeWalker(parsed, NodeFilter.SHOW_COMMENT);
  const comments: string[] = [];
  while (walker.nextNode()) {
    comments.push(walker.currentNode.nodeValue ?? "");
  }
  return comments;
}

/**
 * 展開の対象にするインクルード構文を調べる。
 * コード、数式、PlantUML、`%%` コメント、HTML コメントの中は対象にしない。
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

  /** 目印に差し替えた本文の描画結果。 */
  const rendered = createProbeInstance().render(probe);
  /** 描画結果に残る目印と、その番号。 */
  const marker = /\uE000(\d+)\uE001/g;
  for (const match of rendered.matchAll(marker)) {
    expandable.add(Number(match[1]));
  }
  for (const match of collectHtmlComments(rendered).join("").matchAll(marker)) {
    expandable.delete(Number(match[1]));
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
 * 後ろに続く本文の `%%` コメントが、そのまま解釈されるかを調べる。
 * コメントを含む目印の行を後ろに足して描画し、コメントの前後だけが出力に残るかを見る。
 *
 * @param md - `createProbeInstance` で作ったインスタンス。
 * @param text - 調べる Markdown テキスト。
 * @returns 後ろの本文に影響しない場合は `true`。
 */
function keepsFollowingText(md: MarkdownItInstance, text: string): boolean {
  /** 目印と同じ外字を除いた本文。 */
  const probe = text.replace(/[\uE000\uE001\uE002]/g, "\uFFFD");
  const output = md.render(`${probe}\n\uE000 %% \uE001 %% \uE002`);
  return output.includes("\uE000") && !output.includes("\uE001") && output.includes("\uE002");
}

/**
 * 閉じていない HTML コメントがあるかを調べる。段落の途中の `<!--` も対象にする。
 * 末尾の行に目印と `-->` を足して描画し、目印がコメントの中に入るかを見る。
 * コードや属性値の中の `<!--` は、コメントにならない。
 *
 * @param md - `createProbeInstance` で作ったインスタンス。
 * @param text - 調べる Markdown テキスト。
 * @returns 末尾に `-->` を足すと閉じるコメントがある場合は `true`。
 */
function hasOpenHtmlComment(md: MarkdownItInstance, text: string): boolean {
  /** 目印と同じ外字を除いた本文。 */
  const probe = text.replace(/\uE000/g, "\uFFFD");
  return collectHtmlComments(md.render(`${probe} \uE000 -->`)).some((comment) =>
    comment.includes("\uE000")
  );
}

/** 閉じていない記述を処理した、差し込む内容。 */
interface ContainedContent {
  /** 閉じを足した後の内容。 */
  text: string;
  /** 親の本文と空行で切り離す必要があるか。 */
  isDetached: boolean;
}

/**
 * インクルードする内容の記述が、親の本文に及ばないようにする。
 * 閉じていない `%%` コメント、コードフェンス、数式ブロック、HTML コメントは、末尾で閉じる。
 * 段落の中の対の無い `%%` などは、空行で切り離すように指定する。影響が無い内容は変えない。
 * `<pre>` などの閉じていない HTML のタグは対象にしない。
 *
 * @param content - 差し込む内容。
 * @returns 閉じを足した内容と、切り離しの要否。
 */
function containBlocks(content: string): ContainedContent {
  /** 閉じを足さず、切り離しも要らない場合の結果。 */
  const unchanged: ContainedContent = { text: content, isDetached: false };
  // 後ろに及ぶ記述は、いずれかの文字列を含む。
  if (!/%%|\$\$|```|~~~|</.test(content)) {
    return unchanged;
  }

  const md = createProbeInstance();
  /** 末尾の空白を除いた内容。後ろの行が続く場合を調べ、閉じもこの後ろに足す。 */
  const trimmed = content.trimEnd();
  /** 閉じていない HTML コメントの閉じ。後ろの本文が消えるため、先に閉じる。 */
  const htmlCloser = trimmed.includes("<!--") && hasOpenHtmlComment(md, trimmed) ? " -->" : "";

  if (!htmlCloser && keepsFollowingText(md, trimmed)) {
    return unchanged;
  }
  /** コードフェンスの閉じの候補。 */
  const fences = (content.match(/`{3,}|~{3,}/g) ?? []).map((fence) => `\n${fence}`);
  /** 足して後ろに影響しなくなる閉じ。空文字列は、空行で切り離すだけでよい場合。 */
  const closer = ["", "\n%%", "\n$$", ...fences].find((candidate) =>
    keepsFollowingText(md, `${trimmed}${htmlCloser}${candidate}\n`)
  );
  if (closer === undefined) {
    return unchanged;
  }
  /** 閉じを足した内容。 */
  const text = `${trimmed}${htmlCloser}${closer}`;
  return { text, isDetached: !keepsFollowingText(md, text) };
}

/**
 * 区切り行を持たない、表の行だけの内容かを調べる。
 * 親の表に続けて差し込めるように、空行を置かない内容の判定に使う。
 * 行をまたぐコメントがある場合は、差し込み先によって中身が出るため除く。
 *
 * @param body - 調べる内容。
 * @returns すべての行が `|` で始まり、区切り行と行内で閉じないコメントが無い場合は `true`。
 */
function isTableRows(body: string): boolean {
  return body.split(/\r?\n/).every((line) => {
    /** 行内で閉じるコメントを除いた行。 */
    const rest = line.replace(/%%.*?%%|<!--.*?-->/g, "");
    return /^ {0,3}\|/.test(line) && !/%%|<!--/.test(rest) && !/^[ \t|:]*-[- \t|:]*$/.test(line);
  });
}

/**
 * インクルードする内容を、行の中か単独のブロックに合わせる。
 * 前後の空行と末尾の改行は除き、ファイルの末尾の改行の有無で結果が変わらないようにする。
 * 複数行の内容、HTML のブロック、切り離しが要る内容は前後に空行を置き、単独の文書と同じに解釈させる。
 * 行を続けると、隣の行や構文と同じ行の文章との間で、記述の範囲が変わる。
 * このため、箇条書きや引用の中に差し込んだ複数行の内容は、その枠の外に出る。
 * 構文が単独の行にある場合に限り、表の行だけの内容は複数行でも空行を置かない。
 *
 * @param content - `containBlocks` の結果。
 * @param isAlone - 構文の行に、ほかの文字が無いか。
 * @returns 差し込む文字列。
 */
function fitIntoLine({ text, isDetached }: ContainedContent, isAlone: boolean): string {
  /** 前後の空行と末尾の空白を除いた内容。先頭の行の字下げは残す。 */
  const body = text.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();
  /** 内容を行の中に置けないか。 */
  const isBlock =
    isDetached ||
    (body.includes("\n") && !(isAlone && isTableRows(body))) ||
    (body.trimStart().startsWith("<") &&
      createProbeInstance().parse(body, {})[0]?.type === "html_block");
  return isBlock ? `\n\n${body}\n\n` : body;
}

/**
 * ファイルインクルード構文 `!!!include(パス)!!!` を再帰的に解決する。
 * コード、数式、PlantUML、`%%` コメント、HTML コメントの中の構文は、展開せずに残す。
 * 読み込んだ内容の先頭の frontmatter は除く。閉じていない記述は、親の本文に及ばないように閉じる。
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

  return markdown.replace(INCLUDE_RE, (match: string, filePath: string, offset: number) => {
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
      /** 構文と同じ行の、構文より前の文字列。 */
      const before = markdown.slice(markdown.lastIndexOf("\n", offset) + 1, offset);
      /** 構文と同じ行の、構文より後ろの文字列。 */
      const after = markdown.slice(offset + match.length).split("\n", 1)[0];
      /** 閉じていない記述を閉じた、展開後の内容。 */
      const expanded = containBlocks(resolveIncludes(content, fileReader, nextProcessed));
      return fitIntoLine(expanded, !before.trim() && !after.trim());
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
   * - `imageResolver` による画像の `src` の差し替え。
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

    // 解析の後に差し替える。解析の段階では、SVG の data URL が拒否される。
    /** デフォルトの画像レンダラー関数。 */
    const defaultImage = md.renderer.rules.image!;
    md.renderer.rules.image = (tokens, idx, imageOptions, env, slf) => {
      /** 対象トークン。 */
      const token = tokens[idx];
      /** 差し替え後の URL。 */
      const url = options.imageResolver?.(String(token.attrGet("src")));
      if (url !== undefined) {
        token.attrSet("src", url);
      }
      return defaultImage(tokens, idx, imageOptions, env, slf);
    };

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
