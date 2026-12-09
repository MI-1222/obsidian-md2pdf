import { describe, it, expect } from "vitest";
import {
  DEFAULT_SETTINGS,
  HIGHLIGHT_THEMES,
  MARKDOWN_THEMES,
  PDF_ORIENTATIONS,
  PDF_PAPER_FORMATS,
  type Md2PdfSettings,
} from "@/settings";
import { resolveSettings, sanitizeSettings } from "@/settings/resolve";
import { deepFreeze, deepMerge } from "@/utils/object";

/** 既定値の複製を返し、テストごとに自由に書き換えられるようにする。 */
function cloneDefaults(): Md2PdfSettings {
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Md2PdfSettings;
}

describe("deepFreeze", () => {
  it("入れ子のオブジェクトまで凍結し、同じオブジェクトを返す。", () => {
    const value = { a: { b: { c: 1 } }, d: 2 };
    const frozen = deepFreeze(value);

    expect(frozen).toBe(value);
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(value.a)).toBe(true);
    expect(Object.isFrozen(value.a.b)).toBe(true);
  });

  it("プリミティブ値と null はそのまま返す。", () => {
    expect(deepFreeze(1)).toBe(1);
    expect(deepFreeze("a")).toBe("a");
    expect(deepFreeze(null)).toBe(null);
  });
});

describe("deepMerge の複製", () => {
  it("ソースが空でも、ターゲットの入れ子のオブジェクトを共有しない。", () => {
    const target = { a: { b: { c: 1 } } };
    const result = deepMerge(target, undefined);

    expect(result).toEqual(target);
    expect(result.a).not.toBe(target.a);
    expect(result.a.b).not.toBe(target.a.b);
  });

  it("ソースに無い入れ子を書き換えても、ターゲットが変わらない。", () => {
    const target = { a: { b: 1 }, x: { y: 1 } };
    const result = deepMerge(target, { a: { b: 2 } });
    result.x.y = 99;

    expect(target.x.y).toBe(1);
    expect(target.a.b).toBe(1);
  });

  it("ターゲットに無いキーのソースのオブジェクトも、ソースと共有しない。", () => {
    const source = { extra: { n: 1 } };
    const result = deepMerge({ a: 1 } as Record<string, unknown>, source);

    expect(result.extra).toEqual({ n: 1 });
    expect(result.extra).not.toBe(source.extra);
  });
});

describe("DEFAULT_SETTINGS の凍結", () => {
  it("入れ子のオブジェクトまで凍結されている。", () => {
    expect(Object.isFrozen(DEFAULT_SETTINGS)).toBe(true);
    expect(Object.isFrozen(DEFAULT_SETTINGS.tikz)).toBe(true);
    expect(Object.isFrozen(DEFAULT_SETTINGS.pdf.margin)).toBe(true);
    expect(Object.isFrozen(DEFAULT_SETTINGS.integrations.plantuml)).toBe(true);
  });
});

describe("resolveSettings", () => {
  it("保存データが無い場合は既定値と同じ内容で、オブジェクトは共有しない。", () => {
    const settings = resolveSettings(null);

    expect(settings).toEqual(DEFAULT_SETTINGS);
    expect(settings).not.toBe(DEFAULT_SETTINGS);
    expect(settings.tikz).not.toBe(DEFAULT_SETTINGS.tikz);
    expect(settings.pdf.margin).not.toBe(DEFAULT_SETTINGS.pdf.margin);
    expect(settings.integrations.gdrive).not.toBe(DEFAULT_SETTINGS.integrations.gdrive);
  });

  it("返した設定を変えても、既定値が変わらない。", () => {
    const settings = resolveSettings(null);
    settings.tikz.serverUrl = "https://changed.example.com";
    settings.pdf.margin.top = "99mm";
    settings.integrations.plantuml.serverUrl = "https://changed.example.com";

    expect(DEFAULT_SETTINGS.tikz.serverUrl).toBe("");
    expect(DEFAULT_SETTINGS.pdf.margin.top).toBe("15mm");
    expect(DEFAULT_SETTINGS.integrations.plantuml.serverUrl).toBe(
      "https://www.plantuml.com/plantuml"
    );
  });

  it("保存データの一部の値を採用し、残りは既定値で補う。", () => {
    const settings = resolveSettings({
      pdf: { format: "A3", margin: { top: "20mm" } },
      style: { theme: "custom", breaks: true },
    });

    expect(settings.pdf.format).toBe("A3");
    expect(settings.pdf.margin).toEqual({
      top: "20mm",
      right: "15mm",
      bottom: "15mm",
      left: "15mm",
    });
    expect(settings.pdf.orientation).toBe("portrait");
    expect(settings.style.theme).toBe("custom");
    expect(settings.style.breaks).toBe(true);
    expect(settings.tikz).toEqual(DEFAULT_SETTINGS.tikz);
  });

  it.each<[string, unknown]>([
    ["undefined", undefined],
    ["null", null],
    ["数値", 5],
    ["文字列", "abc"],
    ["配列", []],
  ])("保存データが %s の場合は既定値になる。", (_name, loaded) => {
    expect(resolveSettings(loaded)).toEqual(DEFAULT_SETTINGS);
  });

  it("不正な値を含む保存データでも、検証して既定値に戻す。", () => {
    const settings = resolveSettings({ pdf: { format: "B5" }, tikz: { timeoutMs: "abc" } });

    expect(settings.pdf.format).toBe("A4");
    expect(settings.tikz.timeoutMs).toBe(10000);
  });
});

describe("sanitizeSettings", () => {
  it("既定値そのものを渡しても、同じ内容の新しいオブジェクトを返す。", () => {
    const result = sanitizeSettings(cloneDefaults(), DEFAULT_SETTINGS);

    expect(result).toEqual(DEFAULT_SETTINGS);
  });

  it("引数のオブジェクトを書き換えず、結果とも共有しない。", () => {
    const input = cloneDefaults();
    input.pdf.format = "B5" as never;
    const result = sanitizeSettings(input, DEFAULT_SETTINGS);

    expect(input.pdf.format).toBe("B5");
    expect(result.pdf).not.toBe(input.pdf);
    expect(result.pdf.margin).not.toBe(input.pdf.margin);
  });

  describe("列挙型", () => {
    it.each(PDF_PAPER_FORMATS.map((value) => [value]))("用紙 %s を維持する。", (format) => {
      const input = cloneDefaults();
      input.pdf.format = format;
      expect(sanitizeSettings(input, DEFAULT_SETTINGS).pdf.format).toBe(format);
    });

    it.each(PDF_ORIENTATIONS.map((value) => [value]))("向き %s を維持する。", (orientation) => {
      const input = cloneDefaults();
      input.pdf.orientation = orientation;
      expect(sanitizeSettings(input, DEFAULT_SETTINGS).pdf.orientation).toBe(orientation);
    });

    it.each(MARKDOWN_THEMES.map((value) => [value]))("テーマ %s を維持する。", (theme) => {
      const input = cloneDefaults();
      input.style.theme = theme;
      expect(sanitizeSettings(input, DEFAULT_SETTINGS).style.theme).toBe(theme);
    });

    it.each(HIGHLIGHT_THEMES.map((value) => [value]))(
      "ハイライト %s を維持する。",
      (highlightTheme) => {
        const input = cloneDefaults();
        input.style.highlightTheme = highlightTheme;
        expect(sanitizeSettings(input, DEFAULT_SETTINGS).style.highlightTheme).toBe(highlightTheme);
      }
    );

    it.each<[string, string, unknown]>([
      ["一覧に無い用紙", "format", "B5"],
      ["小文字の用紙", "format", "a4"],
      ["空の用紙", "format", ""],
      ["数値の用紙", "format", 4],
      ["null の用紙", "format", null],
      ["組み込みのプロパティ名の用紙", "format", "toString"],
      ["一覧に無い向き", "orientation", "diagonal"],
      ["大文字の向き", "orientation", "Portrait"],
    ])("%s は既定値に戻す。", (_name, key, value) => {
      const input = cloneDefaults() as unknown as { pdf: Record<string, unknown> };
      input.pdf[key] = value;
      const result = sanitizeSettings(input, DEFAULT_SETTINGS);

      expect(result.pdf[key as "format" | "orientation"]).toBe(
        DEFAULT_SETTINGS.pdf[key as "format" | "orientation"]
      );
    });

    it.each<[string, string, unknown, string]>([
      ["一覧に無いテーマ", "theme", "solarized", "github-light"],
      ["組み込みのプロパティ名のテーマ", "theme", "constructor", "github-light"],
      ["数値のテーマ", "theme", 1, "github-light"],
      ["一覧に無いハイライト", "highlightTheme", "monokai", "github"],
      ["オブジェクトのハイライト", "highlightTheme", {}, "github"],
    ])("%s は既定値に戻す。", (_name, key, value, expected) => {
      const input = cloneDefaults() as unknown as { style: Record<string, unknown> };
      input.style[key] = value;

      expect(sanitizeSettings(input, DEFAULT_SETTINGS).style[key as "theme"]).toBe(expected);
    });
  });

  describe("timeoutMs", () => {
    it.each<[string, unknown, number]>([
      ["範囲内の値", 5000, 5000],
      ["サーバーの上限を超える保存済みの値", 30000, 30000],
      ["下限に満たない正の値 (丸めは送信時に行う)", 1, 1],
      ["小数", 2500.5, 2500.5],
      ["0", 0, 10000],
      ["負数", -1, 10000],
      ["NaN", Number.NaN, 10000],
      ["Infinity", Number.POSITIVE_INFINITY, 10000],
      ["数字の文字列", "5000", 10000],
      ["文字列", "abc", 10000],
      ["null", null, 10000],
      ["真偽値", true, 10000],
    ])("%s は %s の扱いになる。", (_name, value, expected) => {
      const input = cloneDefaults() as unknown as { tikz: Record<string, unknown> };
      input.tikz.timeoutMs = value;

      expect(sanitizeSettings(input, DEFAULT_SETTINGS).tikz.timeoutMs).toBe(expected);
    });
  });

  describe("型と構造", () => {
    it.each<[string, string, unknown]>([
      ["真偽値の代わりの文字列", "printBackground", "yes"],
      ["真偽値の代わりの数値", "displayHeaderFooter", 1],
      ["文字列の代わりの数値", "headerTemplate", 5],
    ])("%s は既定値に戻す。", (_name, key, value) => {
      const input = cloneDefaults() as unknown as { pdf: Record<string, unknown> };
      input.pdf[key] = value;
      const result = sanitizeSettings(input, DEFAULT_SETTINGS);

      expect(result.pdf[key as "printBackground"]).toBe(
        DEFAULT_SETTINGS.pdf[key as "printBackground"]
      );
    });

    it.each<[string, unknown]>([
      ["null", null],
      ["数値", 5],
      ["文字列", "abc"],
      ["配列", []],
    ])("セクション全体が %s の場合は、そのセクションの既定値になる。", (_name, value) => {
      const input = cloneDefaults() as unknown as Record<string, unknown>;
      input.pdf = value;
      input.tikz = value;
      const result = sanitizeSettings(input, DEFAULT_SETTINGS);

      expect(result.pdf).toEqual(DEFAULT_SETTINGS.pdf);
      expect(result.tikz).toEqual(DEFAULT_SETTINGS.tikz);
      expect(result.pdf).not.toBe(DEFAULT_SETTINGS.pdf);
      expect(result.pdf.margin).not.toBe(DEFAULT_SETTINGS.pdf.margin);
    });

    it("入れ子の余白が壊れていても、余白だけを既定値に戻す。", () => {
      const input = cloneDefaults() as unknown as { pdf: Record<string, unknown> };
      input.pdf.margin = { top: 10, right: "5mm" };
      const result = sanitizeSettings(input, DEFAULT_SETTINGS);

      expect(result.pdf.margin).toEqual({
        top: "15mm",
        right: "5mm",
        bottom: "15mm",
        left: "15mm",
      });
    });

    it("既定値に無いキーはそのまま残す。", () => {
      const input = cloneDefaults() as unknown as Record<string, unknown>;
      input.future = { flag: true };
      (input.pdf as Record<string, unknown>).futureOption = "x";
      const result = sanitizeSettings(input, DEFAULT_SETTINGS) as unknown as Record<
        string,
        unknown
      >;

      expect(result.future).toEqual({ flag: true });
      expect((result.pdf as Record<string, unknown>).futureOption).toBe("x");
    });

    it("入力が欠けている項目は、既定値で補う。", () => {
      const result = sanitizeSettings({ pdf: {} }, DEFAULT_SETTINGS);

      expect(result).toEqual(DEFAULT_SETTINGS);
    });
  });
});
