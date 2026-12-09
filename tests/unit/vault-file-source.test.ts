import { describe, expect, it, vi } from "vitest";
import { App, TFile } from "obsidian";
import { createVaultFileSource } from "../../src/utils/vault-file-source";

/** 指定した検索の結果を返す Vault を作る。 */
function createVault(entry: unknown) {
  const vault = (new App() as any).vault;
  vault.getAbstractFileByPath = vi.fn(() => entry);
  vault.read = vi.fn(async () => "内容");
  return vault;
}

/** 指定した Vault を読む手段を作る。 */
function createSource(vault: any) {
  return createVaultFileSource({ vault, metadataCache: (new App() as any).metadataCache }, "n.md");
}

/** 画像の検索の結果を指定して、読み込みの手段と呼び出しの記録を作る。 */
function createImageSource(linked: unknown, entry: unknown = null) {
  const app = new App() as any;
  app.metadataCache.getFirstLinkpathDest = vi.fn(() => linked);
  app.vault.getAbstractFileByPath = vi.fn(() => entry);
  app.vault.readBinary = vi.fn(async () => new Uint8Array([1, 2, 3]).buffer);
  return { app, source: createVaultFileSource(app, "dir/note.md") };
}

/** 指定したパスの TFile を作る。 */
function createFile(path: string): any {
  return new (TFile as any)(path);
}

describe("createVaultFileSource", () => {
  it("Vault に登録されたファイルの読み込みに成功。", async () => {
    const file = new (TFile as any)("dir/a.md");
    const vault = createVault(file);

    expect(await createSource(vault).readText("dir/a.md")).toBe("内容");
    expect(vault.getAbstractFileByPath).toHaveBeenCalledWith("dir/a.md");
    expect(vault.read).toHaveBeenCalledWith(file);
  });

  it("区切りを `/` にそろえて検索することに成功。", async () => {
    const vault = createVault(null);

    await createSource(vault).readText("dir\\a.md");

    expect(vault.getAbstractFileByPath).toHaveBeenCalledWith("dir/a.md");
  });

  it.each([
    ["登録の無いパス", null],
    ["フォルダ", { path: "dir" }],
  ])("%sを読まずに null を返すことに成功。", async (_name, entry) => {
    const vault = createVault(entry);

    expect(await createSource(vault).readText("dir")).toBeNull();
    expect(vault.read).not.toHaveBeenCalled();
  });

  it.each([
    ".obsidian/app.json",
    "dir/.hidden/a.md",
    "dir/.env",
    "dir\\.env",
    "../secret.md",
    "dir/../secret.md",
  ])("隠しパス %s を検索せずに null を返すことに成功。", async (path) => {
    const vault = createVault(new (TFile as any)(path));

    expect(await createSource(vault).readText(path)).toBeNull();
    expect(vault.getAbstractFileByPath).not.toHaveBeenCalled();
    expect(vault.read).not.toHaveBeenCalled();
  });
});

describe("createVaultFileSource の画像", () => {
  it("ノートを基準にした検索で見つけた画像を、data URL にすることに成功。", async () => {
    const file = createFile("attachments/pic.png");
    const { app, source } = createImageSource(file);

    expect(await source.readImage!("dir/pic.png", "pic.png")).toBe("data:image/png;base64,AQID");
    expect(app.metadataCache.getFirstLinkpathDest).toHaveBeenCalledWith("pic.png", "dir/note.md");
    expect(app.vault.readBinary).toHaveBeenCalledWith(file);
  });

  it("解決したパスにもファイルがある場合に、検索の結果を読むことに成功。", async () => {
    const linked = createFile("attachments/pic.png");
    const { app, source } = createImageSource(linked, createFile("dir/pic.png"));

    await source.readImage!("dir/pic.png", "pic.png");

    expect(app.vault.readBinary.mock.calls).toEqual([[linked]]);
  });

  it.each([
    ["画像でないファイル", "dir/secret.md"],
    ["隠しフォルダのファイル", ".trash/x.png"],
  ])("検索で見つけた%sを読まずに null を返すことに成功。", async (_name, path) => {
    const { app, source } = createImageSource(createFile(path));

    expect(await source.readImage!("dir/x.png", "x.png")).toBeNull();
    expect(app.vault.readBinary).not.toHaveBeenCalled();
  });

  it("検索で見つからない画像を、解決したパスで読むことに成功。", async () => {
    const file = createFile("pic.png");
    const { app, source } = createImageSource(null, file);

    expect(await source.readImage!("pic.png", "../pic.png")).toBe("data:image/png;base64,AQID");
    expect(app.vault.getAbstractFileByPath).toHaveBeenCalledWith("pic.png");
    expect(app.vault.readBinary).toHaveBeenCalledWith(file);
  });

  it.each([
    ["a.png", "image/png"],
    ["a.jpg", "image/jpeg"],
    ["a.jpeg", "image/jpeg"],
    ["a.gif", "image/gif"],
    ["a.webp", "image/webp"],
    ["a.svg", "image/svg+xml"],
    ["a.bmp", "image/bmp"],
    ["a.avif", "image/avif"],
    ["A.PNG", "image/png"],
  ])("%s の MIME タイプを %s にすることに成功。", async (name, type) => {
    const { source } = createImageSource(createFile(name));

    expect(await source.readImage!(name, name)).toBe(`data:${type};base64,AQID`);
  });

  it.each([
    ["登録の無いパス", null],
    ["フォルダ", { path: "dir/x.png" }],
    ["画像でないファイル", createFile("dir/secret.md")],
    ["拡張子の無いファイル", createFile("dir/png")],
    ["オブジェクトの持つ名前の拡張子", createFile("dir/x.constructor")],
    ["隠しフォルダで見つかったファイル", createFile(".trash/x.png")],
  ])("%sを読まずに null を返すことに成功。", async (_name, entry) => {
    const { app, source } = createImageSource(null, entry);

    expect(await source.readImage!("dir/x.png", "x.png")).toBeNull();
    expect(app.vault.readBinary).not.toHaveBeenCalled();
  });

  it.each([".obsidian/icon.png", "dir/.hidden/a.png", "dir/.a.png"])(
    "隠しパス %s を検索せずに null を返すことに成功。",
    async (path) => {
      const { app, source } = createImageSource(createFile("a.png"), createFile(path));

      expect(await source.readImage!(path, path)).toBeNull();
      expect(app.metadataCache.getFirstLinkpathDest).not.toHaveBeenCalled();
      expect(app.vault.getAbstractFileByPath).not.toHaveBeenCalled();
      expect(app.vault.readBinary).not.toHaveBeenCalled();
    }
  );
});
