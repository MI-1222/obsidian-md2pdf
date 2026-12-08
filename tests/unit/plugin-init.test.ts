import { describe, it, expect, vi, afterEach } from "vitest";
import Md2PdfPlugin from "@/main";
import { App } from "obsidian";
import { getTikzCacheSize, renderTikzToSvg, tikzEngine } from "@/compiler/renderers/tikz";

/**
 * プラグイン初期化およびライフサイクルのテストスイート。
 */
describe("Md2PdfPlugin", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("プラグインインスタンスが正常に生成され、onload および onunload が呼び出し可能であること。", async () => {
    const mockApp = new App();
    const mockManifest = {
      id: "obsidian-md2pdf",
      name: "Markdown to PDF Export",
      version: "0.1.0",
      minAppVersion: "1.4.0",
      description: "Test plugin",
      author: "MI-1222",
      isDesktopOnly: false,
    };

    const plugin = new Md2PdfPlugin(mockApp, mockManifest);
    expect(plugin).toBeDefined();

    const consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    await plugin.onload();
    expect(consoleSpy).toHaveBeenCalledWith("Loading obsidian-md2pdf plugin.");

    plugin.onunload();
    expect(consoleSpy).toHaveBeenCalledWith("Unloading obsidian-md2pdf plugin.");

    consoleSpy.mockRestore();
  });

  it("onunload で TikZ のキャッシュを消すこと。", async () => {
    const plugin = new Md2PdfPlugin(new App(), {
      id: "obsidian-md2pdf",
      name: "Markdown to PDF Export",
      version: "0.1.0",
      minAppVersion: "1.4.0",
      description: "Test plugin",
      author: "MI-1222",
      isDesktopOnly: false,
    });
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(tikzEngine, "renderLocal").mockResolvedValue("<svg></svg>");
    vi.spyOn(tikzEngine, "renderRemote").mockResolvedValue("<svg></svg>");
    await renderTikzToSvg("\\draw (0,0) -- (1,1);");
    expect(getTikzCacheSize()).toBe(1);

    plugin.onunload();

    expect(getTikzCacheSize()).toBe(0);
  });
});
