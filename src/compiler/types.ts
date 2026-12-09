/**
 * Mermaid レンダラーのオプション設定。
 */
export interface MermaidRenderOptions {
  /**
   * Mermaid のカラーテーマ。
   * @default 'default'
   */
  theme?: "default" | "dark" | "forest" | "neutral" | "base";

  /**
   * ダークモードを適用するかどうか。
   * @default false
   */
  darkMode?: boolean;
}

/** PlantUML レンダラーのオプション設定。 */
export interface PlantUmlRenderOptions {
  /**
   * PlantUML レンダリングサーバーの URL。
   * @default 'https://www.plantuml.com/plantuml'
   */
  serverUrl?: string;

  /**
   * 出力画像フォーマット ('svg' または 'png')。
   * @default 'svg'
   */
  format?: "svg" | "png";
}

/** TikZ レンダラーのオプション設定。 */
export interface TikzRenderOptions {
  /** TikZ レンダリングサーバーのエンドポイント URL。 */
  serverUrl?: string;

  /** API 認証キー (任意)。 */
  apiKey?: string;

  /** 追加のプリアンブル (LaTeX パッケージや TikZ ライブラリ指定)。 */
  preamble?: string;

  /**
   * TeX のコンパイルの制限時間 (ミリ秒)。
   * リモートでは 1000〜15000 に収めて送り、その値に 5000 を足した時間で応答待ちを打ち切る。
   * ローカルでは、コマンド 1 回ごとの制限時間としてそのまま使う。
   */
  timeoutMs?: number;

  /** デスクトップ環境でローカル TeX 実行を優先するかどうか。 */
  preferLocalOnDesktop?: boolean;

  /** デスクトップ環境でローカル実行に失敗した場合にリモートへフォールバックするかどうか。 */
  fallbackToRemoteOnPc?: boolean;

  /**
   * モバイル環境でリモートサーバーを使用するかどうか。
   * false の場合、デスクトップ以外では要求を送らず、エラー表示にする。デスクトップには影響しない。
   * @default true
   */
  useRemoteOnMobile?: boolean;
}

/**
 * MarkdownCompiler の初期化およびコンパイル時オプション。
 */
export interface MarkdownCompilerOptions {
  /**
   * Markdown 内の単一改行を <br> タグに変換するかどうか。
   * @default false
   */
  breaks?: boolean;

  /**
   * HTML タグの入力を許可するかどうか。
   * @default true
   */
  html?: boolean;

  /**
   * URL テキストを自動的にハイパーリンクに変換するかどうか。
   * @default true
   */
  linkify?: boolean;

  /**
   * 引用符やダッシュなどのタイポグラフィ整形を有効にするかどうか。
   * 有効にすると、`"`、`--`、`(c)` などが Obsidian の表示と異なる文字になる。
   * @default false
   */
  typographer?: boolean;

  /**
   * ファイルインクルードのルートディレクトリまたは基準パス。
   */
  currentFilePath?: string;

  /**
   * ファイルインクルード時のカスタムファイルリーダー関数。
   * Obsidian Vault やファイルシステムからの読み込みを差し替え可能にする。
   */
  fileReader?: (path: string) => string;

  /**
   * 画像の `src` を差し替える関数。引数は markdown-it が出力する `src` で、
   * 戻り値が `undefined` の画像は変えない。HTML で書いた `<img>` は対象にしない。
   */
  imageResolver?: (src: string) => string | undefined;

  /**
   * Mermaid レンダリング設定オプション。
   */
  mermaid?: MermaidRenderOptions;

  /** PlantUML レンダリング設定オプション。 */
  plantuml?: PlantUmlRenderOptions;

  /** TikZ レンダリング設定オプション。 */
  tikz?: TikzRenderOptions;
}

/**
 * Markdown コンパイル結果。
 */
export interface RenderResult {
  /**
   * 変換された HTML 文字列。
   */
  html: string;
}
