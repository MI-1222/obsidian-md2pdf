import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  createElectronPrintOptions,
  generateDesktopPdf,
  type ElectronBrowserWindowLike,
} from "../../src/pdf/desktop-exporter";
import type { PdfLayoutSettings } from "../../src/settings/types";

describe("Desktop PDF Exporter (Electron printToPDF)", () => {
  describe("createElectronPrintOptions", () => {
    it("未指定時はデフォルト (A4, 縦向き, 背景印刷有効, marginType: 'none') のオプションを生成する。", () => {
      /** 生成された印刷オプション。 */
      const options = createElectronPrintOptions();

      expect(options.pageSize).toBe("A4");
      expect(options.landscape).toBe(false);
      expect(options.preferCSSPageSize).toBe(true);
      expect(options.printBackground).toBe(true);
      expect(options.margins?.marginType).toBe("none");
      expect(options.displayHeaderFooter).toBe(false);
    });

    it("カスタムレイアウト設定 (Letter, landscape, header/footer) が正しく反映される。", () => {
      /** カスタムレイアウト設定。 */
      const layout: Partial<PdfLayoutSettings> = {
        format: "Letter",
        orientation: "landscape",
        printBackground: false,
        displayHeaderFooter: true,
        headerTemplate: "<div>Header</div>",
        footerTemplate: "<div>Footer</div>",
      };

      /** 生成された印刷オプション。 */
      const options = createElectronPrintOptions(layout);

      expect(options.pageSize).toBe("Letter");
      expect(options.landscape).toBe(true);
      expect(options.printBackground).toBe(false);
      expect(options.displayHeaderFooter).toBe(true);
      expect(options.headerTemplate).toBe("<div>Header</div>");
      expect(options.footerTemplate).toBe("<div>Footer</div>");
    });
  });

  describe("generateDesktopPdf", () => {
    /** モック用コールバック格納オブジェクト。 */
    let listeners: Record<string, Function> = {};
    /** モック destroy 呼び出しスパイ。 */
    let destroySpy = vi.fn();
    /** モック loadURL 呼び出しスパイ。 */
    let loadUrlSpy = vi.fn();
    /** モック executeJavaScript 呼び出しスパイ。 */
    let executeJsSpy = vi.fn();
    /** モック executeJavaScriptInIsolatedWorld 呼び出しスパイ。 */
    let executeIsolatedJsSpy = vi.fn();
    /** BrowserWindow コンストラクタに渡されたオプション。 */
    let constructorOptions: unknown[] = [];
    /** 読み込みから出力までに起きた出来事の順序。 */
    let events: string[] = [];
    /** モック printToPDF 呼び出しスパイ。 */
    let printToPdfSpy = vi.fn();

    /** モック用ダミー PDF バイナリ。 */
    const dummyPdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]); // "%PDF-"

    /** モック BrowserWindow クラス。 */
    class MockBrowserWindow implements ElectronBrowserWindowLike {
      constructor(options?: unknown) {
        constructorOptions.push(options);
      }

      webContents = {
        once: vi.fn((event: string, listener: Function) => {
          listeners[event] = listener;
        }),
        executeJavaScript: executeJsSpy,
        executeJavaScriptInIsolatedWorld: executeIsolatedJsSpy,
        printToPDF: printToPdfSpy.mockResolvedValue(dummyPdfBytes),
      };

      loadURL = loadUrlSpy.mockImplementation(async () => {
        /** did-finish-load を非同期にトリガー。 */
        setTimeout(() => {
          if (listeners["did-finish-load"]) {
            events.push("did-finish-load");
            listeners["did-finish-load"]();
          }
        }, 10);
      });

      close = vi.fn();
      destroy = destroySpy;
    }

    beforeEach(() => {
      listeners = {};
      destroySpy = vi.fn();
      loadUrlSpy = vi.fn();
      // JavaScript を無効にしたウィンドウでは、ページ本体のワールドでの実行は失敗する。
      executeJsSpy = vi.fn().mockRejectedValue(new Error("Script failed to execute"));
      executeIsolatedJsSpy = vi.fn().mockResolvedValue(true);
      constructorOptions = [];
      events = [];
      printToPdfSpy = vi.fn().mockResolvedValue(dummyPdfBytes);
    });

    it("HTML をロードし、フォント待機を経て PDF バイナリを正常に生成する。", () => {
      /** テスト対象 HTML 文字列。 */
      const html = "<!DOCTYPE html><html><body><h1>Test</h1></body></html>";

      return generateDesktopPdf(html, { renderDelayMs: 10 }, MockBrowserWindow).then((pdfData) => {
        expect(pdfData).toBeInstanceOf(Uint8Array);
        expect(pdfData.length).toBe(5);
        expect(loadUrlSpy).toHaveBeenCalled();
        expect(printToPdfSpy).toHaveBeenCalled();
        expect(destroySpy).toHaveBeenCalled();
      });
    });

    it("PDF 用のウィンドウは JavaScript を無効にし、sandbox を有効にして作成。", async () => {
      await generateDesktopPdf("<p>secure</p>", { renderDelayMs: 0 }, MockBrowserWindow);

      expect(constructorOptions).toEqual([
        {
          show: false,
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            javascript: false,
            sandbox: true,
          },
        },
      ]);
    });

    it("読み込みの完了後にフォントを隔離ワールドで待ってから PDF を出力。", async () => {
      /** フォントの待機を完了させる関数。 */
      let finishFontWait: () => void = () => {};
      executeIsolatedJsSpy.mockImplementation(() => {
        events.push("font-wait");
        return new Promise<void>((resolve) => {
          finishFontWait = resolve;
        });
      });

      /** PDF 生成の完了プロミス。 */
      const result = generateDesktopPdf("<p>fonts</p>", { renderDelayMs: 0 }, MockBrowserWindow);
      await vi.waitFor(() => expect(executeIsolatedJsSpy).toHaveBeenCalled());
      await new Promise((resolve) => setTimeout(resolve, 20));
      // 読み込み前の空のページを待っても、ノートのフォントを待ったことにならない。
      expect(events).toEqual(["did-finish-load", "font-wait"]);
      expect(printToPdfSpy).not.toHaveBeenCalled();

      finishFontWait();
      await result;

      // 隔離ワールドの ID は、ページ本体 (0) と contextIsolation 用 (999) を避ける。
      const [worldId, scripts] = executeIsolatedJsSpy.mock.calls[0];
      expect(worldId).toBeGreaterThan(999);
      expect(scripts).toEqual([{ code: "document.fonts.ready.then(() => true)" }]);
      expect(executeJsSpy).not.toHaveBeenCalled();
      expect(printToPdfSpy).toHaveBeenCalled();
    });

    it("フォントの待機に失敗しても PDF の生成に成功。", async () => {
      executeIsolatedJsSpy.mockRejectedValue(new Error("Script failed to execute"));

      await expect(
        generateDesktopPdf("<p>fonts</p>", { renderDelayMs: 0 }, MockBrowserWindow)
      ).resolves.toBeInstanceOf(Uint8Array);
    });

    it("did-fail-load イベント発生時にエラーを投げ、リソースを破棄する。", async () => {
      /** 失敗をエミュレートするモック BrowserWindow クラス。 */
      class FailMockBrowserWindow extends MockBrowserWindow {
        loadURL = vi.fn().mockImplementation(async () => {
          setTimeout(() => {
            if (listeners["did-fail-load"]) {
              listeners["did-fail-load"]({}, -105, "ERR_NAME_NOT_RESOLVED");
            }
          }, 10);
        });
      }

      await expect(
        generateDesktopPdf("<p>fail</p>", { renderDelayMs: 10 }, FailMockBrowserWindow)
      ).rejects.toThrow("HTML のロードに失敗しました");

      expect(destroySpy).toHaveBeenCalled();
    });

    describe("loadURL の失敗後の後始末", () => {
      /** 観測した未処理の拒否。 */
      let unhandled: unknown[] = [];
      /** 未処理の拒否を記録するリスナー。 */
      const recordUnhandled = (reason: unknown) => {
        unhandled.push(reason);
      };

      beforeEach(() => {
        unhandled = [];
        process.on("unhandledRejection", recordUnhandled);
      });

      afterEach(() => {
        process.off("unhandledRejection", recordUnhandled);
      });

      it("loadURL が失敗しても、タイマーが発火した後に未処理の拒否が出ない。", async () => {
        /** loadURL が例外で終わるモック BrowserWindow クラス。 */
        class LoadUrlRejectBrowserWindow extends MockBrowserWindow {
          loadURL = vi.fn().mockRejectedValue(new Error("loadURL failure"));
        }

        await expect(
          generateDesktopPdf(
            "<p>x</p>",
            { timeoutMs: 20, renderDelayMs: 0 },
            LoadUrlRejectBrowserWindow
          )
        ).rejects.toThrow("loadURL failure");

        // タイマーが残っていれば、この間に発火して拒否が生じる。
        await new Promise((resolve) => setTimeout(resolve, 60));

        expect(unhandled).toEqual([]);
      });

      it("loadURL が失敗した時点で、ロード待機のタイマーが残らない。", async () => {
        /** loadURL が例外で終わるモック BrowserWindow クラス。 */
        class LoadUrlRejectBrowserWindow extends MockBrowserWindow {
          loadURL = vi.fn().mockRejectedValue(new Error("loadURL failure"));
        }

        vi.useFakeTimers();
        try {
          await expect(
            generateDesktopPdf("<p>x</p>", { renderDelayMs: 0 }, LoadUrlRejectBrowserWindow)
          ).rejects.toThrow("loadURL failure");

          expect(vi.getTimerCount()).toBe(0);
        } finally {
          vi.useRealTimers();
        }
      });

      it("did-fail-load と loadURL の失敗が重なっても、未処理の拒否が出ない。", async () => {
        /** イベントの失敗と loadURL の失敗が同時に起きるモック BrowserWindow クラス。 */
        class DoubleFailBrowserWindow extends MockBrowserWindow {
          loadURL = vi.fn().mockImplementation(async () => {
            listeners["did-fail-load"]({}, -2, "ERR_FAILED");
            throw new Error("loadURL failure");
          });
        }

        await expect(
          generateDesktopPdf(
            "<p>x</p>",
            { timeoutMs: 20, renderDelayMs: 0 },
            DoubleFailBrowserWindow
          )
        ).rejects.toThrow("loadURL failure");

        await new Promise((resolve) => setTimeout(resolve, 60));

        expect(unhandled).toEqual([]);
      });
    });

    it("タイムアウト発生時にエラーを投げ、リソースを破棄する。", async () => {
      /** イベントを発火しないモック BrowserWindow クラス。 */
      class TimeoutMockBrowserWindow extends MockBrowserWindow {
        loadURL = vi.fn().mockResolvedValue(undefined);
      }

      await expect(
        generateDesktopPdf(
          "<p>timeout</p>",
          { timeoutMs: 30, renderDelayMs: 10 },
          TimeoutMockBrowserWindow
        )
      ).rejects.toThrow("タイムアウトしました");

      expect(destroySpy).toHaveBeenCalled();
    });
  });
});
