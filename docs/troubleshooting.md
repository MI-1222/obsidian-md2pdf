# トラブルシューティング

Markdown to PDF Export (`obsidian-md2pdf`) で、TikZ の図が描けないときの確かめ方をまとめます。TikZ を描く経路 (ローカルの TeX とリモートの API) と設定は、[README](../README.md) を参照してください。

## TikZ の図の位置にエラーが出る

TikZ の図が描けないときは、図の位置に `TikZ Render Error:` で始まる文言と、図のコードが出ます。主な文言と、その意味は次のとおりです。

### `TikZ サーバーが未設定です。…`

- モバイルでは、設定の「サーバー URL」が空です。
- デスクトップでは、ローカルの TeX で描けずにリモートの API へ切り替えた後、「サーバー URL」が空だったことを示します。ローカルの TeX で描けなかった理由は、開発者ツールのコンソール (macOS は `Cmd + Option + I`、Windows と Linux は `Ctrl + Shift + I`) に `Local TikZ rendering failed, falling back to remote server` として出ます。

### `Command failed: …`

`uplatex` か `dvisvgm` のコマンドが続きます。設定の「PC で失敗時にリモートへフォールバック」がオフで、ローカルの TeX で描けなかったことを示します。TeX のエラーの内容は表示されません。

### `TikZ compilation failed: …`

tex-tikz-server で、TeX のコンパイルに失敗したことを示します。サーバーが TeX のログを返した場合は、続けて表示されます。

### `TikZ サーバーから応答がありません (…ms で打ち切り)`

tex-tikz-server が、設定の「コンパイルの制限時間」に 5000 ミリ秒を足した時間内に応答しなかったことを示します。図は 1 つずつ描くため、図ごとにこの時間だけ待ちます。

## ローカルの TeX で描いた図だけ、日本語の文字が欠ける

この場合、エラーは出ません。

ローカルの TeX は、TeX Live の日本語のフォントの対応表 `kanjix.map` を使います。見つからないと、日本語の文字を描かずに続けます。ターミナルで次を実行し、ファイルのパスが表示されるか確かめてください。

```bash
kpsewhich kanjix.map
```
