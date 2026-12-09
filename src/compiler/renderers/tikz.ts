import { requestUrl, type RequestUrlParam, type RequestUrlResponse } from "obsidian";
import { AppPlatform } from "../../utils/platform";
import { sanitizeSvg } from "../sanitize";
import type { TikzRenderOptions } from "../types";
import type { components } from "../../types/tikz-api";

/** TikZ レンダリングサーバーの URL が無いことを利用者に伝える文。 */
export const TIKZ_SERVER_UNSET_MESSAGE =
  "TikZ サーバーが未設定です。プラグインの設定でサーバー URL を入力してください。";

/** モバイルでのリモート描画が設定で無効なため、TikZ を描けないことを利用者に伝える文。 */
const TIKZ_MOBILE_REMOTE_DISABLED_MESSAGE =
  "モバイル環境でのリモート描画が無効です。プラグインの設定で「モバイル環境でリモートサーバーを使用」を有効にしてください。";

/** tex-tikz-server が `timeout_ms` に受け付ける下限 (ミリ秒)。 */
const TIKZ_TIMEOUT_MIN_MS = 1000;

/** tex-tikz-server が `timeout_ms` に受け付ける上限 (ミリ秒)。 */
export const TIKZ_TIMEOUT_MAX_MS = 15000;

/** `timeout_ms` の指定が無い場合の値 (ミリ秒)。tex-tikz-server の API の既定値と同じ。 */
const TIKZ_TIMEOUT_DEFAULT_MS = 10000;

/** 応答を待つ上限を決めるときに、コンパイルの制限時間へ足す通信の余裕 (ミリ秒)。 */
const TIKZ_RESPONSE_MARGIN_MS = 5000;

/** macOS で TeX のコマンドと、TeX が呼び出す外部コマンドが置かれる標準のディレクトリ。 */
const MACOS_TEX_DIRECTORIES = ["/Library/TeX/texbin", "/opt/homebrew/bin", "/usr/local/bin"];

/**
 * ローカルの TeX で使う文書の雛形のうち、追加のプリアンブルより前の部分。
 * 同じノートがローカルとリモートで同じ結果になるよう、tex-tikz-server の雛形に揃える。
 *
 * - `pgfsysdriver` と文書クラスの `dvisvgm` は、TikZ と graphicx に dvisvgm 用のドライバを使わせる。
 *   指定しないと、回転や拡大が PostScript の special になり、SVG に反映されない。
 * - `pgfplots` は、ファイルがある場合だけ読み込む。サーバーは常に読み込むが、
 *   BasicTeX などの小さな環境には無く、無条件に読み込むと `pgfplots` を使わない図まで描けなくなる。
 */
const LOCAL_TEX_TEMPLATE_HEAD = `\\def\\pgfsysdriver{pgfsys-dvisvgm.def}
\\documentclass[dvisvgm, uplatex, tikz, border=0pt, class=jsarticle]{standalone}
\\usetikzlibrary{arrows.meta, positioning, calc, backgrounds, quotes, angles, fpu}
\\usepackage{amsmath, amssymb}
\\IfFileExists{pgfplots.sty}{%
  \\usepackage{pgfplots}%
  \\pgfplotsset{
    compat=1.18,
    every axis/.append style={
      restrict y to domain=-1000:1000,
      restrict x to domain=-1000:1000
    }
  }%
}{}
`;

/** TikZ キャッシュに残す件数の上限。 */
const TIKZ_CACHE_MAX_ENTRIES = 100;

/**
 * TikZ レンダリング結果のインメモリキャッシュ。
 * キーは `createCacheKey` の文字列、値はコンテナで包んだ SVG の HTML。登録の古い順に並ぶ。
 */
const tikzCache = new Map<string, string>();

/**
 * HTML 特殊文字をエスケープする。
 *
 * @param text - エスケープ対象の文字列。
 * @returns エスケープされた文字列。
 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/**
 * キャッシュキーを生成する。
 * 同じコードでも、描いた経路とサーバーが違えば結果が違いうるため、キーを分ける。
 *
 * @param code - TikZ コード。
 * @param options - レンダラー設定オプション。`preamble` と、リモートでは `serverUrl` を使う。
 * @param route - SVG を作る経路。`fallback` はローカルの失敗後のリモート、`remote` は最初からリモート。
 * @returns キャッシュキー。
 */
function createCacheKey(
  code: string,
  options: TikzRenderOptions,
  route: "local" | "fallback" | "remote"
): string {
  /** 結果を作るサーバー。ローカルの結果はサーバーに依存しないため含めない。 */
  const serverUrl = route === "local" ? undefined : resolveTikzServerUrl(options.serverUrl);

  return JSON.stringify([route, serverUrl ?? "", options.preamble ?? "", code.trim()]);
}

/**
 * 描画結果をキャッシュに登録する。上限を超えた分は、登録の古いものから消す。
 *
 * @param key - キャッシュキー。
 * @param html - コンテナで包んだ SVG の HTML。
 */
function storeTikzCache(key: string, html: string): void {
  tikzCache.set(key, html);
  for (const oldestKey of tikzCache.keys()) {
    if (tikzCache.size <= TIKZ_CACHE_MAX_ENTRIES) {
      break;
    }
    tikzCache.delete(oldestKey);
  }
}

/**
 * TikZ キャッシュをクリアする。
 */
export function clearTikzCache(): void {
  tikzCache.clear();
}

/**
 * 現在保持している TikZ キャッシュの件数を取得する。
 *
 * @returns キャッシュ件数。
 */
export function getTikzCacheSize(): number {
  return tikzCache.size;
}

/**
 * 設定されたサーバー URL を、要求先の組み立てに使う形に整える。
 * 前後の空白と末尾の `/` を除く。
 * 既定の送り先は持たない。ノートの内容を、利用者が指定していない宛先へ送らないためである。
 *
 * @param serverUrl - 設定されたサーバー URL。
 * @returns 整えた URL。URL が無い場合は undefined。
 */
export function resolveTikzServerUrl(serverUrl?: string): string | undefined {
  return serverUrl?.trim().replace(/\/+$/, "") || undefined;
}

/**
 * tex-tikz-server の描画 API に送るリクエストヘッダーを組み立てる。
 *
 * @param apiKey - 設定された API キー。空白を除いて空の場合は送らない。
 * @returns JSON の本文を送るためのヘッダー。API キーは `X-API-Key` に入れる。
 */
export function buildTikzRequestHeaders(apiKey?: string): Record<string, string> {
  /** HTTP リクエストヘッダー。 */
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (apiKey && apiKey.trim() !== "") {
    headers["X-API-Key"] = apiKey.trim();
  }

  return headers;
}

/**
 * 設定された制限時間を、サーバーに送る `timeout_ms` の範囲に収める。
 *
 * @param timeoutMs - 設定された制限時間 (ミリ秒)。
 * @returns 範囲内の整数。指定が無いか有限の数でない場合は既定値。
 */
function clampTikzTimeout(timeoutMs?: number): number {
  if (timeoutMs === undefined || !Number.isFinite(timeoutMs)) {
    return TIKZ_TIMEOUT_DEFAULT_MS;
  }

  return Math.min(TIKZ_TIMEOUT_MAX_MS, Math.max(TIKZ_TIMEOUT_MIN_MS, Math.trunc(timeoutMs)));
}

/**
 * tex-tikz-server へ要求を送り、応答を待つ時間に上限を設ける。
 * `requestUrl` にはタイムアウトの指定も中断の手段も無いため、上限を超えたら結果を待たずに失敗にする。
 * 送った要求は取り消されず、後から届いた応答は捨てる。
 *
 * @param request - `requestUrl` に渡す要求。
 * @param compileTimeoutMs - サーバーに許すコンパイルの制限時間 (ミリ秒)。通信の余裕を足した時間だけ待つ。
 * @returns サーバーの応答。
 * @throws 上限までに応答が無い場合と、通信に失敗した場合。
 */
export async function requestTikzServer(
  request: RequestUrlParam,
  compileTimeoutMs: number = TIKZ_TIMEOUT_DEFAULT_MS
): Promise<RequestUrlResponse> {
  /** 応答を待つ上限 (ミリ秒)。 */
  const waitMs = compileTimeoutMs + TIKZ_RESPONSE_MARGIN_MS;
  /** 打ち切りのタイマー。 */
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** 上限を超えると失敗する Promise。 */
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`TikZ サーバーから応答がありません (${waitMs}ms で打ち切り)`));
    }, waitMs);
  });

  try {
    return await Promise.race([requestUrl(request), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * リモートの tex-tikz-server API を呼び出して TikZ を SVG に変換する。
 *
 * @param code - TikZ コード。
 * @param options - レンダラー設定オプション。
 * @returns 生成された SVG 文字列。
 * @throws サーバー URL が無い場合 (要求は送らない)、応答が無く打ち切った場合、
 * サーバーが描画に失敗した場合。
 */
export async function renderTikzRemote(
  code: string,
  options: TikzRenderOptions = {}
): Promise<string> {
  /** サーバーベース URL。 */
  const serverUrl = resolveTikzServerUrl(options.serverUrl);
  if (!serverUrl) {
    throw new Error(TIKZ_SERVER_UNSET_MESSAGE);
  }
  /** レンダリング API エンドポイント。 */
  const endpoint = `${serverUrl}/api/v1/render/tikz`;
  /** サーバーに送るコンパイルの制限時間 (ミリ秒)。 */
  const timeoutMs = clampTikzTimeout(options.timeoutMs);

  /** API リクエストボディ。 */
  const requestBody: components["schemas"]["RenderTikzRequest"] = {
    code,
    format: "svg",
    preamble: options.preamble,
    timeout_ms: timeoutMs,
  };

  /** HTTP レスポンス。 */
  const response = await requestTikzServer(
    {
      url: endpoint,
      method: "POST",
      headers: buildTikzRequestHeaders(options.apiKey),
      body: JSON.stringify(requestBody),
      throw: false,
    },
    timeoutMs
  );

  if (response.status === 200) {
    const data = response.json as components["schemas"]["RenderTikzResponse"];
    if (data && data.svg) {
      return data.svg;
    }
    throw new Error("Invalid response format: missing SVG content.");
  }

  if (response.status === 422) {
    const data = response.json as components["schemas"]["CompileErrorResponse"];
    const logDetails = data?.log ? `\nLog:\n${data.log}` : "";
    throw new Error(
      `TikZ compilation failed: ${data?.message || "Unknown compile error"}${logDetails}`
    );
  }

  const errorData = response.json as components["schemas"]["ErrorResponse"];
  const errorMessage =
    errorData?.message || `HTTP ${response.status}: ${response.text || "Request failed"}`;
  throw new Error(`Remote TikZ rendering failed (${response.status}): ${errorMessage}`);
}

/**
 * ローカルの TeX コマンドに渡す環境変数を作る。
 *
 * Finder や Dock から起動した macOS のアプリの `PATH` には、TeX の置き場所が含まれない。
 * そのため macOS では、標準の置き場所のうち `PATH` に無いものを末尾に足す。
 * 末尾に足すので、元の `PATH` にあるコマンドが優先される。
 *
 * @returns macOS では `PATH` を補った環境変数。それ以外では undefined (現在の環境を引き継ぐ)。
 */
function createTexEnv(): NodeJS.ProcessEnv | undefined {
  if (!AppPlatform.isMacOS()) {
    return undefined;
  }

  /** 現在の `PATH` の要素。空の要素はカレントディレクトリを指すため、空の `PATH` は分割しない。 */
  const entries = process.env.PATH ? process.env.PATH.split(":") : [];
  /** `PATH` に無い標準の置き場所。 */
  const missing = MACOS_TEX_DIRECTORIES.filter((directory) => !entries.includes(directory));

  return { ...process.env, PATH: [...entries, ...missing].join(":") };
}

/**
 * デスクトップ環境でローカルの TeX コマンド (uplatex -> dvisvgm) を実行して SVG を生成する。
 * macOS では、TeX の標準の置き場所を `PATH` に補って実行する。
 * 文書は、tex-tikz-server と同じ雛形 (`LOCAL_TEX_TEMPLATE_HEAD`) で作る。
 *
 * @param code - TikZ コード。
 * @param options - レンダラー設定オプション。
 * @returns 生成された SVG 文字列。
 */
export async function renderTikzLocal(
  code: string,
  options: TikzRenderOptions = {}
): Promise<string> {
  // Node.js 環境でなければ実行不可
  if (typeof process === "undefined" || !process.versions?.node) {
    throw new Error("Local TeX compilation is only supported in desktop Node.js environment.");
  }

  /* eslint-disable @typescript-eslint/no-require-imports */
  const fs = require("fs");
  const path = require("path");
  const os = require("os");
  const { execFile } = require("child_process");
  /* eslint-enable @typescript-eslint/no-require-imports */

  /** 作業用一時ディレクトリパス。 */
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "md2pdf-tikz-"));
  /** 一時 TeX ファイルパス。 */
  const texFile = path.join(tempDir, "document.tex");
  /** 一時 DVI ファイルパス。 */
  const dviFile = path.join(tempDir, "document.dvi");
  /** 出力 SVG ファイルパス。 */
  const svgFile = path.join(tempDir, "document.svg");

  /** 追加プリアンブル定義。 */
  const preamble = options.preamble ? `${options.preamble}\n` : "";
  /** コンパイル対象の完全な LaTeX ドキュメントソース。 */
  const texSource = `${LOCAL_TEX_TEMPLATE_HEAD}${preamble}\\errorcontextlines=10
\\begin{document}
${code}
\\end{document}
`;

  try {
    fs.writeFileSync(texFile, texSource, "utf-8");

    /** 外部コマンドに渡す環境変数。 */
    const env = createTexEnv();

    /** 外部コマンドを Promise 化して実行するヘルパー関数。 */
    const execPromise = (cmd: string, args: string[], cwd: string, timeout: number) => {
      return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
        execFile(
          cmd,
          args,
          { cwd, timeout, env },
          (error: Error | null, stdout: string, stderr: string) => {
            if (error) {
              reject(error);
            } else {
              resolve({ stdout, stderr });
            }
          }
        );
      });
    };

    /** タイムアウト設定値 (ms)。 */
    const timeout = options.timeoutMs ?? 10000;

    // 1. uplatex による DVI コンパイル。
    await execPromise(
      "uplatex",
      ["-interaction=nonstopmode", "-halt-on-error", "document.tex"],
      tempDir,
      timeout
    );

    // 2. dvisvgm による SVG 変換。
    // dvisvgm は既定では TeX Live の日本語のフォントの対応表 `kanjix.map` を読まず、
    // 日本語の文字の図形を作れない。`+` を付けて既定の対応表に追加する。
    // 表が見つからない環境でも、dvisvgm は警告を出すだけで変換を続ける。
    await execPromise(
      "dvisvgm",
      ["--no-fonts", "--exact", "--fontmap=+kanjix.map", "document.dvi", "-o", "document.svg"],
      tempDir,
      timeout
    );

    if (fs.existsSync(svgFile)) {
      const svgContent = fs.readFileSync(svgFile, "utf-8");
      return svgContent;
    }

    throw new Error("SVG output file was not generated.");
  } finally {
    // 一時ファイルのクリーンアップ。
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // クリーンアップエラーは無視する。
    }
  }
}

/** TikZ レンダリング実行ハンドラ群 (テスト時のモック注入・スパイ対応)。 */
export const tikzEngine = {
  renderLocal: renderTikzLocal,
  renderRemote: renderTikzRemote,
};

/**
 * TikZ コードを SVG に変換する（キャッシュ・プラットフォーム判定・ハイブリッドフォールバック対応）。
 * デスクトップ以外で `useRemoteOnMobile` が false の場合は、要求を送らずにエラー表示を返す。
 * 描画済みの図があっても、キャッシュからは返さない。
 * キャッシュから返すのは、現在の設定で使う経路 (リモートは同じサーバー) で描いた図だけである。
 * 得られた SVG は、`sanitizeSvg` でサニタイズしてから返す。
 * サニタイズの結果に `<svg>` 要素が無い場合は、エラー表示を返し、キャッシュしない。
 *
 * @param code - TikZ コード。
 * @param options - レンダラー設定オプション。
 * @returns レンダリングされた SVG またはエラー表示コンテナ HTML。
 */
export async function renderTikzToSvg(
  code: string,
  options: TikzRenderOptions = {}
): Promise<string> {
  /** デスクトップ環境フラグ。 */
  const isDesktop = AppPlatform.isDesktop();
  /** 設定でモバイルのリモート描画が無効かどうか。 */
  const remoteDisabled = !isDesktop && options.useRemoteOnMobile === false;

  /** デスクトップでローカル実行を優先するかどうかのフラグ。 */
  const preferLocal = options.preferLocalOnDesktop ?? true;
  /** ローカル失敗時にリモートへフォールバックするかどうかのフラグ。 */
  const fallbackToRemote = options.fallbackToRemoteOnPc ?? true;

  /** ローカルの TeX で描くかどうか。 */
  const usesLocal = isDesktop && preferLocal;
  /** 最初に試す経路で描いた結果のキー。 */
  const primaryKey = createCacheKey(code, options, usesLocal ? "local" : "remote");
  /** フォールバックで描いた結果のキー。 */
  const fallbackKey = createCacheKey(code, options, "fallback");
  /** キャッシュ済みの HTML。現在の設定で使わない経路の結果は返さない。 */
  const cachedSvg = remoteDisabled
    ? undefined
    : (tikzCache.get(primaryKey) ??
      (usesLocal && fallbackToRemote ? tikzCache.get(fallbackKey) : undefined));
  if (cachedSvg) {
    return cachedSvg;
  }

  try {
    let svg: string;
    /** 結果を登録するキー。実際に描いた経路のものにする。 */
    let cacheKey = primaryKey;

    if (usesLocal) {
      try {
        svg = await tikzEngine.renderLocal(code, options);
      } catch (localError) {
        if (fallbackToRemote) {
          console.warn(
            "[obsidian-md2pdf] Local TikZ rendering failed, falling back to remote server:",
            localError
          );
          svg = await tikzEngine.renderRemote(code, options);
          cacheKey = fallbackKey;
        } else {
          throw localError;
        }
      }
    } else if (remoteDisabled) {
      // ローカルの TeX が無い環境では、リモートが無効なら描く手段が無い。
      throw new Error(TIKZ_MOBILE_REMOTE_DISABLED_MESSAGE);
    } else {
      svg = await tikzEngine.renderRemote(code, options);
    }

    /** サニタイズした SVG 文字列。 */
    const sanitizedSvg = sanitizeSvg(svg);
    // 描画に成功した結果でも SVG とは限らず、サニタイズで全体が除かれる場合もある。
    if (!/<svg[\s>]/.test(sanitizedSvg)) {
      throw new Error("Invalid SVG output: missing <svg> element.");
    }

    /** コンテナでラップされた SVG HTML。 */
    const wrappedHtml = `<div class="md2pdf-tikz-container" align="center">${sanitizedSvg}</div>`;
    storeTikzCache(cacheKey, wrappedHtml);
    return wrappedHtml;
  } catch (error) {
    console.error("[obsidian-md2pdf] TikZ render error:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return `<div class="md2pdf-tikz-container md2pdf-tikz-error" align="center"><pre class="md2pdf-error-log">TikZ Render Error: ${escapeHtml(
      errorMessage
    )}</pre><pre><code class="language-tikz">${escapeHtml(code)}</code></pre></div>`;
  }
}

/**
 * HTML 内の TikZ プレースホルダーを非同期に検出し、実際の SVG またはエラー HTML に一括置換する。
 *
 * @param html - 置換対象の HTML 文字列。
 * @param options - TikZ レンダラー設定オプション。
 * @returns プレースホルダーが置換された HTML 文字列。
 */
export async function processTikzPlaceholders(
  html: string,
  options: TikzRenderOptions = {}
): Promise<string> {
  /** プレースホルダー検出用正規表現。 */
  const placeholderRegex =
    /<div\s+class="md2pdf-tikz-placeholder"\s+data-code="([^"]*)"\s*><\/div>/g;

  /** マッチしたプレースホルダー情報の配列。 */
  const matches: Array<{ fullMatch: string; code: string }> = [];
  let match: RegExpExecArray | null;

  while ((match = placeholderRegex.exec(html)) !== null) {
    const encodedCode = match[1];
    const code = decodeURIComponent(encodedCode);
    matches.push({
      fullMatch: match[0],
      code,
    });
  }

  if (matches.length === 0) {
    return html;
  }

  /** 置換後の HTML 文字列。 */
  let resultHtml = html;
  for (const item of matches) {
    const rendered = await renderTikzToSvg(item.code, options);
    // 文字列を直接渡すと `$&` などが置換パターンになるため、関数で渡す。
    resultHtml = resultHtml.replace(item.fullMatch, () => rendered);
  }

  return resultHtml;
}
