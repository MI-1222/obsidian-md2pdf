import { MarkdownCompiler, resolveIncludes, stripFrontmatter } from "./markdown-compiler";

/** URL のスキーム (`https:` など) か Windows のドライブ名で始まる文字列。 */
const SCHEME_RE = /^[a-z][a-z\d+.-]*:/i;

/** Vault のファイルを読む手段。Obsidian の API を使う処理は、呼び出し側が実装する。 */
export interface VaultFileSource {
  /**
   * インクルードするテキストファイルを読む。
   * 実装は Vault に登録されたファイルだけを読み、`.obsidian/` などの隠しフォルダは読まない。
   * プラグインの設定には、API キーが含まれるためである。
   *
   * @param path - Vault のルートからのパス。
   * @returns ファイルの内容。ファイルが無ければ `null`。
   */
  readText(path: string): Promise<string | null>;

  /**
   * 画像を読み、HTML の `src` に書く URL にする。省略した場合、画像は集めない。
   *
   * @param path - ノートのフォルダを基準に解決した、Vault のルートからのパス。
   * @param linkpath - ノートに書かれた参照 (URL エンコードを戻したもの)。
   * @returns 画像の URL。画像が無ければ `null`。
   */
  readImage?(path: string, linkpath: string): Promise<string | null>;
}

/** 書き出しの前に集めた内容を引く、同期の関数。 */
export interface VaultResources {
  /**
   * インクルードするファイルの内容を返す。`MarkdownCompilerOptions.fileReader` に渡す。
   *
   * @param reference - インクルード構文に書かれたパス。
   * @returns ファイルの内容。
   * @throws パスが Vault の中を指さない場合と、ファイルを読めなかった場合。
   */
  readInclude(reference: string): string;

  /**
   * 画像の URL を返す。
   *
   * @param src - markdown-it が出力する画像の `src`。
   * @returns 画像の URL。集めていない画像は `undefined`。
   */
  findImage(src: string): string | undefined;
}

/**
 * ノートに書かれたパスを、Vault のルートからのパスにする。
 * 相対パスはノートのフォルダを基準にし、`/` で始まるパスは Vault のルートを基準にする。
 *
 * @param notePath - 書き出すノートの、Vault のルートからのパス。
 * @param reference - ノートに書かれたパス。
 * @returns Vault のルートからのパス。空の場合、URL やドライブ名で始まる場合、
 *   Vault の外やルート自体を指す場合は `null`。
 */
export function resolveVaultPath(notePath: string, reference: string): string | null {
  /** 区切りを `/` にそろえた参照。 */
  const normalized = reference.trim().replace(/\\/g, "/");
  if (normalized.startsWith("//") || SCHEME_RE.test(normalized)) {
    return null;
  }

  /** 解決中のパスの要素。相対パスはノートのフォルダから始める。 */
  const segments = normalized.startsWith("/") ? [] : notePath.split("/").slice(0, -1);
  /** 参照に含まれる、移動や名前の要素。 */
  const parts = normalized.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.length === 0) {
    return null;
  }

  for (const part of parts) {
    if (part !== "..") {
      segments.push(part);
    } else if (segments.pop() === undefined) {
      return null;
    }
  }

  /** 解決したパス。`/C:/` などの指定は、ここでドライブ名が先頭に現れる。 */
  const resolved = segments.join("/");
  return resolved === "" || SCHEME_RE.test(resolved) ? null : resolved;
}

/**
 * 画像の記法 (`![](...)`) で参照されている `src` を集める。
 * コードブロック、インラインコード、`%%` コメントの中は対象にしない。
 *
 * @param markdown - インクルードを展開した後の本文。
 * @returns markdown-it が出力する `src` の一覧 (重複なし、出現順)。
 */
export function findImageSources(markdown: string): string[] {
  /** 書き出しと同じ記法を解析するインスタンス。 */
  const md = new MarkdownCompiler().getMarkdownItInstance();
  /** 見つかった `src`。 */
  const sources = new Set<string>();

  // コンテナの題名は描画のときに解析されるため、トークンの走査ではなく描画して集める。
  md.renderer.rules.image = (tokens, idx) => {
    /** 画像の `src`。 */
    const src = tokens[idx].attrGet("src");
    if (src) {
      sources.add(String(src));
    }
    return "";
  };
  md.render(markdown);

  return [...sources];
}

/**
 * URL エンコードを戻す。戻せない文字列はそのまま返す。
 *
 * @param text - 対象の文字列。
 * @returns エンコードを戻した文字列。
 */
function decodeSafely(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * ファイルを読み、失敗した場合は警告を出して `null` にする。
 *
 * @param path - 警告に出す、読み込むファイルのパス。
 * @param read - 読み込みの処理。
 * @returns 読み込んだ内容。ファイルが無いか、読み込みに失敗した場合は `null`。
 */
async function readSafely(
  path: string,
  read: () => Promise<string | null>
): Promise<string | null> {
  try {
    return await read();
  } catch (error) {
    console.warn(`[obsidian-md2pdf] 「${path}」の読み込みに失敗しました。`, error);
    return null;
  }
}

/**
 * ノートが参照するインクルード先と画像を、書き出しの前に読み込む。
 * 入れ子のインクルードも、ノートのフォルダを基準に解決する。
 * 読み込めないファイルがあっても失敗にせず、そのファイルを引くときの扱いに任せる。
 *
 * @param markdown - 書き出すノートの内容。
 * @param notePath - 書き出すノートの、Vault のルートからのパス。
 * @param source - Vault のファイルを読む手段。
 * @returns 集めた内容を引く関数。
 */
export async function collectVaultResources(
  markdown: string,
  notePath: string,
  source: VaultFileSource
): Promise<VaultResources> {
  /** 読み込んだテキスト。キーは Vault のパスで、読めなかったファイルは `null`。 */
  const texts = new Map<string, string | null>();
  /** 画像の URL。キーは markdown-it が出力する `src`。 */
  const images = new Map<string, string>();

  const readInclude = (reference: string): string => {
    /** 解決した Vault のパス。 */
    const path = resolveVaultPath(notePath, reference);
    if (path === null) {
      throw new Error(`「${reference}」は Vault 内のパスではないため、読み込みに失敗しました。`);
    }
    /** 収集した内容。 */
    const content = texts.get(path);
    if (typeof content !== "string") {
      throw new Error(`「${reference}」のファイルを読み込めないため、展開に失敗しました。`);
    }
    return content;
  };

  /** インクルードの展開の対象。変換と同じく、frontmatter を除く。 */
  const body = stripFrontmatter(markdown);
  /** 収集できた範囲でインクルードを展開した本文。 */
  let expanded: string;
  /** 展開で必要になった、まだ読んでいないパス。 */
  const pending = new Set<string>();

  // 展開を試し、足りないファイルを読む。参照の見つけ方と循環の扱いを、変換と一致させるためである。
  do {
    pending.clear();
    expanded = resolveIncludes(body, (reference) => {
      /** 解決した Vault のパス。 */
      const path = resolveVaultPath(notePath, reference);
      if (path !== null && !texts.has(path)) {
        pending.add(path);
      }
      return readInclude(reference);
    });
    for (const path of pending) {
      texts.set(path, await readSafely(path, () => source.readText(path)));
    }
  } while (pending.size > 0);

  if (source.readImage) {
    for (const src of findImageSources(expanded)) {
      /** ノートに書かれた参照。 */
      const linkpath = decodeSafely(src);
      /** 解決した Vault のパス。外部の URL と Vault の外は `null`。 */
      const path = resolveVaultPath(notePath, linkpath);
      if (path === null) {
        continue;
      }
      /** 画像の URL。 */
      const url = await readSafely(path, async () => source.readImage!(path, linkpath));
      if (url !== null) {
        images.set(src, url);
      }
    }
  }

  return { readInclude, findImage: (src) => images.get(src) };
}
