import MarkdownIt from "markdown-it";
import { createMathRenderer, type MathRenderer } from "../renderers/math";
import { isInsideCodeSpan, isInsideParagraphSpan } from "./inline-span";

type MarkdownItInstance = ReturnType<typeof MarkdownIt>;

/** 段落の中断の判定が受け取る、ブロック解析の状態の型。 */
type ParagraphState = Parameters<typeof isInsideParagraphSpan>[0];

/** Token の最小型インターフェース。 */
interface TokenLike {
  type: string;
  tag: string;
  markup: string;
  content: string;
  block?: boolean;
  map?: [number, number] | null;
}

/** StateInline の最小型インターフェース。 */
interface StateInlineLike {
  src: string;
  pos: number;
  posMax: number;
  pending: string;
  push: (type: string, tag: string, nesting: number) => TokenLike;
}

/** StateBlock の最小型インターフェース。 */
interface StateBlockLike {
  src: string;
  bMarks: number[];
  eMarks: number[];
  tShift: number[];
  sCount: number[];
  blkIndent: number;
  line: number;
  posMax: number;
  md: MarkdownItInstance;
  isEmpty: (line: number) => boolean;
  push: (type: string, tag: string, nesting: number) => TokenLike;
  getLines: (begin: number, end: number, indent: number, keepLastLF: boolean) => string;
}

/**
 * 区切り文字の位置が数式の開始・終了として有効かどうかを判定する。
 *
 * @param state - インラインパース状態。
 * @param pos - 対象文字の位置。
 * @returns 開き・閉じの可否。
 */
function isValidDelim(
  state: StateInlineLike,
  pos: number
): { canOpen: boolean; canClose: boolean } {
  /** 最大文字位置。 */
  const max = state.posMax;
  /** 開き可能フラグ。 */
  let canOpen = true;
  /** 閉じ可能フラグ。 */
  let canClose = true;

  /** 直前文字コード。 */
  const prevChar = pos > 0 ? state.src.charCodeAt(pos - 1) : -1;
  /** 直後文字コード。 */
  const nextChar = pos + 1 <= max ? state.src.charCodeAt(pos + 1) : -1;

  if (prevChar === 0x20 || prevChar === 0x09 || (nextChar >= 0x30 && nextChar <= 0x39)) {
    canClose = false;
  }
  if (nextChar === 0x20 || nextChar === 0x09) {
    canOpen = false;
  }

  return { canOpen, canClose };
}

/**
 * インライン数式構文 ($...$) のパースルール関数。
 *
 * @param state - インライン状態。
 * @param silent - 検証のみを行うかどうか。
 * @returns マッチした場合は true。
 */
function mathInline(state: StateInlineLike, silent: boolean): boolean {
  if (state.src[state.pos] !== "$") {
    return false;
  }

  /** 区切り判定。 */
  const res = isValidDelim(state, state.pos);
  if (!res.canOpen) {
    if (!silent) {
      state.pending += "$";
    }
    state.pos += 1;
    return true;
  }

  /** 開始位置。 */
  const start = state.pos + 1;
  /** 探索位置。 */
  let match = start;

  while ((match = state.src.indexOf("$", match)) !== -1) {
    /** エスケープ確認位置。 */
    let pos = match - 1;
    while (state.src[pos] === "\\") {
      pos -= 1;
    }
    if ((match - pos) % 2 === 1) {
      break;
    }
    match += 1;
  }

  if (match === -1) {
    if (!silent) {
      state.pending += "$";
    }
    state.pos = start;
    return true;
  }

  if (match - start === 0) {
    if (!silent) {
      state.pending += "$$";
    }
    state.pos = start + 1;
    return true;
  }

  /** 閉じ区切り判定。 */
  const closeRes = isValidDelim(state, match);
  // 閉じの候補がインラインコードの中にある場合は、開きの `$` を本文の文字とする。
  if (!closeRes.canClose || isInsideCodeSpan(state.src.slice(start), match - start)) {
    if (!silent) {
      state.pending += "$";
    }
    state.pos = start;
    return true;
  }

  if (!silent) {
    /** トークン生成。 */
    const token = state.push("math_inline", "math", 0);
    token.markup = "$";
    token.content = state.src.slice(start, match);
  }

  state.pos = match + 1;
  return true;
}

/**
 * 数式の開きと同じ行から、閉じの `$$` を探す。エスケープした `$` は区切りとみなさない。
 *
 * @param text - 開きの `$$` より後ろの文字列。
 * @returns 閉じの位置。無ければ `-1`。
 */
function findBlockClose(text: string): number {
  /** エスケープした文字、または区切り。 */
  const token = /\\[\s\S]|\$\$/g;

  for (let found = token.exec(text); found; found = token.exec(text)) {
    if (found[0] === "$$") {
      return found.index;
    }
  }

  return -1;
}

/**
 * 閉じの `$$` と同じ行の残りの文字列を、段落として解析する。
 *
 * @param state - ブロック状態。
 * @param line - 対象の行インデックス。
 * @param end - 終了行インデックス。
 * @param textStart - 残りの文字列の開始位置。
 */
function parseTrailingText(
  state: StateBlockLike,
  line: number,
  end: number,
  textStart: number
): void {
  /** ブロック規則の一覧。末尾は段落の規則。 */
  const rules = state.md.block.ruler.getRules("");
  const originalStart = state.bMarks[line];
  const originalShift = state.tShift[line];

  // 行の開始位置を一時的にずらし、残りの文字列から段落を始める。
  state.bMarks[line] = textStart;
  state.tShift[line] = 0;
  rules[rules.length - 1](state as any, line, end, false);
  state.bMarks[line] = originalStart;
  state.tShift[line] = originalShift;
}

/**
 * 字下げの浅い行が、数式の前の箇条書きや引用を抜けて次のブロックを始めるかを判定する。
 * 直前の行から続く行は、段落と同じ条件で扱う。
 *
 * @param state - ブロック状態。
 * @param line - 対象の行インデックス。
 * @param end - 終了行インデックス。
 * @returns 数式を打ち切る場合は `true`。
 */
function endsContainer(state: StateBlockLike, line: number, end: number): boolean {
  if (state.isEmpty(line - 1)) {
    return true;
  }

  // `$$` で始まる行は、次のブロックではなく閉じの候補とする。
  if (state.src.startsWith("$$", state.bMarks[line] + state.tShift[line])) {
    return false;
  }

  // 数式の中身は段落ではないため、前の行のインラインコードや `%%` を判定に持ち込まない。
  const originalLine = state.line;
  state.line = line;
  const terminated = state.md.block.ruler
    .getRules("paragraph")
    .some((rule) => rule(state as any, line, end, true));
  state.line = originalLine;

  return terminated;
}

/**
 * ブロック数式構文 ($$...$$) のパースルール関数。
 * 開きと同じ行に閉じがあれば、後ろの文字は本文とする。
 * 閉じが無ければ、Obsidian の表示に合わせて、文書や枠の終わりまでを数式とする。
 *
 * @param state - ブロック状態。
 * @param start - 開始行インデックス。
 * @param end - 終了行インデックス。
 * @param silent - 検証のみを行うかどうか。
 * @returns マッチした場合は true。
 */
function mathBlock(state: StateBlockLike, start: number, end: number, silent: boolean): boolean {
  /** 開始行のオフセット。 */
  let pos = state.bMarks[start] + state.tShift[start];
  /** 開始行の末尾。 */
  let max = state.eMarks[start];

  if (pos + 2 > max || state.src.slice(pos, pos + 2) !== "$$") {
    return false;
  }

  // 段落の中断を判定する場合は、`state.line` が段落の側の開始行を指す。
  // 前の行から続くインラインコードや `%%` コメントの内側では、段落を中断しない。
  if (
    silent &&
    state.line < start &&
    isInsideParagraphSpan(state as unknown as ParagraphState, start, end)
  ) {
    return false;
  }

  pos += 2;
  /** 1行目の内容。 */
  let firstLine = state.src.slice(pos, max);

  if (silent) {
    return true;
  }

  /** 終了検出フラグ。 */
  let found = false;
  /** 最終行内容。 */
  let lastLine = "";
  /** 次の行。 */
  let next = start;
  /** 閉じと同じ行の、残りの文字列の開始位置。無ければ `-1`。 */
  let trailingStart = -1;

  /** 開始行の中の閉じの位置。 */
  const close = findBlockClose(firstLine);
  if (close !== -1) {
    if (firstLine.slice(close + 2).trim()) {
      trailingStart = pos + close + 2;
    }
    firstLine = firstLine.slice(0, close).trim();
    found = true;
  }

  while (!found) {
    next++;
    if (next >= end) {
      break;
    }

    pos = state.bMarks[next] + state.tShift[next];
    max = state.eMarks[next];

    if (pos < max && state.sCount[next] < state.blkIndent && endsContainer(state, next, end)) {
      break;
    }

    if (state.src.slice(pos, max).trim().slice(-2) === "$$") {
      /** 閉じ位置。 */
      const lastPos = state.src.slice(0, max).lastIndexOf("$$");
      lastLine = state.src.slice(pos, lastPos);
      found = true;
    }
  }

  // 閉じが無い場合の `next` は数式の外の行のため、読み飛ばさない。
  state.line = found ? next + 1 : next;

  /** トークン生成。 */
  const token = state.push("math_block", "math", 0);
  token.block = true;
  token.content =
    (firstLine && firstLine.trim() ? `${firstLine}\n` : "") +
    state.getLines(start + 1, next, state.tShift[start], true) +
    (lastLine && lastLine.trim() ? lastLine : "");
  token.map = [start, state.line];
  token.markup = "$$";

  if (trailingStart !== -1) {
    // 段落の中断の判定は、段落の開始行を `state.line` から読む。
    state.line = start;
    parseTrailingText(state, start, end, trailingStart);
  }

  return true;
}

/** 変換ごとの数式の描画関数。キーは markdown-it の `env`。 */
const renderers = new WeakMap<object, MathRenderer>();

/**
 * 同じ変換の中で状態を引き継いで、数式を描画する。
 *
 * @param env - 変換ごとに作られる markdown-it の `env`。
 * @param tex - 区切り記号を除いた TeX の文字列。
 * @param display - 別行立ての数式の場合は `true`。
 * @returns 描画結果の HTML 文字列。
 */
function renderWithEnv(env: object, tex: string, display: boolean): string {
  let renderer = renderers.get(env);
  if (!renderer) {
    renderer = createMathRenderer();
    renderers.set(env, renderer);
  }
  return renderer(tex, display);
}

/**
 * markdown-it 用の数式 ($...$ / $$...$$) プラグイン。数式は SVG に描画する。
 *
 * @param md - markdown-it インスタンス。
 */
export function mathPlugin(md: MarkdownItInstance): void {
  md.inline.ruler.after("escape", "math_inline", mathInline as any);
  md.block.ruler.after("blockquote", "math_block", mathBlock as any, {
    alt: ["paragraph", "reference", "blockquote", "list"],
  });

  // `env` を省いて描画規則を呼ぶ場合は、数式の間で状態を引き継がない。
  md.renderer.rules.math_inline = (tokens, idx, _options, env = {}) => {
    const svg = renderWithEnv(env, tokens[idx].content, false);
    return `<span class="math math-inline">${svg}</span>`;
  };

  md.renderer.rules.math_block = (tokens, idx, _options, env = {}) => {
    const svg = renderWithEnv(env, tokens[idx].content, true);
    return `<div class="math math-block">${svg}</div>\n`;
  };
}
