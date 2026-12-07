import MarkdownIt from "markdown-it";
import {
  COMMENT_DELIMITER,
  findCommentClose,
  isInsideParagraphSpan,
  removeTitleComments,
} from "./inline-span";

type MarkdownItInstance = ReturnType<typeof MarkdownIt>;

/** markdown-it のブロック規則の型。 */
type BlockRule = Parameters<MarkdownItInstance["block"]["ruler"]["before"]>[2];

/** markdown-it のインライン規則の型。 */
type InlineRule = Parameters<MarkdownItInstance["inline"]["ruler"]["after"]>[2];

/** markdown-it のコア規則の型。 */
type CoreRule = Parameters<MarkdownItInstance["core"]["ruler"]["after"]>[2];

/** GitHub Alerts になる引用の 1 行目の開始。 */
const ALERT_MARKER = /^\\?\[!(?:TIP|NOTE|IMPORTANT|WARNING|CAUTION)\]/i;

/** 段落の中で対になる `%%...%%` を除く規則。対の無い `%%` は文字として残す。 */
const commentInline: InlineRule = (state, silent) => {
  if (!state.src.startsWith(COMMENT_DELIMITER, state.pos)) {
    return false;
  }

  /** 終了の区切りの位置。 */
  const close = findCommentClose(
    state.src.slice(0, state.posMax),
    state.pos + COMMENT_DELIMITER.length
  );
  if (close === -1) {
    return false;
  }

  // トークンを積まないため、`silent` の値によらず読み飛ばすだけになる。
  state.pos = close + COMMENT_DELIMITER.length;
  return true;
};

/**
 * 行頭の `%%` で始まるコメントを除く規則。コメントは空行をまたいでよい。
 *
 * - 終了の区切りが無い場合は、文書の末尾 (引用や箇条書きの中ではその終わり) までを除く。
 * - 終了の区切りより後ろの文字は、本文として解析する。
 * - 開始の行の中で閉じ、後ろに文字がある場合は、段落としてインライン規則に任せる。
 * - 開始の行の中で閉じる場合は、段落を中断しない。
 */
const commentBlock: BlockRule = (state, startLine, endLine, silent) => {
  if (state.sCount[startLine] - state.blkIndent >= 4) {
    return false;
  }

  /** 開始の区切りの位置。 */
  const open = state.bMarks[startLine] + state.tShift[startLine];
  if (!state.src.startsWith(COMMENT_DELIMITER, open)) {
    return false;
  }

  /** 開始の行の末尾。 */
  const openLineEnd = state.eMarks[startLine];
  /** 開始の行の中にある、終了の区切りの位置。 */
  const sameLineClose = findCommentClose(
    state.src.slice(0, openLineEnd),
    open + COMMENT_DELIMITER.length
  );
  if (sameLineClose !== -1) {
    if (silent || state.src.slice(sameLineClose + COMMENT_DELIMITER.length, openLineEnd).trim()) {
      return false;
    }
    state.line = startLine + 1;
    return true;
  }

  // 段落の中断を判定する場合は、`state.line` が段落の側の開始行を指す。
  if (silent) {
    return !(state.line < startLine && isInsideParagraphSpan(state, startLine, endLine));
  }

  for (let line = startLine + 1; line < endLine; line++) {
    /** 行の字下げを除いた開始位置。 */
    const start = state.bMarks[line] + state.tShift[line];
    /** 行の末尾。 */
    const end = state.eMarks[line];

    // 字下げが浅い行は箇条書きの外。引用の `>` を省いた行 (`sCount` が負) は中とみなす。
    if (start < end && state.sCount[line] >= 0 && state.sCount[line] < state.blkIndent) {
      state.line = line;
      return true;
    }

    /** 行の中の、終了の区切りの位置。 */
    const found = state.src.slice(start, end).indexOf(COMMENT_DELIMITER);
    if (found === -1) {
      continue;
    }

    /** 終了の区切りの後ろの、空白でない最初の位置。 */
    let rest = start + found + COMMENT_DELIMITER.length;
    while (rest < end && /[ \t]/.test(state.src[rest])) {
      rest++;
    }
    if (rest === end) {
      state.line = line + 1;
      return true;
    }

    // 後ろの文字を、この行の本文として解析させる。
    state.bMarks[line] = rest;
    state.tShift[line] = 0;
    state.sCount[line] = state.blkIndent;
    state.line = line;
    return true;
  }

  state.line = endLine;
  return true;
};

/**
 * GitHub Alerts の題名の行で始まるコメントを、解析の前に除く規則。
 * 題名は解析前の文字列がそのまま使われるため、インライン規則では除けない。
 */
const stripAlertComments: CoreRule = (state) => {
  /** 引用の最初の段落を待っているか。 */
  let awaitingFirstInline = false;

  for (const token of state.tokens) {
    if (token.type === "blockquote_open") {
      awaitingFirstInline = true;
    } else if (awaitingFirstInline && token.type === "inline") {
      awaitingFirstInline = false;
      if (ALERT_MARKER.test(token.content)) {
        token.content = removeTitleComments(token.content);
      }
    }
  }
};

/**
 * Obsidian の `%%...%%` コメントを出力から除く markdown-it プラグイン。
 * コードブロックとインラインコードの中は対象にしない。
 *
 * GitHub Alerts のプラグインより後に登録する。題名が取り出される前にコメントを除くためである。
 *
 * @param md - markdown-it インスタンス。
 */
export function obsidianCommentPlugin(md: MarkdownItInstance): void {
  md.block.ruler.before("table", "obsidian_comment_block", commentBlock, {
    alt: ["paragraph", "reference", "blockquote", "list"],
  });
  md.inline.ruler.after("escape", "obsidian_comment_inline", commentInline);
  md.core.ruler.after("block", "obsidian_comment_alert", stripAlertComments);
}
