import { describe, expect, it, vi } from "vitest";
import { App, TFile } from "obsidian";
import { createVaultFileSource } from "../../src/utils/vault-file-source";

/** 指定した検索の結果を返す Vault を作る。 */
function createVault(entry: unknown) {
  const vault = (new App() as any).vault;
  vault.getAbstractFileByPath = vi.fn(() => entry);
  vault.read = vi.fn(async () => "内容");
  return vault;
}

describe("createVaultFileSource", () => {
  it("Vault に登録されたファイルの読み込みに成功。", async () => {
    const file = new (TFile as any)("dir/a.md");
    const vault = createVault(file);

    expect(await createVaultFileSource(vault).readText("dir/a.md")).toBe("内容");
    expect(vault.getAbstractFileByPath).toHaveBeenCalledWith("dir/a.md");
    expect(vault.read).toHaveBeenCalledWith(file);
  });

  it("区切りを `/` にそろえて検索することに成功。", async () => {
    const vault = createVault(null);

    await createVaultFileSource(vault).readText("dir\\a.md");

    expect(vault.getAbstractFileByPath).toHaveBeenCalledWith("dir/a.md");
  });

  it.each([
    ["登録の無いパス", null],
    ["フォルダ", { path: "dir" }],
  ])("%sを読まずに null を返すことに成功。", async (_name, entry) => {
    const vault = createVault(entry);

    expect(await createVaultFileSource(vault).readText("dir")).toBeNull();
    expect(vault.read).not.toHaveBeenCalled();
  });

  it.each([
    ".obsidian/app.json",
    "dir/.hidden/a.md",
    "dir/.env",
    "dir\\.env",
    "../secret.md",
    "dir/../secret.md",
  ])("隠しパス %s を検索せずに null を返すことに成功。", async (path) => {
    const vault = createVault(new (TFile as any)(path));

    expect(await createVaultFileSource(vault).readText(path)).toBeNull();
    expect(vault.getAbstractFileByPath).not.toHaveBeenCalled();
    expect(vault.read).not.toHaveBeenCalled();
  });
});
