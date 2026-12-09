import { deepFreeze, type DeepReadonly } from "../utils/object";
import type { Md2PdfSettings } from "./types";

/**
 * obsidian-md2pdf プラグインのデフォルト設定値。
 * 入れ子も含めて凍結しており、書き換えられない。実際の設定は `resolveSettings` で複製して使う。
 */
export const DEFAULT_SETTINGS: DeepReadonly<Md2PdfSettings> = deepFreeze<Md2PdfSettings>({
  tikz: {
    serverUrl: "",
    apiKey: "",
    useRemoteOnMobile: true,
    fallbackToRemoteOnPc: true,
    timeoutMs: 10000,
  },
  pdf: {
    format: "A4",
    orientation: "portrait",
    margin: {
      top: "15mm",
      right: "15mm",
      bottom: "15mm",
      left: "15mm",
    },
    printBackground: true,
    displayHeaderFooter: false,
    headerTemplate: "",
    footerTemplate: "",
  },
  style: {
    theme: "github-light",
    highlightTheme: "github",
    customCss: "",
    breaks: false,
  },
  integrations: {
    plantuml: {
      serverUrl: "https://www.plantuml.com/plantuml",
    },
    gdrive: {
      clientId: "",
      clientSecret: "",
      refreshToken: "",
    },
  },
});
