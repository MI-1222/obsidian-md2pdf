import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { printMobileDocument, saveMobileHtmlToVault } from "../../src/pdf/mobile-exporter";
import { requireApiVersion, type App } from "obsidian";
import { DEFAULT_SETTINGS } from "../../src/settings/defaults";
import { generateHtmlDocument } from "../../src/styles/css-builder";

/** ネイティブの出力に渡せる最小の HTML 文書。 */
const MINIMAL_DOCUMENT = "<html><head></head><body><p>a</p></body></html>";

/** スクリプトを禁じる指定の要素。 */
const CSP_META = `<meta http-equiv="Content-Security-Policy" content="script-src 'none'">`;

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
      await printMobileDocument("<html><head></head><body><h1>Mobile Test</h1></body></html>", {
        title: "MyNote",
        layoutSettings: { ...DEFAULT_SETTINGS.pdf, format: "Letter", orientation: "landscape" },
      });

      expect(printToPdf).toHaveBeenCalledTimes(1);
      expect(printToPdf).toHaveBeenCalledWith({
        title: "MyNote",
        pageSize: "Letter",
        landscape: true,
        marginsType: 0,
        html: `<html><head>${CSP_META}</head><body><h1>Mobile Test</h1></body></html>`,
        baseUrl: document.baseURI,
      });
    });

    it("レイアウトの指定が無い場合は A4 の縦、既定の余白にすること。", async () => {
      await printMobileDocument(MINIMAL_DOCUMENT, { title: "t" });

      expect(printToPdf).toHaveBeenCalledWith(
        expect.objectContaining({ pageSize: "A4", landscape: false, marginsType: 0 })
      );
    });

    /** 指定の余白で書き出し、ネイティブへ渡った `marginsType` を返す。 */
    const marginsTypeFor = async ([top, right, bottom, left]: string[]): Promise<unknown> => {
      await printMobileDocument(MINIMAL_DOCUMENT, {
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

      await expect(printMobileDocument(MINIMAL_DOCUMENT, { title: "t" })).rejects.toThrow(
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

      await expect(printMobileDocument(MINIMAL_DOCUMENT, { title: "t" })).rejects.toThrow(
        "PDF の書き出し機能を呼び出せません。"
      );
    });

    /** ネイティブの出力に渡った HTML を返す。 */
    const passedHtml = (): string => printToPdf.mock.calls[0][0].html;

    it("生成した HTML 文書の head の先頭に、スクリプトを禁じる指定を足すこと。", async () => {
      const source = generateHtmlDocument("<p>本文</p>", { title: "t" });

      await printMobileDocument(source, { title: "t" });

      const parsed = new DOMParser().parseFromString(passedHtml(), "text/html");
      const first = parsed.head.firstElementChild;
      expect(first?.getAttribute("http-equiv")).toBe("Content-Security-Policy");
      expect(first?.getAttribute("content")).toBe("script-src 'none'");
      expect(passedHtml().replace(CSP_META, "")).toBe(source);
    });

    it("属性を持つ大文字の head にも指定を足し、本文の head の文字列は変えないこと。", async () => {
      await printMobileDocument('<HTML><HEAD lang="ja"></HEAD><body><head></body></HTML>', {
        title: "t",
      });

      expect(passedHtml()).toBe(
        `<HTML><HEAD lang="ja">${CSP_META}</HEAD><body><head></body></HTML>`
      );
    });

    it.each([
      { name: "head が無い", html: "<p>a</p>" },
      { name: "head の位置に header 要素がある", html: "<html><header>a</header></html>" },
      { name: "本文にだけ head の文字列がある", html: "<html><body><head></body></html>" },
      { name: "head の前のコメントに head の文字列がある", html: "<html><!-- <head> --><head>" },
      { name: "head より前に別の要素がある", html: "<html><script></script><head></head></html>" },
      { name: "先頭が html でない", html: "<p>a</p><html><head></head></html>" },
    ])("$name HTML は、指定を足せないため出力しないこと。", async ({ html }) => {
      await expect(printMobileDocument(html, { title: "t" })).rejects.toThrow(
        "スクリプトを禁止できないため"
      );
      expect(printToPdf).not.toHaveBeenCalled();
    });

    it("ネイティブの呼び出しの失敗を呼び出し元へ伝えること。", async () => {
      printToPdf.mockRejectedValue(new Error("not implemented"));

      await expect(printMobileDocument(MINIMAL_DOCUMENT, { title: "t" })).rejects.toThrow(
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
