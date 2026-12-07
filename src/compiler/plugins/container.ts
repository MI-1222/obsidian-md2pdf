import MarkdownIt from "markdown-it";
import markdownItContainer from "markdown-it-container";

type MarkdownItInstance = ReturnType<typeof MarkdownIt>;

/** markdown-it の描画規則の型。 */
type RenderRule = NonNullable<MarkdownItInstance["renderer"]["rules"][string]>;

/** `::: 名前` で指定できるコンテナの名前。 */
const CONTAINER_NAMES = ["info", "warning", "tip", "details"];

/**
 * コンテナの開始と終了を描画する規則を作る。
 * 開始では、名前の後ろに題名があれば、本文の前に出力する。
 *
 * @param md - 題名のインライン記法の解析に使う markdown-it インスタンス。
 * @param name - コンテナの名前。
 * @returns 描画規則。
 */
function createContainerRenderer(md: MarkdownItInstance, name: string): RenderRule {
  return (tokens, idx, options, env, self) => {
    /** 開始または終了のトークン。 */
    const token = tokens[idx];
    if (token.nesting !== 1) {
      return self.renderToken(tokens, idx, options);
    }

    token.attrJoin("class", `md2pdf-container ${name}`);
    /** 開始タグ。 */
    const openTag = self.renderToken(tokens, idx, options);

    /** 名前の後ろの、解析前の題名。 */
    const source = token.info.trim().slice(name.length).trim();
    // `%%` コメントは、本文と同じくインライン規則で除く。数式や URL の中の `%%` は残る。
    const title = md.renderInline(source, env).trim();
    if (!title) {
      return openTag;
    }
    return `${openTag}<p class="md2pdf-container-title">${title}</p>\n`;
  };
}

/**
 * カスタムコンテナ (`::: info` など) を `div` にする markdown-it プラグイン。
 * 名前の後ろの文字列は題名にする。`details` も折りたたまず、常に中身を出力する。
 *
 * @param md - markdown-it インスタンス。
 */
export function containerPlugin(md: MarkdownItInstance): void {
  for (const name of CONTAINER_NAMES) {
    md.use(markdownItContainer, name, { render: createContainerRenderer(md, name) });
  }
}
