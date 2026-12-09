import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PdfExportModal, type Md2PdfPluginLike } from "../../src/ui/export-modal";
import { DEFAULT_SETTINGS } from "../../src/settings/defaults";
import { HIGHLIGHT_THEMES, MARKDOWN_THEMES } from "../../src/settings/types";
import { App, TFile } from "obsidian";
import * as compilerModule from "../../src/compiler/markdown-compiler";
import * as desktopExporterModule from "../../src/pdf/desktop-exporter";
import * as pdfSaverModule from "../../src/pdf/pdf-saver";
import * as mobileExporterModule from "../../src/pdf/mobile-exporter";
import { AppPlatform } from "../../src/utils/platform";
import { clearTikzCache, tikzEngine } from "../../src/compiler/renderers/tikz";

describe("PdfExportModal", () => {
  /** 有効なダミー PDF バイト列 (%PDF-1.4...)。 */
  const validPdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);

  /** モック App。 */
  let mockApp: App;
  /** モック TFile。 */
  let mockFile: TFile;
  /** モック Plugin。 */
  let mockPlugin: Md2PdfPluginLike;

  beforeEach(() => {
    mockApp = new App();
    /** モック TFile インスタンス。 */
    mockFile = Object.assign(new (TFile as any)(), {
      path: "documents/MyNote.md",
      name: "MyNote.md",
      basename: "MyNote",
      extension: "md",
    });
    mockPlugin = {
      app: mockApp,
      settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),
      saveSettings: vi.fn().mockResolvedValue(undefined),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("初期化と UI 構築", () => {
    it("初期化時にデフォルト設定と対象ファイルのパスが読み込まれる。", () => {
      /** モーダルインスタンス。 */
      const modal = new PdfExportModal(mockPlugin, mockFile);

      expect(modal.outputPath).toBe("documents/MyNote.pdf");
      expect(modal.format).toBe("A4");
      expect(modal.orientation).toBe("portrait");
      expect(modal.theme).toBe("github-light");
      expect(modal.highlightTheme).toBe("github");
      expect(modal.overwrite).toBe(false);
    });

    it("onOpen 呼び出しで UI コンポーネントが containerEl に生成される。", () => {
      /** モーダルインスタンス。 */
      const modal = new PdfExportModal(mockPlugin, mockFile);
      modal.onOpen();

      expect(modal.titleEl.textContent).toBe("PDF Export: MyNote");
      expect(modal.contentEl.children.length).toBeGreaterThan(0);
    });

    /**
     * 開いたモーダルから、設定名に対応するドロップダウンの選択肢の値と選択中の値を取り出す。
     *
     * @param settingName - 設定項目の名前。
     */
    const readDropdown = (settingName: string): { values: string[]; selected: string } => {
      const modal = new PdfExportModal(mockPlugin, mockFile);
      modal.onOpen();
      const item = Array.from(modal.contentEl.querySelectorAll(".setting-item")).find(
        (el) => el.querySelector(".setting-item-name")?.textContent === settingName
      );
      const select = item?.querySelector("select");
      if (!select) throw new Error(`${settingName} のドロップダウンが見つかりません。`);
      return {
        values: Array.from(select.options).map((option) => option.value),
        selected: select.value,
      };
    };

    it("Markdown テーマの選択肢が MarkdownTheme のすべての値を含む。", () => {
      const { values } = readDropdown("Markdown theme");

      expect(values).toEqual(expect.arrayContaining([...MARKDOWN_THEMES]));
    });

    it("コードハイライトテーマの選択肢が HighlightTheme のすべての値を含む。", () => {
      const { values } = readDropdown("Code highlight theme");

      expect(values).toEqual(expect.arrayContaining([...HIGHLIGHT_THEMES]));
    });

    it("設定のテーマが custom のとき、モーダルでも custom が選択された状態で開く。", () => {
      mockPlugin.settings.style.theme = "custom";

      expect(readDropdown("Markdown theme").selected).toBe("custom");
    });
  });

  describe("executeExport", () => {
    it("Markdown コンパイルから PDF 生成、Vault 保存、設定更新までのパイプラインが実行される。", async () => {
      /** レンダリング関数のモックスパイ。 */
      const compileSpy = vi
        .spyOn(compilerModule.MarkdownCompiler.prototype, "renderAsync")
        .mockResolvedValue("<p>Compiled HTML</p>");

      /** デスクトップ PDF 生成のモックスパイ。 */
      const exportPdfSpy = vi
        .spyOn(desktopExporterModule, "generateDesktopPdf")
        .mockResolvedValue(validPdfBytes);

      /** 保存関数のモックスパイ。 */
      const saveSpy = vi
        .spyOn(pdfSaverModule, "savePdfToVault")
        .mockResolvedValue("documents/MyNote.pdf");

      /** モーダルインスタンス。 */
      const modal = new PdfExportModal(mockPlugin, mockFile);
      modal.format = "A3";
      modal.theme = "github-dark";

      /** 保存先パス。 */
      const resultPath = await modal.executeExport();

      expect(resultPath).toBe("documents/MyNote.pdf");
      expect(compileSpy).toHaveBeenCalled();
      expect(exportPdfSpy).toHaveBeenCalled();
      expect(saveSpy).toHaveBeenCalled();
      expect(mockPlugin.settings.pdf.format).toBe("A3");
      expect(mockPlugin.settings.style.theme).toBe("github-dark");
      expect(mockPlugin.saveSettings).toHaveBeenCalled();
    });

    it("モバイルでは、モーダルで選んだ PDF の設定をモバイルの出力に渡す。", async () => {
      vi.spyOn(AppPlatform, "isDesktop").mockReturnValue(false);
      vi.spyOn(compilerModule.MarkdownCompiler.prototype, "renderAsync").mockResolvedValue(
        "<p>Mobile HTML</p>"
      );
      const mobileSpy = vi
        .spyOn(mobileExporterModule, "printMobileDocument")
        .mockResolvedValue(undefined);

      /** モーダルインスタンス。 */
      const modal = new PdfExportModal(mockPlugin, mockFile);
      modal.format = "A3";
      modal.orientation = "landscape";
      modal.margin = { top: "0", right: "0", bottom: "0", left: "0" };

      await modal.executeExport();

      expect(mobileSpy).toHaveBeenCalledWith(expect.stringContaining("Mobile HTML"), {
        title: "MyNote",
        layoutSettings: expect.objectContaining({
          format: "A3",
          orientation: "landscape",
          margin: { top: "0", right: "0", bottom: "0", left: "0" },
        }),
      });
    });

    it("モバイルでリモート描画を無効にした設定は、TikZ の描画に渡る。", async () => {
      clearTikzCache();
      vi.spyOn(AppPlatform, "isDesktop").mockReturnValue(false);
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(mockApp.vault, "read").mockResolvedValue("```tikz\n\\draw (0,0);\n```");
      const remoteSpy = vi.spyOn(tikzEngine, "renderRemote").mockResolvedValue("<svg></svg>");
      const mobileSpy = vi
        .spyOn(mobileExporterModule, "printMobileDocument")
        .mockResolvedValue(undefined);
      mockPlugin.settings.tikz.useRemoteOnMobile = false;

      await new PdfExportModal(mockPlugin, mockFile).executeExport();

      expect(remoteSpy).not.toHaveBeenCalled();
      expect(mobileSpy).toHaveBeenCalledWith(
        expect.stringContaining("モバイル環境でのリモート描画が無効です。"),
        expect.anything()
      );
    });

    it("モバイルの出力の失敗を通知し、設定を保存しない。", async () => {
      vi.spyOn(AppPlatform, "isDesktop").mockReturnValue(false);
      vi.spyOn(compilerModule.MarkdownCompiler.prototype, "renderAsync").mockResolvedValue(
        "<p>Mobile HTML</p>"
      );
      /** ネイティブの出力の失敗。 */
      const failure = new Error("native failure");
      vi.spyOn(mobileExporterModule, "printMobileDocument").mockRejectedValue(failure);
      const errorSpy = vi.spyOn(pdfSaverModule.PdfNotifier, "error");

      /** モーダルインスタンス。 */
      const modal = new PdfExportModal(mockPlugin, mockFile);

      await expect(modal.executeExport()).rejects.toThrow("native failure");

      expect(errorSpy).toHaveBeenCalledWith(failure);
      expect(mockPlugin.saveSettings).not.toHaveBeenCalled();
    });

    it("エクスポート中にエラーが発生した場合は例外を投げる。", async () => {
      vi.spyOn(compilerModule.MarkdownCompiler.prototype, "renderAsync").mockRejectedValue(
        new Error("Compilation Error")
      );

      /** モーダルインスタンス。 */
      const modal = new PdfExportModal(mockPlugin, mockFile);

      await expect(modal.executeExport()).rejects.toThrow("Compilation Error");
    });
  });
});
