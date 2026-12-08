import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { printMobileDocument, saveMobileHtmlToVault } from "../../src/pdf/mobile-exporter";
import { requireApiVersion, type App } from "obsidian";
import { DEFAULT_SETTINGS } from "../../src/settings/defaults";

describe("mobile-exporter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("printMobileDocument", () => {
    /** ネイティブの PDF 出力のモック。 */
    let printToPdf: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      printToPdf = vi.fn().mockResolvedValue(undefined);
      vi.mocked(requireApiVersion).mockReturnValue(true);
      vi.stubGlobal("Capacitor", { Plugins: { App: { printToPdf } } });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("ネイティブの printToPdf に題名、HTML、用紙の設定を渡すこと。", async () => {
      await printMobileDocument("<html><body><h1>Mobile Test</h1></body></html>", {
        title: "MyNote",
        layoutSettings: { ...DEFAULT_SETTINGS.pdf, format: "Letter", orientation: "landscape" },
      });

      expect(printToPdf).toHaveBeenCalledTimes(1);
      expect(printToPdf).toHaveBeenCalledWith({
        title: "MyNote",
        pageSize: "Letter",
        landscape: true,
        marginsType: 0,
        html: "<html><body><h1>Mobile Test</h1></body></html>",
        baseUrl: document.baseURI,
      });
    });

    it("レイアウトの指定が無い場合は A4 の縦、既定の余白にすること。", async () => {
      await printMobileDocument("<p>a</p>", { title: "t" });

      expect(printToPdf).toHaveBeenCalledWith(
        expect.objectContaining({ pageSize: "A4", landscape: false, marginsType: 0 })
      );
    });

    /** 指定の余白で書き出し、ネイティブへ渡った `marginsType` を返す。 */
    const marginsTypeFor = async ([top, right, bottom, left]: string[]): Promise<unknown> => {
      await printMobileDocument("<p>a</p>", {
        title: "t",
        layoutSettings: { margin: { top, right, bottom, left } },
      });
      return printToPdf.mock.calls[0][0].marginsType;
    };

    it.each([
      { name: "単位なし", margin: ["0", "0", "0", "0"] },
      { name: "単位あり", margin: ["0mm", "0in", "0cm", "0px"] },
      { name: "小数と空白と大文字", margin: [" 0.0mm ", ".0in", "0.MM", "0 pt"] },
      { name: "相対の単位", margin: ["0em", "0rem", "0ex", "0ch"] },
      { name: "割合と Q と pc", margin: ["0%", "0Q", "0pc", "0"] },
      { name: "符号付き", margin: ["-0", "+0", "-0.0mm", "+.0in"] },
    ])("四方の余白が 0 ($name) の場合は、余白なしを指定すること。", async ({ margin }) => {
      expect(await marginsTypeFor(margin)).toBe(1);
    });

    it.each([
      { name: "上だけ 0 でない", margin: ["1mm", "0", "0", "0"] },
      { name: "右だけ 0 でない", margin: ["0", "10mm", "0", "0"] },
      { name: "下だけ 0 でない", margin: ["0", "0", "0.5in", "0"] },
      { name: "左だけ 0 でない", margin: ["0", "0", "0", "100mm"] },
      { name: "空文字は未指定の扱い", margin: ["", "0", "0", "0"] },
      { name: "単位だけの値", margin: ["mm", "0", "0", "0"] },
      { name: "符号だけの値", margin: ["-", "0", "0", "0"] },
      { name: "単位でない文字が続く", margin: ["0abc", "0", "0", "0"] },
      { name: "calc を使う", margin: ["calc(0mm)", "0", "0", "0"] },
    ])("余白が $name 場合は、既定の余白を指定すること。", async ({ margin }) => {
      expect(await marginsTypeFor(margin)).toBe(0);
    });

    it("Obsidian が 1.15.0 より古い場合は呼ばずに失敗すること。", async () => {
      vi.mocked(requireApiVersion).mockReturnValue(false);

      await expect(printMobileDocument("<p>a</p>", { title: "t" })).rejects.toThrow(
        "Obsidian 1.15.0 以上が必要です。"
      );
      expect(requireApiVersion).toHaveBeenCalledWith("1.15.0");
      expect(printToPdf).not.toHaveBeenCalled();
    });

    it.each([
      { name: "Capacitor が無い", capacitor: undefined },
      { name: "Plugins が無い", capacitor: {} },
      { name: "App が無い", capacitor: { Plugins: {} } },
    ])("$name 場合は失敗すること。", async ({ capacitor }) => {
      vi.stubGlobal("Capacitor", capacitor);

      await expect(printMobileDocument("<p>a</p>", { title: "t" })).rejects.toThrow(
        "PDF の書き出し機能を呼び出せません。"
      );
    });

    it("ネイティブの呼び出しの失敗を呼び出し元へ伝えること。", async () => {
      printToPdf.mockRejectedValue(new Error("not implemented"));

      await expect(printMobileDocument("<p>a</p>", { title: "t" })).rejects.toThrow(
        "not implemented"
      );
    });
  });

  describe("saveMobileHtmlToVault", () => {
    it("HTML ファイルを Vault に保存し、通知を表示すること。", async () => {
      /** 保存済みファイルマップ。 */
      const files: Record<string, string> = {};
      /** ディレクトリセット。 */
      const directories = new Set<string>();

      /** モック App インスタンス。 */
      const mockApp = {
        vault: {
          adapter: {
            exists: vi.fn(async (path: string) => {
              return !!files[path] || directories.has(path);
            }),
            write: vi.fn(async (path: string, data: string) => {
              files[path] = data;
            }),
            mkdir: vi.fn(async (path: string) => {
              directories.add(path);
            }),
          },
        },
      } as unknown as App;

      /** 保存先パス。 */
      const resultPath = await saveMobileHtmlToVault(
        mockApp,
        "exports/report.html",
        "<html><body>Vault Report</body></html>",
        { overwrite: false, showNotice: true }
      );

      expect(resultPath).toBe("exports/report.html");
      expect(files["exports/report.html"]).toBe("<html><body>Vault Report</body></html>");
      expect(mockApp.vault.adapter.mkdir).toHaveBeenCalledWith("exports");
    });

    it("重複ファイルが存在する場合に連番を付与して保存すること。", async () => {
      /** 保存済みファイルマップ。 */
      const files: Record<string, string> = {
        "report.html": "old content",
      };

      /** モック App インスタンス。 */
      const mockApp = {
        vault: {
          adapter: {
            exists: vi.fn(async (path: string) => {
              return !!files[path];
            }),
            write: vi.fn(async (path: string, data: string) => {
              files[path] = data;
            }),
            mkdir: vi.fn(async () => {}),
          },
        },
      } as unknown as App;

      /** 保存先パス。 */
      const resultPath = await saveMobileHtmlToVault(mockApp, "report.html", "new content", {
        overwrite: false,
        showNotice: false,
      });

      expect(resultPath).toBe("report (1).html");
      expect(files["report (1).html"]).toBe("new content");
    });
  });
});
