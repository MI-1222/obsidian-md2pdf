import { afterEach, describe, expect, it, vi } from "vitest";
import {
  collectVaultResources,
  findImageSources,
  MarkdownCompiler,
  resolveVaultPath,
  type VaultFileSource,
} from "@/compiler";

/** 指定した内容だけを持つ Vault の読み込み手段を作る。 */
function createSource(files: Record<string, string>) {
  return {
    readText: vi.fn(async (path: string): Promise<string | null> => files[path] ?? null),
  };
}

/** 画像の読み込みも持つ手段を作る。 */
function createImageSource(images: Record<string, string>, files: Record<string, string> = {}) {
  return {
    ...createSource(files),
    readImage: vi.fn(
      async (path: string, _linkpath: string): Promise<string | null> => images[path] ?? null
    ),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("resolveVaultPath", () => {
  it.each([
    ["同じフォルダ", "dir/note.md", "a.md", "dir/a.md"],
    ["ルートのノート", "note.md", "a.md", "a.md"],
    ["下のフォルダ", "dir/note.md", "sub/a.md", "dir/sub/a.md"],
    ["`./` 付き", "dir/note.md", "./a.md", "dir/a.md"],
    ["親フォルダ", "dir/sub/note.md", "../a.md", "dir/a.md"],
    ["ちょうどルートまで戻る", "dir/sub/note.md", "../../a.md", "a.md"],
    ["途中の `..`", "dir/note.md", "sub/../a.md", "dir/a.md"],
    ["連続する区切り", "dir/note.md", "sub//a.md", "dir/sub/a.md"],
    ["Vault のルートから", "dir/sub/note.md", "/assets/a.md", "assets/a.md"],
    ["バックスラッシュ", "dir/sub/note.md", "..\\a.md", "dir/a.md"],
    ["前後の空白", "dir/note.md", "  a.md  ", "dir/a.md"],
    ["日本語と空白", "資料/ノート.md", "添付 画像/図 1.png", "資料/添付 画像/図 1.png"],
    ["`..` で始まる名前", "dir/note.md", "..a.md", "dir/..a.md"],
  ])("%sのパスの解決に成功。", (_name, notePath, reference, expected) => {
    expect(resolveVaultPath(notePath, reference)).toBe(expected);
  });

  it.each([
    ["空文字列", "dir/note.md", ""],
    ["空白だけ", "dir/note.md", "   "],
    ["ルートより上", "note.md", "../a.md"],
    ["深くルートより上", "dir/note.md", "../../a.md"],
    ["一度下りてから外へ出る", "note.md", "sub/../../a.md"],
    ["外へ出てから戻る", "note.md", "../vault/a.md"],
    ["ルートからの指定で外へ出る", "dir/note.md", "/../a.md"],
    ["バックスラッシュで外へ出る", "note.md", "..\\a.md"],
    ["ルート自体", "dir/note.md", ".."],
    ["区切りだけ", "dir/note.md", "/"],
    ["http の URL", "dir/note.md", "https://example.com/a.md"],
    ["data URL", "dir/note.md", "data:image/png;base64,AA=="],
    ["file の URL", "dir/note.md", "file:///etc/hosts"],
    ["Windows のドライブ", "dir/note.md", "C:\\Users\\a.md"],
    ["スキームを省いた URL", "dir/note.md", "//example.com/a.md"],
    ["ルート指定の後ろのドライブ名", "dir/note.md", "/C:/Users/a.md"],
    ["`./` の後ろのドライブ名", "note.md", "./C:/a.md"],
    ["UNC パス", "dir/note.md", "\\\\server\\share\\a.md"],
  ])("%sの拒否に成功。", (_name, notePath, reference) => {
    expect(resolveVaultPath(notePath, reference)).toBeNull();
  });
});

describe("findImageSources", () => {
  it.each([
    ["画像なし", "本文と [リンク](a.md)", []],
    ["空の本文", "", []],
    ["相対パス", "![a](img/x.png)", ["img/x.png"]],
    ["参照形式", "![a][r]\n\n[r]: img/x.png", ["img/x.png"]],
    ["日本語の名前", "![a](写真.png)", ["%E5%86%99%E7%9C%9F.png"]],
    ["山括弧で囲んだ空白", "![a](<my pic.png>)", ["my%20pic.png"]],
    ["重複と順序", "![a](b.png) ![b](a.png)\n\n![c](b.png)", ["b.png", "a.png"]],
    ["リンクの中", "[![a](x.png)](https://example.com)", ["x.png"]],
    [
      "表と箇条書きと引用",
      "|![a](t.png)|\n|-|\n\n- ![a](l.png)\n\n> ![a](q.png)",
      ["t.png", "l.png", "q.png"],
    ],
    [
      "コンテナの題名と本文",
      "::: info ![a](title.png)\n![b](body.png)\n:::",
      ["title.png", "body.png"],
    ],
    ["コンテナの題名の参照形式", "::: tip ![a][r]\n本文\n:::\n\n[r]: r.png", ["r.png"]],
    ["コードブロックの中", "```\n![a](x.png)\n```", []],
    ["インラインコードの中", "`![a](x.png)`", []],
    ["コメントの中", "%% ![a](x.png) %%\n\n本文 %%![a](y.png)%%", []],
  ])("%sの画像の収集に成功。", (_name, markdown, expected) => {
    expect(findImageSources(markdown)).toEqual(expected);
  });
});

describe("collectVaultResources のインクルード", () => {
  it.each([
    ["`!!!include` の構文", "!!!include(a.md)!!!"],
    ["`:[]()` の構文", ":[説明](a.md)"],
  ])("%sで参照したファイルの収集に成功。", async (_name, markdown) => {
    const source = createSource({ "dir/a.md": "内容 A" });

    const resources = await collectVaultResources(markdown, "dir/note.md", source);

    expect(source.readText.mock.calls).toEqual([["dir/a.md"]]);
    expect(resources.readInclude("a.md")).toBe("内容 A");
  });

  it("入れ子のインクルードを、ノートのフォルダを基準に収集することに成功。", async () => {
    const source = createSource({
      "dir/sub/a.md": "A !!!include(b.md)!!!",
      "dir/b.md": "B :[c](c.md)",
      "dir/c.md": "C",
    });

    const resources = await collectVaultResources("!!!include(sub/a.md)!!!", "dir/note.md", source);
    const html = new MarkdownCompiler().render("!!!include(sub/a.md)!!!", {
      fileReader: resources.readInclude,
    });

    expect(source.readText.mock.calls).toEqual([["dir/sub/a.md"], ["dir/b.md"], ["dir/c.md"]]);
    expect(html).toBe("<p>A B C</p>\n");
  });

  it("循環するインクルードの収集が終了し、展開で循環を検出することに成功。", async () => {
    const source = createSource({
      "a.md": "A\n\n!!!include(b.md)!!!",
      "b.md": "B\n\n!!!include(a.md)!!!",
    });

    const resources = await collectVaultResources("!!!include(a.md)!!!", "note.md", source);
    const html = new MarkdownCompiler().render("!!!include(a.md)!!!", {
      fileReader: resources.readInclude,
    });

    expect(source.readText).toHaveBeenCalledTimes(2);
    expect(html).toContain("<p>A</p>");
    expect(html).toContain("<p>B</p>");
    expect(html.match(/<p>A<\/p>/g)).toHaveLength(1);
  });

  it.each([
    ["自己参照", { "a.md": "A\n\n!!!include(a.md)!!!" }, ["A"]],
    ["`:[]()` どうし", { "a.md": "A\n\n:[b](b.md)", "b.md": "B\n\n:[a](a.md)" }, ["A", "B"]],
    [
      "2 つの構文の混在",
      { "a.md": "A\n\n:[b](b.md)", "b.md": "B\n\n!!!include(a.md)!!!" },
      ["A", "B"],
    ],
    ["表記の違う自己参照", { "a.md": "A\n\n!!!include(./a.md)!!!" }, ["A", "A"]],
  ])("%sの循環で、収集と展開が終了することに成功。", async (_name, files, expected) => {
    const source = createSource(files);

    const resources = await collectVaultResources("!!!include(a.md)!!!", "note.md", source);
    const html = new MarkdownCompiler().render("!!!include(a.md)!!!", {
      fileReader: resources.readInclude,
    });

    expect(source.readText).toHaveBeenCalledTimes(Object.keys(files).length);
    expect(html.match(/(?<=<p>)[AB](?=<\/p>)/g)).toEqual(expected);
  });

  it("同じファイルの読み込みを 1 回にまとめることに成功。", async () => {
    const source = createSource({ "dir/a.md": "A" });

    const resources = await collectVaultResources(
      "!!!include(a.md)!!!\n\n!!!include(./a.md)!!!\n\n:[x](../dir/a.md)",
      "dir/note.md",
      source
    );

    expect(source.readText).toHaveBeenCalledTimes(1);
    expect(resources.readInclude("./a.md")).toBe("A");
  });

  it("frontmatter の中のインクルードを収集しないことに成功。", async () => {
    const source = createSource({ "a.md": "A" });

    await collectVaultResources('---\nref: ":[a](a.md)"\n---\n本文', "note.md", source);

    expect(source.readText).not.toHaveBeenCalled();
  });

  it.each([
    ["Vault の外", "../secret.md"],
    ["途中で外へ出るパス", "sub/../../secret.md"],
    ["URL", "https://example.com/a.md"],
  ])("%sを読まずに、引くと失敗することに成功。", async (_name, reference) => {
    const source = createSource({ "secret.md": "秘密", "../secret.md": "秘密" });

    const resources = await collectVaultResources(`!!!include(${reference})!!!`, "note.md", source);

    expect(source.readText).not.toHaveBeenCalled();
    expect(() => resources.readInclude(reference)).toThrow(/Vault 内のパスではない/);
  });

  it("存在しないファイルを引くと失敗し、ほかのファイルは収集することに成功。", async () => {
    const source = createSource({ "a.md": "A" });

    const resources = await collectVaultResources(
      "!!!include(none.md)!!!\n\n!!!include(a.md)!!!",
      "note.md",
      source
    );

    expect(() => resources.readInclude("none.md")).toThrow(/ファイルを読み込めない/);
    expect(resources.readInclude("a.md")).toBe("A");
    expect(source.readText.mock.calls).toEqual([["none.md"], ["a.md"]]);
  });

  it("読み込みの例外を警告にとどめ、収集を続けることに成功。", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const source: VaultFileSource = {
      readText: async (path) => {
        if (path === "broken.md") throw new Error("読み込みエラー");
        return "A";
      },
    };

    const resources = await collectVaultResources(
      "!!!include(broken.md)!!!\n\n!!!include(a.md)!!!",
      "note.md",
      source
    );

    expect(() => resources.readInclude("broken.md")).toThrow(/ファイルを読み込めない/);
    expect(resources.readInclude("a.md")).toBe("A");
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("空のファイルを、存在するファイルとして扱うことに成功。", async () => {
    const source = createSource({ "empty.md": "" });

    const resources = await collectVaultResources("!!!include(empty.md)!!!", "note.md", source);

    expect(resources.readInclude("empty.md")).toBe("");
    expect(source.readText).toHaveBeenCalledTimes(1);
  });
});

describe("collectVaultResources の画像", () => {
  it("相対パスの画像を収集し、出力の src で引くことに成功。", async () => {
    const source = createImageSource({ "dir/添付 画像/図.png": "data:image/png;base64,AA==" });

    const resources = await collectVaultResources(
      "![a](<添付 画像/図.png>)",
      "dir/note.md",
      source
    );
    /** 変換の出力に書かれる `src`。 */
    const src = /<img src="([^"]*)"/.exec(
      new MarkdownCompiler().render("![a](<添付 画像/図.png>)")
    )![1];

    expect(source.readImage.mock.calls).toEqual([["dir/添付 画像/図.png", "添付 画像/図.png"]]);
    expect(resources.findImage(src)).toBe("data:image/png;base64,AA==");
  });

  it("インクルード先の画像を、ノートのフォルダを基準に収集することに成功。", async () => {
    const source = createImageSource({ "dir/x.png": "url-x" }, { "dir/sub/a.md": "![a](x.png)" });

    const resources = await collectVaultResources("!!!include(sub/a.md)!!!", "dir/note.md", source);

    expect(source.readImage.mock.calls).toEqual([["dir/x.png", "x.png"]]);
    expect(resources.findImage("x.png")).toBe("url-x");
  });

  it.each([
    ["外部の URL", "![a](https://example.com/x.png)"],
    ["data URL", "![a](data:image/png;base64,AA==)"],
    ["Vault の外", "![a](../x.png)"],
    ["符号化した `..` で外へ出るパス", "![a](%2e%2e/x.png)"],
  ])("%sの画像を読まないことに成功。", async (_name, markdown) => {
    const source = { ...createSource({}), readImage: vi.fn(async () => "url") };

    const resources = await collectVaultResources(markdown, "note.md", source);
    const [src] = findImageSources(markdown);

    expect(src).toBeDefined();
    expect(source.readImage).not.toHaveBeenCalled();
    expect(resources.findImage(src)).toBeUndefined();
  });

  it("URL エンコードを戻せない src は、そのままの参照で読むことに成功。", async () => {
    const source = createImageSource({ "%ff.png": "url-ff" });

    const resources = await collectVaultResources("![a](%ff.png)", "note.md", source);

    expect(source.readImage.mock.calls).toEqual([["%ff.png", "%ff.png"]]);
    expect(resources.findImage("%ff.png")).toBe("url-ff");
  });

  it("見つからない画像と読めない画像を、未収集にすることに成功。", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const source: VaultFileSource = {
      readText: async () => null,
      readImage: async (path) => {
        if (path === "broken.png") throw new Error("読み込みエラー");
        return path === "x.png" ? "url-x" : null;
      },
    };

    const resources = await collectVaultResources(
      "![a](none.png) ![b](broken.png) ![c](x.png)",
      "note.md",
      source
    );

    expect(resources.findImage("none.png")).toBeUndefined();
    expect(resources.findImage("broken.png")).toBeUndefined();
    expect(resources.findImage("x.png")).toBe("url-x");
  });

  it("画像の読み込み手段が無い場合も、収集に成功。", async () => {
    const resources = await collectVaultResources("![a](x.png)", "note.md", createSource({}));

    expect(resources.findImage("x.png")).toBeUndefined();
  });
});
