import MarkdownIt from "markdown-it";

type MarkdownItInstance = ReturnType<typeof MarkdownIt>;

/** markdown-it のコア規則の型。 */
type CoreRule = Parameters<MarkdownItInstance["core"]["ruler"]["push"]>[1];

/**
 * 見出しに、文書の中で重複しない `id` を付ける markdown-it プラグイン。
 *
 * - 同じ `id` になる見出しのうち最初のものには、`slugify` の結果をそのまま付ける。
 * - 2 つ目以降には `-1`、`-2` と連番を付ける。
 * - 連番は、別の見出しが `slugify` の結果として使う `id` を避ける。
 *
 * 見出しの文字列を書き換えるコア規則を持つプラグインより後に登録する。
 *
 * @param md - markdown-it インスタンス。
 * @param slugify - 見出しの文字列から `id` を作る関数。
 */
export function headingIdPlugin(md: MarkdownItInstance, slugify: (text: string) => string): void {
  /** 文書のすべての見出しに `id` を付ける規則。 */
  const assignHeadingIds: CoreRule = (state) => {
    /** 見出しの開始トークンと、連番を付ける前の `id` の組。 */
    const headings = state.tokens.flatMap((token, index) => {
      if (token.type !== "heading_open") {
        return [];
      }

      /** 見出しの文字列。装飾の記号を除き、画像は代替テキストにする。 */
      const title = (state.tokens[index + 1].children ?? []).map((child) => child.content).join("");
      return [{ token, slug: slugify(title) }];
    });

    // 後ろの見出しの `id` を連番が先に使わないよう、すべて予約する。
    /** 使用済みか予約済みの `id`。 */
    const reserved = new Set(headings.map(({ slug }) => slug));
    /** 最初の見出しに割り当て済みの、連番を付ける前の `id`。 */
    const assigned = new Set<string>();

    for (const { token, slug } of headings) {
      /** この見出しに付ける `id`。 */
      let id = slug;
      if (assigned.has(slug)) {
        for (let count = 1; reserved.has(id); count++) {
          id = `${slug}-${count}`;
        }
        reserved.add(id);
      }
      assigned.add(slug);
      token.attrSet("id", id);
    }
  };

  md.core.ruler.push("heading_id", assignHeadingIds);
}
