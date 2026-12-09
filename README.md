# Markdown to PDF Export (`obsidian-md2pdf`)

Obsidian の Markdown ノートを、TikZ 図・Mermaid 図・PlantUML・数式・GitHub アラートなどを反映した PDF として書き出す Obsidian プラグインです。

デスクトップ版 (macOS / Windows / Linux) とモバイル版 (iOS) から書き出せます。モバイル版には Obsidian 1.15.0 以上が必要です。Android は同じ方式で書き出しますが、動作を確認していません。

---

## 主な特徴

- **TikZ のハイブリッド描画**:
  - デスクトップでは、ローカルの TeX (`uplatex` と `dvisvgm`) で SVG に変換します。
  - モバイル、またはローカルの TeX で描けなかった場合は、[tex-tikz-server](https://github.com/MI-1222/tex-tikz-server) の API で描画します。サーバーの URL を設定した場合だけ使います。
- **Mermaid のプロセス内描画**: 外部のツールを使わずに、フローチャートやシーケンス図を SVG にします。本文より広い図は本文の幅に、ページより高い図は 1 ページに縮めます。
- **PlantUML**: PlantUML サーバーが返す画像を埋め込みます。
- **数式 (MathJax 3)**: `$...$` のインライン数式と `$$...$$` のディスプレイ数式を SVG にします。本文より広い数式は本文の幅に縮めます (表の中の数式と、`\tag` の付いた数式は縮めません)。
- **Markdown の拡張記法**:
  - GitHub スタイルのアラート (`> [!NOTE]`、`> [!TIP]`、`> [!IMPORTANT]`、`> [!WARNING]`、`> [!CAUTION]`)
  - タスクリスト (チェックボックス)
  - シンタックスハイライト (`highlight.js`)
  - カスタムコンテナ (`::: info`、`::: warning`、`::: tip`、`::: details`)
  - ファイルのインクルード (`!!!include(パス)!!!`)
- **Vault 内の画像**: `![説明](images/figure.png)` のような相対パスや Vault のルートからのパスの画像を、PDF に埋め込みます。
- **PDF のレイアウト**: 用紙サイズ、向き、余白、テーマ、カスタム CSS を設定できます。

### 変換しない記法

次の記法は変換せず、文字列のまま PDF に出ます。

- Obsidian のウィキリンク `[[...]]`、埋め込み `![[...]]`、ハイライト `==...==`、タグ `#tag`、脚注 `[^1]`
- GitHub の 5 種類以外の callout (`> [!info]` など)

ノートの先頭の frontmatter と、`%% ... %%` のコメントは PDF に出しません。

---

## インストール方法

### 手動インストール

1. 本リポジトリの [Releases](../../releases) から、最新の `main.js`、`manifest.json`、`styles.css` をダウンロードする。
2. Obsidian の Vault 内に `.obsidian/plugins/obsidian-md2pdf/` フォルダを作成し、ダウンロードしたファイルを配置する。
3. Obsidian の設定 >「コミュニティプラグイン」を開き、「Markdown to PDF Export」を有効化する。

---

## 使い方

### 1. クイックエクスポート

- コマンドパレット (`Ctrl/Cmd + P`) を開き、`Export active note to PDF (Quick)` を実行する。
- 現在開いているノートを、設定画面の値で PDF にする。
  - デスクトップでは、ノートと同じフォルダに `<ノート名>.pdf` として保存する。同名のファイルがある場合は `<ノート名> (1).pdf` のように連番を付ける。
  - モバイルでは、端末の共有の画面が開く。保存先や共有先はその画面で選ぶ。

### 2. 設定モーダル付きエクスポート

- 次のいずれかで、書き出しの設定モーダルを開く。
  - コマンドパレットで `Export active note to PDF (With Modal)` を実行する。
  - リボンのアイコン (`Export note to PDF`) をクリックする。
  - ファイルの一覧やエディタの右クリックメニューで `Export to PDF` を選ぶ。
- 出力先のパス、上書きの有無、用紙サイズ、向き、余白、テーマ、ハイライトのテーマ、背景の印刷、ヘッダー・フッターの表示を指定して書き出せる。

### モバイルでの制限

モバイルでは、Obsidian の PDF 出力の機能を使います。このため、デスクトップと次の点が異なります。

- 出力先のパスと上書きの設定は使われません。PDF は共有の画面から保存します。
- 余白は、四方とも 0 の場合は余白なし、それ以外は端末の既定の余白になります。設定の値 (例: `15mm`) はそのままは反映されません。
- 背景の印刷と、ヘッダー・フッターの設定は反映されません。

---

## TikZ の描画

`tikz` のコードブロックに、`tikzpicture` 環境を書きます。

````markdown
```tikz
\begin{tikzpicture}
  \draw (0,0) circle (1cm);
\end{tikzpicture}
```
````

### ローカルの TeX (デスクトップ)

- `uplatex` と `dvisvgm` を使います。日本語を含む図には、TeX Live の日本語の環境 (`collection-langjapanese` など) が必要です。
- macOS では、Finder や Dock から起動した Obsidian でも TeX を見つけられるよう、`/Library/TeX/texbin`、`/opt/homebrew/bin`、`/usr/local/bin` を探します。これ以外の場所にある TeX は見つかりません。
- ローカルの TeX では、tex-tikz-server と同じ文書の雛形を使います。文書クラスは `jsarticle` (`standalone` 経由) で、`amsmath`、`amssymb` と、TikZ のライブラリ `arrows.meta`、`positioning`、`calc`、`backgrounds`、`quotes`、`angles`、`fpu` を読み込みます。
- `pgfplots` は、TeX に入っている場合だけ読み込みます。`pgfplots` の図 (`axis` 環境など) をローカルで描くには、`pgfplots` が必要です (BasicTeX などの小さな環境には入っていません)。

### リモートの API (tex-tikz-server)

- 設定画面でサーバーの URL を設定した場合だけ使います。URL が空のときは、ノートの内容を外部へ送りません。
- 使う場面は次の 2 つです。
  - モバイル (「モバイル環境でリモートサーバーを使用」がオンの場合)
  - デスクトップでローカルの TeX で描けなかった場合 (「PC で失敗時にリモートへフォールバック」がオンの場合)
- 図の TikZ のコードがサーバーへ送られます。

#### サーバーを使う設定

1. tex-tikz-server を起動する。起動の方法 (Docker、Cloud Run) は、[tex-tikz-server](https://github.com/MI-1222/tex-tikz-server) の README を参照する。
2. 設定画面の「サーバー URL」に、サーバーの URL (例: `https://tikz.example.com`) を入力する。プラグインは、この URL に `/api/v1/render/tikz` を付けて要求を送る。
3. 「API キー」に、サーバーに設定した API キー (サーバーの環境変数 `API_KEY` の値) を入力する。API キーは、ヘッダー `X-API-Key` で送られる。
4. 「接続テストを実行」を押す。サーバーへの接続 (`/health`) と、小さな図の描画を試す。成功すると「TikZ サーバーに接続成功しました」と表示される。

## PlantUML の描画

`plantuml` (または `puml`) のコードブロックか、コードブロックの外に書いた `@startuml` 〜 `@enduml` を、PlantUML サーバーの画像にします。図のソースは、設定した PlantUML サーバーへ送られます。既定のサーバーは `https://www.plantuml.com/plantuml` です。

---

## 記法サンプル

各機能の記法は、[examples/](examples/) のサンプルを参照してください。各サンプルには、書き出した PDF があります。

- [TikZ 描画サンプル](examples/tikz.md)
- [Mermaid 描画サンプル](examples/mermaid.md)
- [Markdown 拡張記法サンプル](examples/markdown-syntax.md)

---

## 主な設定項目

Obsidian の設定画面の「Markdown to PDF Export」タブで、次の項目を変更できます。

| カテゴリ                     | 設定項目                              | 説明                                                                                                                 | 既定値                              |
| :--------------------------- | :------------------------------------ | :------------------------------------------------------------------------------------------------------------------- | :---------------------------------- |
| **TikZ サーバー設定**        | サーバー URL                          | [tex-tikz-server](https://github.com/MI-1222/tex-tikz-server) のエンドポイントの URL。空のときはリモートで描画しない | 空                                  |
|                              | API キー                              | サーバーの認証用の API キー                                                                                          | 空                                  |
|                              | モバイル環境でリモートサーバーを使用  | モバイルでリモートの API を使うか                                                                                    | オン                                |
|                              | PC で失敗時にリモートへフォールバック | デスクトップでローカルの TeX で描けなかったときに、リモートの API を使うか                                           | オン                                |
|                              | コンパイルの制限時間 (ミリ秒)         | TeX のコンパイルの制限時間。上限は 15000                                                                             | `10000`                             |
| **PDF レイアウト設定**       | 用紙サイズ                            | `A4`、`A3`、`Letter`、`Legal`、`Tabloid`                                                                             | `A4`                                |
|                              | ページの向き                          | 縦 (`portrait`) / 横 (`landscape`)                                                                                   | `portrait`                          |
|                              | ページ余白                            | 上 / 右 / 下 / 左の余白                                                                                              | `15mm`                              |
|                              | 背景色・画像の印刷                    | 背景色や背景画像を印刷するか                                                                                         | オン                                |
|                              | ヘッダー・フッターの表示              | ヘッダーとフッターを表示するか (テンプレートは HTML で指定)                                                          | オフ                                |
| **ドキュメントスタイル設定** | Markdown テーマ                       | `GitHub Light`、`GitHub Dark`、`Tomorrow`、`Default`、`Custom` (テーマの CSS を使わない)                             | `GitHub Light`                      |
|                              | シンタックスハイライト テーマ         | `GitHub`、`Atom One Dark`、`Tomorrow`、`Default`                                                                     | `GitHub`                            |
|                              | 改行を改行タグ (`<br>`) に変換        | 段落内の単一の改行を改行として扱うか                                                                                 | オフ                                |
|                              | カスタム CSS                          | 追加で適用する CSS                                                                                                   | 空                                  |
| **外部サービス連携**         | PlantUML サーバー URL                 | PlantUML の描画サーバー                                                                                              | `https://www.plantuml.com/plantuml` |

設定画面には Google Drive の入力欄がありますが、Google Drive の画像の埋め込みは未実装です。入力した値は使われません。

---

## トラブルシューティング

TikZ の図が描けないときの確かめ方は、[docs/troubleshooting.md](docs/troubleshooting.md) を参照してください。

---

## 既知の問題

- iOS で、ページより高い Mermaid の図を書き出すと、直前の見出しだけが前のページに残る場合があります。図は 1 ページに収まります。

---

## 開発者向けガイド

### 必要要件

- Node.js 18+
- npm

### セットアップ & ビルド

```bash
# 依存関係のインストール
npm install

# 開発用ビルド (ウォッチモード)
npm run dev

# プロダクションビルド (main.js 出力)
npm run build
```

### テスト & 型チェック

```bash
# 単体テストの実行 (Vitest)
npm test

# 型チェック
npm run check

# コードフォーマット
npm run format
```

### Obsidian Vault への配置例

ビルド生成物を手元の Obsidian Vault にコピーして動作確認を行う場合の例。

```bash
cp main.js manifest.json styles.css "/path/to/your/vault/.obsidian/plugins/obsidian-md2pdf/"
```
