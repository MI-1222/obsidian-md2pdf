import MarkdownIt from "markdown-it";
import { renderPlantUmlToHtml } from "../renderers/plantuml";
import type { PlantUmlRenderOptions } from "../types";

type MarkdownItInstance = ReturnType<typeof MarkdownIt>;

/** markdown-it のブロック規則の型。 */
type BlockRule = Parameters<MarkdownItInstance["block"]["ruler"]["before"]>[2];

/** 図の開始行。 */
const START_LINE = /^@startuml(?!\w)/i;

/** 図の終了行。 */
const END_LINE = /^@enduml\s*$/i;

/** コードフェンスの開始行または終了行。 */
const FENCE_LINE = /^(?:```|~~~)/;

/**
 * 指定した位置が、前の位置から続くインラインコードの内側かを調べる。
 * 対になる記号の無いバッククォートと、エスケープしたバッククォートは開始とみなさない。
 *
 * @param text - 段落の文字列。
 * @param position - 調べる位置。
 * @returns インラインコードの内側なら `true`。
 */
function isInsideCodeSpan(text: string, position: number): boolean {
  /** エスケープした文字、または連続するバッククォート。 */
  const opener = /\\[\s\S]|`+/g;

  for (let open = opener.exec(text); open && open.index < position; open = opener.exec(text)) {
    if (open[0][0] !== "`") {
      continue;
    }
    /** 開始と同じ長さの、閉じ側のバッククォートを探す正規表現。 */
    const closer = new RegExp(`(?<!\`)\`{${open[0].length}}(?!\`)`, "g");
    closer.lastIndex = opener.lastIndex;
    /** 閉じ側の一致。 */
    const close = closer.exec(text);
    if (!close) {
      continue;
    }
    if (close.index >= position) {
      return true;
    }
    opener.lastIndex = closer.lastIndex;
  }

  return false;
}

/**
 * フェンスの外に書かれた `@startuml` 〜 `@enduml` を 1 つのブロックとして扱う規則。
 *
 * 開始と終了はそれぞれ行頭に置く。次の場合は図とみなさず、本文として残す。
 *
 * - 終了行より先に、行頭のコードフェンス、次の開始行、引用や箇条書きの終わりが現れる
 * - 開始行や終了行が、字下げのコードブロックにあたる位置にある
 * - 開始行が、前の行から続くインラインコードの内側にある
 */
const plantUmlBlock: BlockRule = (state, startLine, endLine, silent) => {
  if (state.sCount[startLine] - state.blkIndent >= 4) {
    return false;
  }

  /** 指定した行の、字下げを除いた内容。 */
  const lineText = (line: number): string =>
    state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);

  if (!START_LINE.test(lineText(startLine))) {
    return false;
  }

  // 段落の中断を判定する場合は、`state.line` が段落の側の開始行を指す。
  if (silent && state.line < startLine) {
    /** 開始行より前の、同じ段落の行。 */
    const before: string[] = [];
    for (let line = startLine - 1; line >= state.line && !state.isEmpty(line); line--) {
      before.unshift(lineText(line));
    }
    /** 開始行以降の、同じ段落の行。 */
    const after: string[] = [];
    for (let line = startLine; line < endLine && !state.isEmpty(line); line++) {
      after.push(lineText(line));
    }
    if (isInsideCodeSpan([...before, ...after].join("\n"), before.join("\n").length)) {
      return false;
    }
  }

  for (let line = startLine + 1; line < endLine; line++) {
    /** 対象の行の内容。 */
    const text = lineText(line);

    if (text && state.sCount[line] < state.blkIndent) {
      return false;
    }
    if (state.sCount[line] - state.blkIndent >= 4) {
      continue;
    }
    if (FENCE_LINE.test(text) || START_LINE.test(text)) {
      return false;
    }
    if (!END_LINE.test(text)) {
      continue;
    }

    if (!silent) {
      state.line = line + 1;
      /** 図のトークン。 */
      const token = state.push("plantuml_block", "div", 0);
      token.content = state.getLines(startLine, state.line, state.sCount[startLine], false);
      token.map = [startLine, state.line];
    }
    return true;
  }

  return false;
};

/**
 * フェンスの外の `@startuml` 〜 `@enduml` を PlantUML の画像にする markdown-it プラグイン。
 * コードブロックとインラインコードの中は対象にしない。
 *
 * @param md - markdown-it インスタンス。
 * @param options - PlantUML レンダラー設定オプション。
 */
export function plantUmlBlockPlugin(
  md: MarkdownItInstance,
  options: PlantUmlRenderOptions = {}
): void {
  md.block.ruler.before("fence", "plantuml_block", plantUmlBlock, {
    alt: ["paragraph", "reference", "blockquote", "list"],
  });

  md.renderer.rules.plantuml_block = (tokens, idx) =>
    `${renderPlantUmlToHtml(tokens[idx].content, options)}\n`;
}
