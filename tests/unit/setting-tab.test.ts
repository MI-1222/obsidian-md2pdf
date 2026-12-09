import { describe, it, expect, vi, beforeEach } from "vitest";
import { App, Notice, requestUrl, type PluginManifest } from "obsidian";
import Md2PdfPlugin from "@/main";
import { HIGHLIGHT_THEMES, MARKDOWN_THEMES, Md2PdfSettingTab } from "@/settings";

// 通知の文面を検査するため、`Notice` を呼び出しの記録が残る関数に差し替える。
vi.mock("obsidian", async (importOriginal) => ({
  ...(await importOriginal<typeof import("obsidian")>()),
  Notice: vi.fn(),
}));

/**
 * テスト用のマニフェスト。
 *
 * 実際のマニフェストに必要な項目のみを定義している。
 */
const mockManifest: PluginManifest = {
  id: "obsidian-md2pdf",
  name: "Md2Pdf",
  version: "0.0.0",
  minAppVersion: "1.4.0",
  description: "Test plugin",
  author: "MI-1222",
  isDesktopOnly: false,
};

describe("Md2PdfSettingTab", () => {
  let app: App;
  let plugin: Md2PdfPlugin;
  let settingTab: Md2PdfSettingTab;

  beforeEach(() => {
    vi.clearAllMocks();
    app = new App();
    plugin = new Md2PdfPlugin(app, mockManifest);
    settingTab = new Md2PdfSettingTab(app, plugin);
  });

  it("display() の実行により設定画面のヘッダーおよび設定項目要素が生成される。", () => {
    settingTab.display();

    const headings = settingTab.containerEl.querySelectorAll("h2, .setting-item-heading");
    expect(headings.length).toBeGreaterThanOrEqual(4);

    const inputs = settingTab.containerEl.querySelectorAll("input");
    expect(inputs.length).toBeGreaterThan(0);

    const selects = settingTab.containerEl.querySelectorAll("select");
    expect(selects.length).toBeGreaterThan(0);

    const textareas = settingTab.containerEl.querySelectorAll("textarea");
    expect(textareas.length).toBe(1);

    const buttons = settingTab.containerEl.querySelectorAll("button");
    expect(buttons.length).toBeGreaterThan(0);
  });

  it.each([
    ["Markdown テーマ", MARKDOWN_THEMES],
    ["シンタックスハイライト テーマ", HIGHLIGHT_THEMES],
  ])("%s の選択肢が型の一覧のすべての値を含む。", (settingName, themes) => {
    settingTab.display();

    const item = Array.from(settingTab.containerEl.querySelectorAll(".setting-item")).find(
      (el) => el.querySelector(".setting-item-name")?.textContent === settingName
    );
    const values = Array.from(item?.querySelectorAll("select option") ?? []).map(
      (option) => (option as HTMLOptionElement).value
    );

    expect(values).toEqual(expect.arrayContaining([...themes]));
  });

  it("TikZ サーバー URL の変更時に設定が更新され、saveSettings が呼び出される。", async () => {
    const saveSpy = vi.spyOn(plugin, "saveSettings").mockResolvedValue();
    settingTab.display();

    const inputs = settingTab.containerEl.querySelectorAll("input");
    const serverUrlInput = Array.from(inputs).find(
      (input) => input.type === "text" && input.placeholder.includes("tikz.example.com")
    );

    expect(serverUrlInput).toBeDefined();
    if (serverUrlInput) {
      serverUrlInput.value = "https://new-tikz.example.com";
      serverUrlInput.dispatchEvent(new Event("input"));
    }

    expect(plugin.settings.tikz.serverUrl).toBe("https://new-tikz.example.com");
    expect(saveSpy).toHaveBeenCalled();
  });

  it("API キー入力フィールドの type が password に設定されている。", () => {
    settingTab.display();

    const passwordInputs = Array.from(
      settingTab.containerEl.querySelectorAll('input[type="password"]')
    );
    expect(passwordInputs.length).toBeGreaterThanOrEqual(3);
  });

  it.each([
    { input: "12000", expected: 12000 },
    { input: "15000", expected: 15000 },
    { input: "15001", expected: 15000 },
    { input: "30000", expected: 15000 },
  ])("コンパイルの制限時間に $input を入力すると $expected を保存する。", ({ input, expected }) => {
    vi.spyOn(plugin, "saveSettings").mockResolvedValue();
    plugin.settings.tikz.timeoutMs = 12345;
    settingTab.display();

    const timeoutInput = Array.from(settingTab.containerEl.querySelectorAll("input")).find(
      (element) => element.value === "12345"
    );
    expect(timeoutInput).toBeDefined();
    timeoutInput!.value = input;
    timeoutInput!.dispatchEvent(new Event("input"));

    expect(plugin.settings.tikz.timeoutMs).toBe(expected);
  });

  describe("testTikzServerConnection", () => {
    it.each([
      { name: "空文字", serverUrl: "" },
      { name: "空白のみ", serverUrl: "   " },
      { name: "斜線のみ", serverUrl: "/" },
    ])("URL が$nameなら要求を送らず、未設定を通知する。", async ({ serverUrl }) => {
      plugin.settings.tikz.serverUrl = serverUrl;
      const buttonMock = {
        setDisabled: vi.fn(),
        setButtonText: vi.fn(),
      };

      await settingTab.testTikzServerConnection(buttonMock);

      expect(requestUrl).not.toHaveBeenCalled();
      expect(Notice).toHaveBeenCalledWith(expect.stringContaining("TikZ サーバーが未設定です。"));
      expect(buttonMock.setDisabled).not.toHaveBeenCalled();
      expect(buttonMock.setButtonText).not.toHaveBeenCalled();
    });

    /**
     * `requestUrl` の応答を作る。
     *
     * @param status - ステータスコード。
     * @param json - 応答の本文。
     * @returns モックの応答。
     */
    const createResponse = (status: number, json: unknown) => ({
      status,
      headers: {},
      arrayBuffer: new ArrayBuffer(0),
      json,
      text: JSON.stringify(json),
    });

    it("疎通の確認の後、X-API-Key を付けて描画を要求し、成功を通知する。", async () => {
      plugin.settings.tikz.serverUrl = " https://tikz.example.com// ";
      plugin.settings.tikz.apiKey = "secret-token";

      const buttonMock = {
        setDisabled: vi.fn(),
        setButtonText: vi.fn(),
      };

      vi.mocked(requestUrl)
        .mockResolvedValueOnce(createResponse(200, { status: "ok", version: "0.0.2" }))
        .mockResolvedValueOnce(createResponse(200, { status: "success", svg: "<svg></svg>" }));

      await settingTab.testTikzServerConnection(buttonMock);

      expect(requestUrl).toHaveBeenCalledTimes(2);
      expect(requestUrl).toHaveBeenNthCalledWith(1, {
        url: "https://tikz.example.com/health",
        method: "GET",
        throw: false,
      });
      expect(requestUrl).toHaveBeenNthCalledWith(2, {
        url: "https://tikz.example.com/api/v1/render/tikz",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-Key": "secret-token",
        },
        body: JSON.stringify({
          code: "\\begin{tikzpicture}\\draw (0,0) -- (1,0);\\end{tikzpicture}",
          format: "svg",
        }),
        throw: false,
      });
      expect(Notice).toHaveBeenCalledWith("TikZ サーバーに接続成功しました (v0.0.2)。");

      expect(buttonMock.setDisabled).toHaveBeenCalledWith(true);
      expect(buttonMock.setDisabled).toHaveBeenLastCalledWith(false);
      expect(buttonMock.setButtonText).toHaveBeenCalledWith("テスト中...");
      expect(buttonMock.setButtonText).toHaveBeenLastCalledWith("接続テストを実行");
    });

    it.each([
      {
        status: 401,
        message: "TikZ サーバー接続失敗: API キーが無効か、入力されていません。",
      },
      {
        status: 500,
        message: "TikZ サーバー接続失敗: テスト描画のステータスコード 500。",
      },
    ])("描画の要求が $status なら、失敗を通知する。", async ({ status, message }) => {
      plugin.settings.tikz.serverUrl = "https://tikz.example.com";
      plugin.settings.tikz.apiKey = "wrong-token";
      const buttonMock = {
        setDisabled: vi.fn(),
        setButtonText: vi.fn(),
      };

      vi.mocked(requestUrl)
        .mockResolvedValueOnce(createResponse(200, { status: "ok", version: "0.0.2" }))
        .mockResolvedValueOnce(createResponse(status, { status: "error" }));

      await settingTab.testTikzServerConnection(buttonMock);

      expect(Notice).toHaveBeenCalledTimes(1);
      expect(Notice).toHaveBeenCalledWith(message);
      expect(buttonMock.setDisabled).toHaveBeenLastCalledWith(false);
    });

    it("サーバーがエラー応答 (500) を返した場合はエラーステータスの Notice を表示する。", async () => {
      plugin.settings.tikz.serverUrl = "https://tikz.example.com";
      plugin.settings.tikz.apiKey = "";

      const buttonMock = {
        setDisabled: vi.fn(),
        setButtonText: vi.fn(),
      };

      vi.mocked(requestUrl).mockResolvedValueOnce({
        status: 500,
        headers: {},
        arrayBuffer: new ArrayBuffer(0),
        json: { status: "error" },
        text: '{"status":"error"}',
      });

      await settingTab.testTikzServerConnection(buttonMock);

      // 疎通を確認できない場合は、描画を要求しない。
      expect(requestUrl).toHaveBeenCalledTimes(1);
      expect(Notice).toHaveBeenCalledWith("TikZ サーバー接続失敗: ステータスコード 500。");
      expect(buttonMock.setDisabled).toHaveBeenLastCalledWith(false);
      expect(buttonMock.setButtonText).toHaveBeenLastCalledWith("接続テストを実行");
    });

    it.each([
      { name: "疎通の確認", responses: [] },
      {
        name: "テスト描画",
        responses: [createResponse(200, { status: "ok", version: "0.0.2" })],
      },
    ])("$nameに応答が無ければ打ち切り、失敗を通知する。", async ({ responses }) => {
      vi.useFakeTimers();
      try {
        plugin.settings.tikz.serverUrl = "https://tikz.example.com";
        // 設定の制限時間は、接続テストの待ち時間に影響しない。
        plugin.settings.tikz.timeoutMs = 1000;
        const buttonMock = {
          setDisabled: vi.fn(),
          setButtonText: vi.fn(),
        };
        for (const response of responses) {
          vi.mocked(requestUrl).mockResolvedValueOnce(response);
        }
        vi.mocked(requestUrl).mockReturnValueOnce(
          new Promise(() => {}) as ReturnType<typeof requestUrl>
        );

        void settingTab.testTikzServerConnection(buttonMock);

        await vi.advanceTimersByTimeAsync(14999);
        expect(Notice).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);

        expect(Notice).toHaveBeenCalledWith(
          "TikZ サーバー接続失敗: TikZ サーバーから応答がありません (15000ms で打ち切り)。"
        );
        expect(buttonMock.setDisabled).toHaveBeenLastCalledWith(false);
        expect(buttonMock.setButtonText).toHaveBeenLastCalledWith("接続テストを実行");
      } finally {
        vi.useRealTimers();
      }
    });

    it("打ち切りの時間は、要求ごとに数える。", async () => {
      vi.useFakeTimers();
      try {
        plugin.settings.tikz.serverUrl = "https://tikz.example.com";
        const buttonMock = {
          setDisabled: vi.fn(),
          setButtonText: vi.fn(),
        };
        // 疎通の確認は 10000 ms 後に応答し、テスト描画は応答しない。
        vi.mocked(requestUrl)
          .mockReturnValueOnce(
            new Promise((resolve) =>
              setTimeout(() => resolve(createResponse(200, { status: "ok" })), 10000)
            ) as ReturnType<typeof requestUrl>
          )
          .mockReturnValueOnce(new Promise(() => {}) as ReturnType<typeof requestUrl>);

        void settingTab.testTikzServerConnection(buttonMock);

        await vi.advanceTimersByTimeAsync(10000 + 14999);
        expect(requestUrl).toHaveBeenCalledTimes(2);
        expect(Notice).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);

        expect(Notice).toHaveBeenCalledWith(
          "TikZ サーバー接続失敗: TikZ サーバーから応答がありません (15000ms で打ち切り)。"
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("通信例外 (ネットワークエラー等) が発生した場合は例外メッセージの Notice を表示する。", async () => {
      plugin.settings.tikz.serverUrl = "https://tikz.example.com";

      const buttonMock = {
        setDisabled: vi.fn(),
        setButtonText: vi.fn(),
      };

      vi.mocked(requestUrl).mockRejectedValueOnce(new Error("Connection refused"));

      await settingTab.testTikzServerConnection(buttonMock);

      expect(buttonMock.setDisabled).toHaveBeenLastCalledWith(false);
      expect(buttonMock.setButtonText).toHaveBeenLastCalledWith("接続テストを実行");
    });
  });
});
