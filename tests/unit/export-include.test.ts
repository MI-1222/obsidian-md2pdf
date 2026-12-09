import { afterEach, describe, expect, it, vi } from "vitest";
import { App, TFile } from "obsidian";
import Md2PdfPlugin from "../../src/main";
import { PdfExportModal } from "../../src/ui/export-modal";
import { DEFAULT_SETTINGS } from "../../src/settings/defaults";
import * as desktopExporterModule from "../../src/pdf/desktop-exporter";
import * as pdfSaverModule from "../../src/pdf/pdf-saver";

/** 書き出すノートのパス。 */
const NOTE_PATH = "notes/Guide.md";

/** 指定したパスの TFile を作る。 */
function createFile(path: string): any {
  return new (TFile as any)(path);
}

/** 指定した内容のファイルと、リンクの検索の結果を持つ App を作る。 */
function createApp(files: Record<string, string>, links: Record<string, string> = {}) {
  const app = new App() as any;
  const read = vi.fn(async (file: { path: string }) => files[file.path]);
  app.vault.read = read;
  app.vault.getAbstractFileByPath = (path: string) => (path in files ? createFile(path) : null);
  const readBinary = vi.fn(
    async (file: { path: string }) => new TextEncoder().encode(files[file.path]).buffer
  );
  app.vault.readBinary = readBinary;
  const findLink = vi.fn((linkpath: string, _sourcePath: string) =>
    linkpath in links ? createFile(links[linkpath]) : null
  );
  app.metadataCache.getFirstLinkpathDest = findLink;
  return { app, read, readBinary, findLink };
}

/** 即時の書き出しとモーダルの書き出し。 */
const EXPORT_PATHS: [string, (app: any) => Promise<unknown>][] = [
  [
    "即時の書き出し",
    (app) => new Md2PdfPlugin(app, {} as any).exportFileQuick(createFile(NOTE_PATH)),
  ],
  [
    "モーダルの書き出し",
    (app) =>
      new PdfExportModal(
        {
          app,
          settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),
          saveSettings: async () => {},
        },
        createFile(NOTE_PATH)
      ).executeExport(),
  ],
];

describe.each(EXPORT_PATHS)("%sの Vault のファイル", (_name, runExport) => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** 書き出して、PDF の生成に渡った HTML の本文と、読んだファイルのパスを返す。 */
  async function exportNote(files: Record<string, string>, links?: Record<string, string>) {
    const generate = vi
      .spyOn(desktopExporterModule, "generateDesktopPdf")
      .mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46]));
    vi.spyOn(pdfSaverModule, "savePdfToVault").mockResolvedValue("notes/Guide.pdf");
    const { app, read, readBinary, findLink } = createApp(files, links);

    await runExport(app);

    const html = generate.mock.calls[0][0];
    return {
      body: html.slice(html.indexOf("<body")),
      readPaths: read.mock.calls.map(([file]) => file.path),
      imagePaths: readBinary.mock.calls.map(([file]) => file.path),
      linkSearches: findLink.mock.calls,
    };
  }

  it("ノートのフォルダを基準に、入れ子のインクルードを展開することに成功。", async () => {
    const { body, readPaths } = await exportNote({
      [NOTE_PATH]: "# 見出し\n\n!!!include(parts/a.md)!!!",
      "notes/parts/a.md": "内容A\n\n!!!include(b.md)!!!",
      "notes/b.md": "内容B",
    });

    expect(body).toContain("<p>内容A</p>\n<p>内容B</p>");
    expect(body).not.toContain("!!!include");
    expect(readPaths).toEqual([NOTE_PATH, "notes/parts/a.md", "notes/b.md"]);
  });

  it.each([
    ["Vault の外", "../../secret.md", "secret.md"],
    ["隠しフォルダ", "/.obsidian/plugins/x/data.json", ".obsidian/plugins/x/data.json"],
    ["隠しファイル", ".env", "notes/.env"],
  ])("%sを読まずに、失敗を表示することに成功。", async (_case, reference, target) => {
    const { body, readPaths } = await exportNote({
      [NOTE_PATH]: `!!!include(${reference})!!!`,
      [target]: "秘密の値",
    });

    expect(readPaths).toEqual([NOTE_PATH]);
    expect(body).not.toContain("秘密の値");
    expect(body).toContain('class="md2pdf-include-error"');
  });

  it("循環する参照を表示して書き出すことに成功。", async () => {
    const { body } = await exportNote({
      [NOTE_PATH]: "!!!include(a.md)!!!",
      "notes/a.md": "内容A\n\n!!!include(a.md)!!!",
    });

    expect(body).toContain("<p>内容A</p>");
    expect(body).toContain("インクルードが循環しています: a.md</span>");
  });

  it("存在しないファイルがあっても、失敗を表示して書き出すことに成功。", async () => {
    const { body } = await exportNote({
      [NOTE_PATH]: "!!!include(none.md)!!!\n\n後の本文",
    });

    expect(body).toContain('class="md2pdf-include-error"');
    expect(body).toContain("<p>後の本文</p>");
  });

  it("相対パスの画像と、インクルード先の画像を data URL にすることに成功。", async () => {
    const { body, imagePaths, linkSearches } = await exportNote({
      [NOTE_PATH]: "![a](<添付 画像/図.png>)\n\n!!!include(parts/a.md)!!!",
      "notes/parts/a.md": "![b](b.svg)",
      "notes/添付 画像/図.png": "png",
      "notes/b.svg": "<svg/>",
    });

    expect(body).toContain(`src="data:image/png;base64,${btoa("png")}"`);
    expect(body).toContain(`src="data:image/svg+xml;base64,${btoa("<svg/>")}"`);
    expect(imagePaths).toEqual(["notes/添付 画像/図.png", "notes/b.svg"]);
    expect(linkSearches).toEqual([
      ["添付 画像/図.png", NOTE_PATH],
      ["b.svg", NOTE_PATH],
    ]);
  });

  it("リンクの検索で見つけた、別のフォルダの画像を data URL にすることに成功。", async () => {
    const { body, imagePaths } = await exportNote(
      { [NOTE_PATH]: "![a](pic.png)", "attachments/pic.png": "png" },
      { "pic.png": "attachments/pic.png" }
    );

    expect(body).toContain(`src="data:image/png;base64,${btoa("png")}"`);
    expect(imagePaths).toEqual(["attachments/pic.png"]);
  });

  it("外部の URL を検索せず、見つからない画像とともに変えないことに成功。", async () => {
    const { body, imagePaths, linkSearches } = await exportNote({
      [NOTE_PATH]: "![a](https://example.com/x.png)\n\n![b](none.png)",
    });

    expect(body).toContain('src="https://example.com/x.png"');
    expect(body).toContain('src="none.png"');
    expect(imagePaths).toEqual([]);
    expect(linkSearches).toEqual([["none.png", NOTE_PATH]]);
  });
});
