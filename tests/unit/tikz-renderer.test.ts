import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import childProcess from "child_process";
import fs from "fs";
import path from "path";
import { requestUrl } from "obsidian";
import {
  buildTikzRequestHeaders,
  renderTikzLocal,
  renderTikzRemote,
  renderTikzToSvg,
  processTikzPlaceholders,
  clearTikzCache,
  getTikzCacheSize,
  tikzEngine,
} from "../../src/compiler/renderers/tikz";
import { MarkdownCompiler } from "../../src/compiler/markdown-compiler";
import { AppPlatform } from "../../src/utils/platform";

vi.mock("obsidian", () => ({
  requestUrl: vi.fn(),
  Platform: {
    isDesktop: true,
    isMobile: false,
    isIosApp: false,
    isAndroidApp: false,
    isMacOS: true,
    isWin: false,
    isLinux: false,
    isSafari: false,
  },
}));

describe("TikZ Hybrid Renderer", () => {
  /** テスト用の代表的な TikZ コードブロック。 */
  const sampleTikzCode = `\\begin{tikzpicture}\n  \\draw (0,0) circle (1cm);\n\\end{tikzpicture}`;

  /** モック用ダミー SVG 文字列。 */
  const mockSvg = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="10"></circle></svg>';

  beforeEach(() => {
    vi.clearAllMocks();
    clearTikzCache();
    // デフォルトでデスクトップ環境とする。
    (AppPlatform as unknown as { isDesktop: () => boolean }).isDesktop = () => true;
    (AppPlatform as unknown as { isMobile: () => boolean }).isMobile = () => false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("renderTikzLocal", () => {
    /** Finder や Dock から起動した macOS のアプリが持つ PATH。 */
    const guiPath = "/usr/bin:/bin:/usr/sbin:/sbin";

    /**
     * `execFile` に渡されたコマンド名、引数、オプション。
     * `uplatex` の呼び出しでは、作業ディレクトリの `document.tex` の内容も記録する。
     */
    type ExecCall = {
      command: string;
      args: string[];
      options: childProcess.ExecFileOptions;
      texSource?: string;
    };

    /**
     * `execFile` を差し替え、呼び出しを記録する。
     * `dvisvgm` の呼び出しでは、作業ディレクトリに SVG を書き出す。
     *
     * @returns 呼び出しの記録。
     */
    function mockExecFile(): ExecCall[] {
      /** 呼び出しの記録。 */
      const calls: ExecCall[] = [];
      vi.spyOn(childProcess, "execFile").mockImplementation(((
        command: string,
        args: string[],
        options: childProcess.ExecFileOptions,
        callback: (error: Error | null, stdout: string, stderr: string) => void
      ) => {
        /** `uplatex` に渡された文書。コマンドの実行後は作業ディレクトリごと消える。 */
        const texSource =
          command === "uplatex"
            ? fs.readFileSync(path.join(String(options.cwd), "document.tex"), "utf-8")
            : undefined;
        calls.push({ command, args, options, texSource });
        if (command === "dvisvgm") {
          fs.writeFileSync(path.join(String(options.cwd), "document.svg"), mockSvg, "utf-8");
        }
        callback(null, "", "");
      }) as unknown as typeof childProcess.execFile);
      return calls;
    }

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it.each([
      {
        name: "TeX の標準の置き場所を末尾に足す",
        currentPath: guiPath,
        expected: `${guiPath}:/Library/TeX/texbin:/opt/homebrew/bin:/usr/local/bin`,
      },
      {
        name: "PATH にある置き場所は重ねず、元の順序を保つ",
        currentPath: "/opt/homebrew/bin:/usr/local/bin:/usr/bin",
        expected: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/Library/TeX/texbin",
      },
      {
        name: "PATH が空なら、空の要素を作らない",
        currentPath: "",
        expected: "/Library/TeX/texbin:/opt/homebrew/bin:/usr/local/bin",
      },
    ])("macOS では$name。", async ({ currentPath, expected }) => {
      vi.spyOn(AppPlatform, "isMacOS").mockReturnValue(true);
      vi.stubEnv("PATH", currentPath);
      vi.stubEnv("MD2PDF_TEST_VARIABLE", "kept");
      /** 呼び出しの記録。 */
      const calls = mockExecFile();

      await expect(renderTikzLocal(sampleTikzCode)).resolves.toBe(mockSvg);

      expect(calls.map((call) => call.command)).toEqual(["uplatex", "dvisvgm"]);
      for (const { options } of calls) {
        expect(options.env?.PATH).toBe(expected);
        // `env` は環境全体を置き換えるため、他の変数が残ることも調べる。
        expect(options.env?.MD2PDF_TEST_VARIABLE).toBe("kept");
        expect(options.timeout).toBe(10000);
      }
    });

    it("macOS 以外では env を渡さず、現在の環境を引き継ぐ。", async () => {
      vi.spyOn(AppPlatform, "isMacOS").mockReturnValue(false);
      /** 呼び出しの記録。 */
      const calls = mockExecFile();

      await renderTikzLocal(sampleTikzCode);

      expect(calls).toHaveLength(2);
      for (const { options } of calls) {
        // `env` は環境全体を置き換えるため、一部の変数だけを渡す誤りも検出する。
        expect(options.env).toBeUndefined();
      }
    });

    it("dvisvgm に TeX Live の日本語のフォントの対応表を、既定の表への追加として渡す。", async () => {
      vi.spyOn(AppPlatform, "isMacOS").mockReturnValue(false);
      /** 呼び出しの記録。 */
      const calls = mockExecFile();

      await renderTikzLocal(sampleTikzCode);

      // `+` が無いと、dvisvgm は既定の対応表 (`ps2pk.map` など) を読まなくなる。
      // `uplatex` の引数と、dvisvgm の既存のオプションが変わらないことも併せて調べる。
      expect(calls.map(({ command, args }) => ({ command, args }))).toEqual([
        {
          command: "uplatex",
          args: ["-interaction=nonstopmode", "-halt-on-error", "document.tex"],
        },
        {
          command: "dvisvgm",
          args: [
            "--no-fonts",
            "--exact",
            "--fontmap=+kanjix.map",
            "document.dvi",
            "-o",
            "document.svg",
          ],
        },
      ]);
    });

    /** tex-tikz-server と同じ文書の雛形の、プリアンブルの前の部分。 */
    const templateHead = [
      "\\def\\pgfsysdriver{pgfsys-dvisvgm.def}",
      "\\documentclass[dvisvgm, uplatex, tikz, border=0pt, class=jsarticle]{standalone}",
      "\\usetikzlibrary{arrows.meta, positioning, calc, backgrounds, quotes, angles, fpu}",
      "\\usepackage{amsmath, amssymb}",
      "\\IfFileExists{pgfplots.sty}{%",
      "  \\usepackage{pgfplots}%",
      "  \\pgfplotsset{",
      "    compat=1.18,",
      "    every axis/.append style={",
      "      restrict y to domain=-1000:1000,",
      "      restrict x to domain=-1000:1000",
      "    }",
      "  }%",
      "}{}",
    ].join("\n");

    it.each([
      {
        name: "追加のプリアンブルが無い場合",
        preamble: undefined,
        expectedPreamble: "",
      },
      {
        name: "追加のプリアンブルを、雛形のパッケージの後、本文の前に置く場合",
        preamble: "\\usepackage{bm}",
        expectedPreamble: "\\usepackage{bm}\n",
      },
    ])(
      "uplatex に tex-tikz-server と同じ雛形の文書を渡す ($name)。",
      async ({ preamble, expectedPreamble }) => {
        vi.spyOn(AppPlatform, "isMacOS").mockReturnValue(false);
        /** 呼び出しの記録。 */
        const calls = mockExecFile();

        await renderTikzLocal(sampleTikzCode, { preamble });

        // `pgfplots` は、無い環境 (BasicTeX など) でも他の図を描けるよう、ファイルがある場合だけ読み込む。
        expect(calls[0].texSource).toBe(
          `${templateHead}\n${expectedPreamble}\\errorcontextlines=10\n\\begin{document}\n${sampleTikzCode}\n\\end{document}\n`
        );
      }
    );
  });

  describe("renderTikzRemote", () => {
    it("200 成功時に SVG 文字列を正しく返却する。", async () => {
      vi.mocked(requestUrl).mockResolvedValueOnce({
        status: 200,
        headers: {},
        arrayBuffer: new ArrayBuffer(0),
        text: JSON.stringify({
          status: "success",
          format: "svg",
          svg: mockSvg,
          cached: false,
          hash: "abc123hash",
          compile_time_ms: 120,
        }),
        json: {
          status: "success",
          format: "svg",
          svg: mockSvg,
          cached: false,
          hash: "abc123hash",
          compile_time_ms: 120,
        },
      });

      /** 生成された SVG 文字列。 */
      const svg = await renderTikzRemote(sampleTikzCode, {
        serverUrl: "https://tikz.example.com",
        apiKey: "secret-key-123",
        preamble: "\\usetikzlibrary{arrows}",
        timeoutMs: 5000,
      });

      expect(svg).toBe(mockSvg);
      expect(requestUrl).toHaveBeenCalledTimes(1);
      expect(requestUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          url: "https://tikz.example.com/api/v1/render/tikz",
          method: "POST",
          headers: expect.objectContaining({
            "Content-Type": "application/json",
            "X-API-Key": "secret-key-123",
          }),
          body: JSON.stringify({
            code: sampleTikzCode,
            format: "svg",
            preamble: "\\usetikzlibrary{arrows}",
            timeout_ms: 5000,
          }),
        })
      );
    });

    it("422 TeX コンパイルエラー時にログ付きの例外をスローする。", async () => {
      vi.mocked(requestUrl).mockResolvedValueOnce({
        status: 422,
        headers: {},
        arrayBuffer: new ArrayBuffer(0),
        text: "",
        json: {
          status: "error",
          error_code: "COMPILATION_FAILED",
          message: "uplatex compilation failed",
          log: "! Package pgfkeys Error: I do not know the key...",
        },
      });

      await expect(
        renderTikzRemote(sampleTikzCode, { serverUrl: "https://tikz.example.com" })
      ).rejects.toThrow(/TikZ compilation failed: uplatex compilation failed/);
    });

    it("500 / 504 / ネットワークエラー時に適切な例外をスローする。", async () => {
      vi.mocked(requestUrl).mockResolvedValueOnce({
        status: 504,
        headers: {},
        arrayBuffer: new ArrayBuffer(0),
        text: "",
        json: {
          status: "error",
          error_code: "TIMEOUT",
          message: "Rendering timed out",
        },
      });

      await expect(
        renderTikzRemote(sampleTikzCode, { serverUrl: "https://tikz.example.com" })
      ).rejects.toThrow(/Remote TikZ rendering failed \(504\): Rendering timed out/);
    });
  });

  describe("コンパイルの制限時間と応答待ち", () => {
    /** 応答を待つテストで使うサーバー URL。 */
    const serverUrl = "https://tikz.example.com";

    /** 成功の応答。 */
    const successResponse = {
      status: 200,
      headers: {},
      arrayBuffer: new ArrayBuffer(0),
      text: "",
      json: { status: "success", svg: mockSvg },
    };

    /** 応答を返さない要求を 1 回分だけ用意する。 */
    function mockNoResponse(): void {
      vi.mocked(requestUrl).mockReturnValueOnce(
        new Promise(() => {}) as ReturnType<typeof requestUrl>
      );
    }

    /**
     * Promise の状態を、待たずに調べられる形にする。
     *
     * @param promise - 対象の Promise。
     * @returns 現在の状態。未完了は `pending`、成功は `resolved`、失敗はエラーの文。
     */
    function track(promise: Promise<unknown>): { state: string } {
      /** 現在の状態。 */
      const result = { state: "pending" };
      promise.then(
        () => (result.state = "resolved"),
        (error: Error) => (result.state = error.message)
      );
      return result;
    }

    afterEach(() => {
      vi.useRealTimers();
    });

    it.each([
      { name: "指定なし", timeoutMs: undefined, expected: 10000 },
      { name: "数値でない値", timeoutMs: Number.NaN, expected: 10000 },
      { name: "下限未満", timeoutMs: 999, expected: 1000 },
      { name: "下限", timeoutMs: 1000, expected: 1000 },
      { name: "範囲内の小数", timeoutMs: 5000.5, expected: 5000 },
      { name: "上限", timeoutMs: 15000, expected: 15000 },
      { name: "上限超過", timeoutMs: 15001, expected: 15000 },
      { name: "以前の既定値", timeoutMs: 30000, expected: 15000 },
    ])("$nameは timeout_ms を $expected にして送る。", async ({ timeoutMs, expected }) => {
      vi.mocked(requestUrl).mockResolvedValueOnce(successResponse);

      await renderTikzRemote(sampleTikzCode, { serverUrl, timeoutMs });

      /** 送った要求の本文。 */
      const { body } = vi.mocked(requestUrl).mock.calls[0][0] as { body: string };
      expect(JSON.parse(body).timeout_ms).toBe(expected);
    });

    it.each([
      { name: "指定なし", timeoutMs: undefined, waitMs: 15000 },
      { name: "範囲内", timeoutMs: 2000, waitMs: 7000 },
      { name: "上限超過", timeoutMs: 30000, waitMs: 20000 },
    ])(
      "制限時間が$nameなら、応答の無い要求を $waitMs ms で打ち切る。",
      async ({ timeoutMs, waitMs }) => {
        vi.useFakeTimers();
        mockNoResponse();

        /** 描画の状態。 */
        const result = track(renderTikzRemote(sampleTikzCode, { serverUrl, timeoutMs }));

        await vi.advanceTimersByTimeAsync(waitMs - 1);
        expect(result.state).toBe("pending");
        await vi.advanceTimersByTimeAsync(1);
        expect(result.state).toBe(`TikZ サーバーから応答がありません (${waitMs}ms で打ち切り)`);
      }
    );

    it("打ち切った場合はエラー表示にし、キャッシュしない。", async () => {
      vi.useFakeTimers();
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockNoResponse();

      /** 描画の結果 HTML を受け取る Promise。 */
      const rendering = renderTikzToSvg(sampleTikzCode, {
        preferLocalOnDesktop: false,
        serverUrl,
      });
      /** 描画の状態。 */
      const result = track(rendering);
      await vi.advanceTimersByTimeAsync(15000);

      expect(result.state).toBe("resolved");
      await expect(rendering).resolves.toContain("TikZ サーバーから応答がありません");
      await expect(rendering).resolves.toContain("md2pdf-tikz-error");
      expect(getTikzCacheSize()).toBe(0);
    });

    it.each([
      { name: "応答があった", respond: () => Promise.resolve(successResponse), state: "resolved" },
      {
        name: "通信に失敗した",
        respond: () => Promise.reject(new Error("net::ERR_FAILED")),
        state: "net::ERR_FAILED",
      },
    ])("$name場合は、打ち切りのタイマーを残さない。", async ({ respond, state }) => {
      vi.useFakeTimers();
      vi.mocked(requestUrl).mockReturnValueOnce(respond() as ReturnType<typeof requestUrl>);

      /** 描画の状態。 */
      const result = track(renderTikzRemote(sampleTikzCode, { serverUrl }));
      await vi.advanceTimersByTimeAsync(0);

      expect(result.state).toBe(state);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe("サーバー URL が未設定の場合", () => {
    /** URL が無いとみなす設定値。 */
    const blankUrls = [
      { name: "指定なし", serverUrl: undefined },
      { name: "空文字", serverUrl: "" },
      { name: "空白のみ", serverUrl: "   " },
      { name: "斜線のみ", serverUrl: " // " },
    ];

    it.each(blankUrls)(
      "URL が$nameなら要求を送らず、未設定のエラー表示にする。",
      async ({ serverUrl }) => {
        vi.spyOn(console, "error").mockImplementation(() => {});

        /** リモート描画の結果 HTML。 */
        const html = await renderTikzToSvg(sampleTikzCode, {
          preferLocalOnDesktop: false,
          serverUrl,
        });

        expect(requestUrl).not.toHaveBeenCalled();
        expect(html).toContain("md2pdf-tikz-error");
        expect(html).toContain("TikZ サーバーが未設定です。");
        expect(getTikzCacheSize()).toBe(0);
      }
    );

    it("ローカルの描画に失敗してフォールバックしても、要求を送らない。", async () => {
      vi.spyOn(tikzEngine, "renderLocal").mockRejectedValueOnce(
        new Error("uplatex command not found")
      );
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});

      /** フォールバック後の結果 HTML。 */
      const html = await renderTikzToSvg(sampleTikzCode);

      expect(requestUrl).not.toHaveBeenCalled();
      expect(html).toContain("TikZ サーバーが未設定です。");
    });

    it("URL の前後の空白と末尾の斜線を除いて要求する。", async () => {
      vi.mocked(requestUrl).mockResolvedValueOnce({
        status: 200,
        headers: {},
        arrayBuffer: new ArrayBuffer(0),
        text: "",
        json: { status: "success", svg: mockSvg },
      });

      await renderTikzRemote(sampleTikzCode, { serverUrl: " https://tikz.example.com// " });

      expect(requestUrl).toHaveBeenCalledWith(
        expect.objectContaining({ url: "https://tikz.example.com/api/v1/render/tikz" })
      );
    });
  });

  describe("renderTikzToSvg (統合ハイブリッド実行)", () => {
    it("キャッシュが機能し、同一コードの 2 回目の呼び出しではリクエストを行わない。", async () => {
      vi.mocked(requestUrl).mockResolvedValue({
        status: 200,
        headers: {},
        arrayBuffer: new ArrayBuffer(0),
        text: "",
        json: {
          status: "success",
          svg: mockSvg,
        },
      });

      /** リモート優先テスト用オプション。 */
      const options = {
        preferLocalOnDesktop: false,
        serverUrl: "https://tikz.example.com",
      };

      /** 初回レンダリング結果 HTML。 */
      const result1 = await renderTikzToSvg(sampleTikzCode, options);
      expect(result1).toContain(mockSvg);
      expect(getTikzCacheSize()).toBe(1);
      expect(requestUrl).toHaveBeenCalledTimes(1);

      /** 2回目レンダリング結果 HTML (キャッシュ取得)。 */
      const result2 = await renderTikzToSvg(sampleTikzCode, options);
      expect(result2).toBe(result1);
      expect(requestUrl).toHaveBeenCalledTimes(1); // 2回目はキャッシュから返るため呼ばれない。

      clearTikzCache();
      expect(getTikzCacheSize()).toBe(0);
    });

    it.each([
      { name: "HTML のエラーページ", output: "<html><body>502 Bad Gateway</body></html>" },
      { name: "サニタイズで全体が除かれる内容", output: '<img src="https://example.com/a.png">' },
    ])("描画の結果が$nameの場合はエラー表示にし、キャッシュしない。", async ({ output }) => {
      vi.spyOn(tikzEngine, "renderLocal").mockResolvedValue(output);
      vi.spyOn(console, "error").mockImplementation(() => {});

      /** SVG を含まない結果から作った HTML。 */
      const html = await renderTikzToSvg(sampleTikzCode);

      expect(html).toContain("md2pdf-tikz-error");
      expect(html).toContain("missing &lt;svg&gt; element");
      expect(getTikzCacheSize()).toBe(0);
    });

    it.each([
      { name: "未指定", useRemoteOnMobile: undefined },
      { name: "true", useRemoteOnMobile: true },
    ])(
      "モバイル環境で useRemoteOnMobile が$nameなら、ローカルを試行せずリモート API を呼び出す。",
      async ({ useRemoteOnMobile }) => {
        (AppPlatform as unknown as { isDesktop: () => boolean }).isDesktop = () => false;
        (AppPlatform as unknown as { isMobile: () => boolean }).isMobile = () => true;

        vi.mocked(requestUrl).mockResolvedValueOnce({
          status: 200,
          headers: {},
          arrayBuffer: new ArrayBuffer(0),
          text: "",
          json: {
            status: "success",
            svg: mockSvg,
          },
        });

        /** モバイル環境でのレンダリング結果 HTML。 */
        const html = await renderTikzToSvg(sampleTikzCode, {
          useRemoteOnMobile,
          serverUrl: "https://mobile-tikz.example.com",
        });

        expect(html).toContain(mockSvg);
        expect(requestUrl).toHaveBeenCalledWith(
          expect.objectContaining({
            url: "https://mobile-tikz.example.com/api/v1/render/tikz",
          })
        );
      }
    );

    it("モバイル環境で useRemoteOnMobile が false の場合は要求を送らず、無効のエラー表示にする。", async () => {
      (AppPlatform as unknown as { isDesktop: () => boolean }).isDesktop = () => false;
      (AppPlatform as unknown as { isMobile: () => boolean }).isMobile = () => true;
      vi.spyOn(console, "error").mockImplementation(() => {});

      /** リモート描画を無効にした場合の結果 HTML。 */
      const html = await renderTikzToSvg(sampleTikzCode, {
        useRemoteOnMobile: false,
        serverUrl: "https://mobile-tikz.example.com",
      });

      expect(requestUrl).not.toHaveBeenCalled();
      expect(html).toContain("md2pdf-tikz-error");
      expect(html).toContain("モバイル環境でのリモート描画が無効です。");
      expect(html).toContain(sampleTikzCode);
      expect(getTikzCacheSize()).toBe(0);
    });

    it("モバイル環境で useRemoteOnMobile を false にした後は、描画済みの図もエラー表示にする。", async () => {
      (AppPlatform as unknown as { isDesktop: () => boolean }).isDesktop = () => false;
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(requestUrl).mockResolvedValueOnce({
        status: 200,
        headers: {},
        arrayBuffer: new ArrayBuffer(0),
        text: "",
        json: { status: "success", svg: mockSvg },
      });
      /** 設定を切り替える前後で共通のオプション。 */
      const options = { serverUrl: "https://mobile-tikz.example.com" };
      await renderTikzToSvg(sampleTikzCode, { ...options, useRemoteOnMobile: true });

      /** 設定を切った後の結果 HTML。 */
      const html = await renderTikzToSvg(sampleTikzCode, { ...options, useRemoteOnMobile: false });

      expect(html).toContain("モバイル環境でのリモート描画が無効です。");
      expect(html).not.toContain(mockSvg);
      expect(requestUrl).toHaveBeenCalledTimes(1);
    });

    it.each([
      { name: "リモートを優先する", preferLocalOnDesktop: false },
      { name: "ローカルの失敗でフォールバックする", preferLocalOnDesktop: true },
    ])(
      "デスクトップ環境で$name場合は、useRemoteOnMobile が false でもリモート API を呼び出す。",
      async ({ preferLocalOnDesktop }) => {
        vi.spyOn(tikzEngine, "renderLocal").mockRejectedValue(
          new Error("uplatex command not found")
        );
        vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.mocked(requestUrl).mockResolvedValueOnce({
          status: 200,
          headers: {},
          arrayBuffer: new ArrayBuffer(0),
          text: "",
          json: { status: "success", svg: mockSvg },
        });

        /** デスクトップでのリモート描画の結果 HTML。 */
        const html = await renderTikzToSvg(sampleTikzCode, {
          preferLocalOnDesktop,
          useRemoteOnMobile: false,
          serverUrl: "https://tikz.example.com",
        });

        expect(html).toContain(mockSvg);
        expect(requestUrl).toHaveBeenCalledTimes(1);
      }
    );

    it("デスクトップ環境でローカル実行が可能な場合はローカルで SVG を生成する。", async () => {
      /** ローカル実行スパイモック。 */
      const localSpy = vi
        .spyOn(tikzEngine, "renderLocal")
        .mockResolvedValueOnce('<svg id="local-svg"><circle></circle></svg>');

      /** ローカル実行結果 HTML。 */
      const html = await renderTikzToSvg(sampleTikzCode, {
        preferLocalOnDesktop: true,
      });

      expect(html).toContain('<svg id="local-svg"><circle></circle></svg>');
      expect(localSpy).toHaveBeenCalledWith(sampleTikzCode, expect.anything());
      expect(requestUrl).not.toHaveBeenCalled();
    });

    it("デスクトップ環境でローカル実行に失敗した場合、fallbackToRemoteOnPc が true ならリモートへフォールバックする。", async () => {
      vi.spyOn(tikzEngine, "renderLocal").mockRejectedValueOnce(
        new Error("uplatex command not found")
      );

      vi.mocked(requestUrl).mockResolvedValueOnce({
        status: 200,
        headers: {},
        arrayBuffer: new ArrayBuffer(0),
        text: "",
        json: {
          status: "success",
          svg: mockSvg,
        },
      });

      /** フォールバック後のレンダリング結果 HTML。 */
      const html = await renderTikzToSvg(sampleTikzCode, {
        preferLocalOnDesktop: true,
        fallbackToRemoteOnPc: true,
        serverUrl: "https://fallback.example.com",
      });

      expect(html).toContain(mockSvg);
      expect(requestUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          url: "https://fallback.example.com/api/v1/render/tikz",
        })
      );
    });

    it("エラー発生時は例外を投げずにエラー表示 HTML を返す。", async () => {
      vi.mocked(requestUrl).mockResolvedValueOnce({
        status: 500,
        headers: {},
        arrayBuffer: new ArrayBuffer(0),
        text: "Internal Error",
        json: {
          status: "error",
          message: "Internal TeX server error",
        },
      });

      /** エラーフォールバック HTML。 */
      const html = await renderTikzToSvg(sampleTikzCode, {
        preferLocalOnDesktop: false,
        serverUrl: "https://tikz.example.com",
      });

      expect(html).toContain('class="md2pdf-tikz-container md2pdf-tikz-error"');
      expect(html).toContain("TikZ Render Error:");
      expect(html).toContain("Internal TeX server error");
      expect(html).toContain(sampleTikzCode);
    });
  });

  describe("キャッシュのキーと件数", () => {
    /** 切り替える前のサーバー。 */
    const serverA = "https://a.example.com";
    /** 切り替えた後のサーバー。 */
    const serverB = "https://b.example.com";
    /** 描画した経路や宛先を見分けるための SVG。 */
    const localSvg = '<svg id="local"></svg>';
    const svgA = '<svg id="server-a"></svg>';
    const svgB = '<svg id="server-b"></svg>';

    /** 宛先に応じた SVG を返すリモートの描画に差し替える。 */
    function spyRemote() {
      return vi
        .spyOn(tikzEngine, "renderRemote")
        .mockImplementation(async (_code, options) =>
          options?.serverUrl?.includes("b.example.com") ? svgB : svgA
        );
    }

    /** ローカルの描画を、常に失敗するものに差し替える。 */
    function spyFailingLocal() {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});
      return vi
        .spyOn(tikzEngine, "renderLocal")
        .mockRejectedValue(new Error("uplatex command not found"));
    }

    it.each([
      { name: "モバイル", isDesktop: false, preferLocalOnDesktop: undefined },
      { name: "デスクトップでリモートを優先", isDesktop: true, preferLocalOnDesktop: false },
    ])(
      "$nameの場合、サーバーの URL を変えると再び要求し、変えた先の結果を返す。",
      async ({ isDesktop, preferLocalOnDesktop }) => {
        (AppPlatform as unknown as { isDesktop: () => boolean }).isDesktop = () => isDesktop;
        /** リモート描画のスパイ。 */
        const remoteSpy = spyRemote();
        /** 両方の呼び出しで共通のオプション。 */
        const options = { preferLocalOnDesktop };

        await renderTikzToSvg(sampleTikzCode, { ...options, serverUrl: serverA });
        /** サーバーを変えた後の結果 HTML。 */
        const html = await renderTikzToSvg(sampleTikzCode, { ...options, serverUrl: serverB });

        expect(html).toContain(svgB);
        expect(remoteSpy).toHaveBeenCalledTimes(2);
      }
    );

    it("末尾の斜線と前後の空白だけが違う URL は、同じサーバーとして扱う。", async () => {
      /** リモート描画のスパイ。 */
      const remoteSpy = spyRemote();

      await renderTikzToSvg(sampleTikzCode, { preferLocalOnDesktop: false, serverUrl: serverA });
      await renderTikzToSvg(sampleTikzCode, {
        preferLocalOnDesktop: false,
        serverUrl: ` ${serverA}/ `,
      });

      expect(remoteSpy).toHaveBeenCalledTimes(1);
    });

    it("プリアンブルを変えると再び描画する。", async () => {
      /** ローカル描画のスパイ。 */
      const localSpy = vi.spyOn(tikzEngine, "renderLocal").mockResolvedValue(localSvg);

      await renderTikzToSvg(sampleTikzCode, { preamble: "\\usetikzlibrary{arrows}" });
      await renderTikzToSvg(sampleTikzCode, { preamble: "\\usetikzlibrary{calc}" });

      expect(localSpy).toHaveBeenCalledTimes(2);
    });

    it("リモートで描いた結果を、ローカルの描画の結果として返さない。", async () => {
      spyRemote();
      /** ローカル描画のスパイ。 */
      const localSpy = vi.spyOn(tikzEngine, "renderLocal").mockResolvedValue(localSvg);
      await renderTikzToSvg(sampleTikzCode, { preferLocalOnDesktop: false, serverUrl: serverA });

      /** ローカルを優先する設定での結果 HTML。 */
      const html = await renderTikzToSvg(sampleTikzCode, { serverUrl: serverA });

      expect(html).toContain(localSvg);
      expect(localSpy).toHaveBeenCalledTimes(1);
    });

    it("ローカルで描いた結果は、サーバーの URL を変えても使い回す。", async () => {
      /** ローカル描画のスパイ。 */
      const localSpy = vi.spyOn(tikzEngine, "renderLocal").mockResolvedValue(localSvg);

      await renderTikzToSvg(sampleTikzCode, { serverUrl: serverA });
      /** サーバーを変えた後の結果 HTML。 */
      const html = await renderTikzToSvg(sampleTikzCode, { serverUrl: serverB });

      expect(html).toContain(localSvg);
      expect(localSpy).toHaveBeenCalledTimes(1);
    });

    it("フォールバックで描いた結果は、ローカルを再試行せずに使い回す。", async () => {
      /** ローカル描画のスパイ。 */
      const localSpy = spyFailingLocal();
      /** リモート描画のスパイ。 */
      const remoteSpy = spyRemote();

      await renderTikzToSvg(sampleTikzCode, { serverUrl: serverA });
      /** 2 回目の結果 HTML。 */
      const html = await renderTikzToSvg(sampleTikzCode, { serverUrl: serverA });

      expect(html).toContain(svgA);
      expect(localSpy).toHaveBeenCalledTimes(1);
      expect(remoteSpy).toHaveBeenCalledTimes(1);
    });

    it("フォールバックで描いた後にサーバーの URL を変えると、変えた先へ要求する。", async () => {
      spyFailingLocal();
      spyRemote();

      await renderTikzToSvg(sampleTikzCode, { serverUrl: serverA });
      /** サーバーを変えた後の結果 HTML。 */
      const html = await renderTikzToSvg(sampleTikzCode, { serverUrl: serverB });

      expect(html).toContain(svgB);
    });

    it("フォールバックを無効にした後は、リモートで描いた結果を返さない。", async () => {
      spyFailingLocal();
      spyRemote();
      await renderTikzToSvg(sampleTikzCode, { serverUrl: serverA });

      /** フォールバックを無効にした後の結果 HTML。 */
      const html = await renderTikzToSvg(sampleTikzCode, {
        serverUrl: serverA,
        fallbackToRemoteOnPc: false,
      });

      expect(html).toContain("md2pdf-tikz-error");
      expect(html).not.toContain(svgA);
    });

    it("100 件を超えると、古いものから消す。", async () => {
      /** ローカル描画のスパイ。 */
      const localSpy = vi.spyOn(tikzEngine, "renderLocal").mockResolvedValue(localSvg);
      /** 番号ごとに異なる図を描画する。 */
      const render = (index: number) => renderTikzToSvg(`\\node {${index}};`);

      for (let index = 0; index < 100; index++) {
        await render(index);
      }
      // 上限ちょうどまでは、最初の図も残る。
      await render(0);
      expect(localSpy).toHaveBeenCalledTimes(100);

      await render(100);
      expect(getTikzCacheSize()).toBe(100);
      expect(localSpy).toHaveBeenCalledTimes(101);

      // 消えるのは最も古い 1 件だけで、2 番目以降と最新の図は残る。
      await render(1);
      await render(100);
      expect(localSpy).toHaveBeenCalledTimes(101);
      await render(0);
      expect(localSpy).toHaveBeenCalledTimes(102);
    });
  });

  describe("processTikzPlaceholders", () => {
    it("HTML 内のプレースホルダーを正しく検出し、SVG に置換する。", async () => {
      vi.mocked(requestUrl).mockResolvedValueOnce({
        status: 200,
        headers: {},
        arrayBuffer: new ArrayBuffer(0),
        text: "",
        json: {
          status: "success",
          svg: mockSvg,
        },
      });

      /** URL エンコードされた TikZ コード。 */
      const encoded = encodeURIComponent(sampleTikzCode);
      /** プレースホルダーを含む入力 HTML。 */
      const inputHtml = `<p>Before</p><div class="md2pdf-tikz-placeholder" data-code="${encoded}"></div><p>After</p>`;

      /** 置換完了後の HTML。 */
      const result = await processTikzPlaceholders(inputHtml, {
        preferLocalOnDesktop: false,
        serverUrl: "https://tikz.example.com",
      });

      expect(result).toContain("<p>Before</p>");
      expect(result).toContain(mockSvg);
      expect(result).toContain("<p>After</p>");
      expect(result).not.toContain("md2pdf-tikz-placeholder");
    });

    /** `String.prototype.replace` が置換パターンとして解釈する文字列を並べたもの。 */
    const dollarPatterns = "price $& and $$5 and $` and $'";

    it.each([
      {
        name: "成功時の SVG",
        code: sampleTikzCode,
        status: 200,
        json: { status: "success", svg: `<svg><text>${dollarPatterns}</text></svg>` },
        // SVG はサニタイズで書き直されるため、`&` は実体参照になる。
        expected: [`<svg><text>${dollarPatterns.replace("&", "&amp;")}</text></svg>`],
      },
      {
        name: "エラー表示",
        code: "\\node at (0,0) {$$a$$ and $&$};",
        status: 500,
        json: { status: "error", message: "$& $$ $` $'" },
        expected: [
          "Remote TikZ rendering failed (500): $&amp; $$ $` $&#039;",
          "\\node at (0,0) {$$a$$ and $&amp;$};",
        ],
      },
    ])("$name の $ を置換パターンとして解釈しない。", async ({ code, status, json, expected }) => {
      vi.mocked(requestUrl).mockResolvedValueOnce({
        status,
        headers: {},
        arrayBuffer: new ArrayBuffer(0),
        text: "",
        json,
      });
      vi.spyOn(console, "error").mockImplementation(() => {});

      /** プレースホルダーの前後に別の要素を持つ入力 HTML。 */
      const inputHtml = `<p>Before</p><div class="md2pdf-tikz-placeholder" data-code="${encodeURIComponent(code)}"></div><p>After</p>`;

      /** 置換完了後の HTML。 */
      const result = await processTikzPlaceholders(inputHtml, {
        preferLocalOnDesktop: false,
        serverUrl: "https://tikz.example.com",
      });

      for (const text of expected) {
        expect(result).toContain(text);
      }
      expect(result.startsWith("<p>Before</p><div")).toBe(true);
      expect(result.endsWith("</div><p>After</p>")).toBe(true);
      expect(result).not.toContain("md2pdf-tikz-placeholder");
    });
  });

  describe("MarkdownCompiler 統合テスト", () => {
    it("```tikz フェンスブロックが renderAsync で SVG に置換される。", async () => {
      vi.mocked(requestUrl).mockResolvedValueOnce({
        status: 200,
        headers: {},
        arrayBuffer: new ArrayBuffer(0),
        text: "",
        json: {
          status: "success",
          svg: mockSvg,
        },
      });

      /** テスト用 Markdown コンパイラインスタンス。 */
      const compiler = new MarkdownCompiler({
        tikz: { preferLocalOnDesktop: false, serverUrl: "https://tikz.example.com" },
      });

      /** 入力 Markdown テキスト。 */
      const md = `# TikZ Diagram

\`\`\`tikz
\\begin{tikzpicture}
  \\draw (0,0) -- (1,1);
\\end{tikzpicture}
\`\`\`
`;

      /** 非同期レンダリング結果 HTML。 */
      const html = await compiler.renderAsync(md);
      expect(html).toContain("<h1");
      expect(html).toContain(mockSvg);
      expect(html).toContain('class="md2pdf-tikz-container"');
    });

    it("```latex 内に \\begin{tikzpicture} がある場合も SVG に置換される。", async () => {
      vi.mocked(requestUrl).mockResolvedValueOnce({
        status: 200,
        headers: {},
        arrayBuffer: new ArrayBuffer(0),
        text: "",
        json: {
          status: "success",
          svg: mockSvg,
        },
      });

      /** テスト用 Markdown コンパイラインスタンス。 */
      const compiler = new MarkdownCompiler({
        tikz: { preferLocalOnDesktop: false, serverUrl: "https://tikz.example.com" },
      });

      /** 入力 Markdown テキスト。 */
      const md = `\`\`\`latex
\\begin{tikzpicture}
  \\node {Hello};
\\end{tikzpicture}
\`\`\``;

      /** 非同期レンダリング結果 HTML。 */
      const html = await compiler.renderAsync(md);
      expect(html).toContain(mockSvg);
    });

    it("```latex 内に \\begin{tikzpicture} がない場合は通常のコードブロックとして出力される。", async () => {
      /** テスト用 Markdown コンパイラインスタンス。 */
      const compiler = new MarkdownCompiler();
      /** 入力 Markdown テキスト。 */
      const md = `\`\`\`latex
\\documentclass{article}
\\begin{document}
Plain text
\\end{document}
\`\`\``;

      /** 非同期レンダリング結果 HTML。 */
      const html = await compiler.renderAsync(md);
      expect(html).not.toContain("md2pdf-tikz-container");
      expect(html).toContain("<pre><code");
      expect(html).toContain("Plain text");
      expect(requestUrl).not.toHaveBeenCalled();
    });
  });
});

describe("buildTikzRequestHeaders", () => {
  it.each([
    { name: "未指定", apiKey: undefined },
    { name: "空文字", apiKey: "" },
    { name: "空白のみ", apiKey: "   " },
  ])("API キーが$nameなら X-API-Key を付けない。", ({ apiKey }) => {
    expect(buildTikzRequestHeaders(apiKey)).toEqual({ "Content-Type": "application/json" });
  });

  it("API キーの前後の空白を除いて X-API-Key に入れる。", () => {
    expect(buildTikzRequestHeaders(" secret-key ")).toEqual({
      "Content-Type": "application/json",
      "X-API-Key": "secret-key",
    });
  });
});
