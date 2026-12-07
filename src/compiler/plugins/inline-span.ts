import MarkdownIt from "markdown-it";

type MarkdownItInstance = ReturnType<typeof MarkdownIt>;

/** markdown-it のブロック規則が受け取る状態の型。 */
type BlockState = Parameters<Parameters<MarkdownItInstance["block"]["ruler"]["before"]>[2]>[0];

/** コメントの区切り。 */
export const COMMENT_DELIMITER = "%%";

/** 中身を Markdown として解析しない、インラインの範囲。 */
interface InlineSpan {
  /** 範囲の種類 (インラインコードか `%%` コメント)。 */
  type: "code" | "comment";
  /** 開始の区切りの位置。 */
  start: number;
  /** 終了の区切りの位置。 */
  closeStart: number;
  /** 終了の区切りの直後の位置。 */
  end: number;
}

/**
 * 開始と同じ長さの、閉じ側のバッククォートの位置を探す。
 *
 * @param text - 対象の文字列。
 * @param from - 探し始める位置。
 * @param length - 開始側のバッククォートの数。
 * @returns 閉じ側の位置。無ければ `-1`。
 */
function findCodeClose(text: string, from: number, length: number): number {
  /** 同じ長さの連続したバッククォートを探す正規表現。 */
  const closer = new RegExp(`(?<!\`)\`{${length}}(?!\`)`, "g");
  closer.lastIndex = from;
  return closer.exec(text)?.index ?? -1;
}

/**
 * `%%` コメントの終了の区切りの位置を探す。
 * インラインコードの中の `%%` と、エスケープしたバッククォートは区切りやコードの開始とみなさない。
 *
 * @param text - 対象の文字列。
 * @param from - 開始の区切りの直後の位置。
 * @returns 終了の区切りの位置。無ければ `-1`。
 */
export function findCommentClose(text: string, from: number): number {
  /** エスケープしたバッククォート、連続するバッククォート、または区切り。 */
  const token = /\\`|`+|%%/g;
  token.lastIndex = from;

  for (let found = token.exec(text); found; found = token.exec(text)) {
    if (found[0] === COMMENT_DELIMITER) {
      return found.index;
    }
    if (found[0][0] !== "`") {
      continue;
    }
    /** インラインコードの閉じ側の位置。 */
    const close = findCodeClose(text, token.lastIndex, found[0].length);
    if (close !== -1) {
      token.lastIndex = close + found[0].length;
    }
  }

  return -1;
}

/**
 * 段落の文字列から、インラインコードと `%%` コメントの範囲を先頭から順に取り出す。
 * 対になる記号の無いものと、エスケープしたものは開始とみなさない。
 *
 * @param text - 段落の文字列。
 * @returns 出現順の範囲の一覧。
 */
function findInlineSpans(text: string): InlineSpan[] {
  /** エスケープした文字、連続するバッククォート、または区切り。 */
  const opener = /\\[\s\S]|`+|%%/g;
  /** 見つかった範囲。 */
  const spans: InlineSpan[] = [];

  for (let open = opener.exec(text); open; open = opener.exec(text)) {
    if (open[0][0] === "\\") {
      continue;
    }
    /** 範囲の種類。 */
    const type = open[0] === COMMENT_DELIMITER ? "comment" : "code";
    /** 終了の区切りの位置。 */
    const closeStart =
      type === "comment"
        ? findCommentClose(text, opener.lastIndex)
        : findCodeClose(text, opener.lastIndex, open[0].length);
    if (closeStart === -1) {
      continue;
    }
    opener.lastIndex = closeStart + open[0].length;
    spans.push({ type, start: open.index, closeStart, end: opener.lastIndex });
  }

  return spans;
}

/**
 * 指定した位置が、インラインコードの内側かを調べる。
 * ほかの記法の閉じの記号を探すときに、コードの中の記号と対にしないために使う。
 *
 * @param text - 開始の記号より後ろの文字列。
 * @param position - 調べる位置。
 * @returns 内側なら `true`。
 */
export function isInsideCodeSpan(text: string, position: number): boolean {
  return findInlineSpans(text).some(
    (span) => span.type === "code" && span.start < position && position < span.end
  );
}

/**
 * 題名を含む文字列から、1 行目で始まる `%%` コメントを取り除く。
 * 解析前の文字列から題名を取り出す前に使う。インラインコードの中と、2 行目以降で始まるコメントは変えない。
 * 行をまたぐコメントは改行 1 つに置き換え、後ろの文字が題名に続かないようにする。
 *
 * @param text - 1 行目が題名の文字列。
 * @returns 題名の行のコメントを除いた文字列。
 */
export function removeTitleComments(text: string): string {
  /** 1 行目の末尾の位置。 */
  const firstBreak = text.indexOf("\n");
  const titleEnd = firstBreak === -1 ? text.length : firstBreak;
  /** 残す部分を順に連結した結果。 */
  let result = "";
  /** まだ連結していない部分の開始位置。 */
  let rest = 0;

  for (const span of findInlineSpans(text)) {
    if (span.type === "comment" && span.start < titleEnd) {
      result += text.slice(rest, span.start);
      if (text.slice(span.start, span.end).includes("\n")) {
        result += "\n";
      }
      rest = span.end;
    }
  }

  return result + text.slice(rest);
}

/**
 * 段落を中断するかを調べる行が、前の行から続くインラインコードや `%%` コメントの内側かを調べる。
 * ブロック規則が `silent` で呼ばれ、`state.line` が段落の開始行を指す状況で使う。
 *
 * @param state - ブロック解析の状態。
 * @param startLine - 調べる行。
 * @param endLine - 解析する範囲の終わりの行。
 * @returns 内側なら `true`。この場合は段落を中断しない。表の中断の判定では常に `false`。
 */
export function isInsideParagraphSpan(
  state: BlockState,
  startLine: number,
  endLine: number
): boolean {
  // 表のセルは 1 つずつ解析されるため、前の行の記号は後ろの行と対にならない。
  if (state.parentType === "table") {
    return false;
  }

  /** 指定した行の、字下げを除いた内容。 */
  const lineText = (line: number): string =>
    state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);

  /** 調べる行より前の、同じ段落の行。 */
  const before: string[] = [];
  for (let line = startLine - 1; line >= state.line && !state.isEmpty(line); line--) {
    before.unshift(lineText(line));
  }
  /** 調べる行以降の、同じ段落の行。 */
  const after: string[] = [];
  for (let line = startLine; line < endLine && !state.isEmpty(line); line++) {
    after.push(lineText(line));
  }

  /** 調べる行の直前の改行の位置。 */
  const position = before.join("\n").length;
  return findInlineSpans([...before, ...after].join("\n")).some(
    (span) => span.start < position && position <= span.closeStart
  );
}
