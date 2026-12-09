import type { HighlightTheme, MarkdownTheme } from "./types";

/**
 * Markdown テーマのドロップダウンの選択肢 (値と表示名)。
 *
 * `Record<MarkdownTheme, string>` のため、テーマを足して表示名を書き忘れると型検査で失敗する。
 * 設定画面と書き出しモーダルの両方がこの一覧を使う。
 */
export const MARKDOWN_THEME_OPTIONS: Readonly<Record<MarkdownTheme, string>> = {
  "github-light": "GitHub Light",
  "github-dark": "GitHub Dark",
  tomorrow: "Tomorrow",
  default: "Default",
  custom: "Custom",
};

/**
 * シンタックスハイライトのテーマのドロップダウンの選択肢 (値と表示名)。
 *
 * `Record<HighlightTheme, string>` のため、テーマを足して表示名を書き忘れると型検査で失敗する。
 * 設定画面と書き出しモーダルの両方がこの一覧を使う。
 */
export const HIGHLIGHT_THEME_OPTIONS: Readonly<Record<HighlightTheme, string>> = {
  github: "GitHub",
  "atom-one-dark": "Atom One Dark",
  tomorrow: "Tomorrow",
  default: "Default",
};
