import * as vscode from "vscode";
import { configUri, ServerConfig } from "../config/config";

/** 자주 쓰는 제외 패턴 프리셋 */
export const PRESETS = [
  "node_modules",
  "*.log",
  "*.map",
  ".env",
  "vendor/**",
  "dist/**",
  "build/**",
  "*.bak",
  ".DS_Store",
  "tmp/**",
  "cache/**",
];

export function uniq(arr: string[]): string[] {
  return [...new Set(arr.map((s) => s.trim()).filter(Boolean))];
}

interface RawConfig {
  uri: vscode.Uri;
  obj: { servers?: Array<{ name?: string; ignore?: string[] }> };
}

async function readRawConfig(): Promise<RawConfig | undefined> {
  const uri = configUri();
  if (!uri) {
    vscode.window.showErrorMessage("워크스페이스 폴더가 열려있지 않습니다.");
    return undefined;
  }
  try {
    const raw = await vscode.workspace.fs.readFile(uri);
    const obj = JSON.parse(Buffer.from(raw).toString("utf8"));
    return { uri, obj };
  } catch (e) {
    vscode.window.showErrorMessage(
      `설정 파일을 읽을 수 없습니다(순수 JSON이어야 함): ${(e as Error).message}`
    );
    return undefined;
  }
}

/** 지정 서버의 ignore 배열을 파일에 다시 쓴다. */
export async function saveServerIgnore(server: ServerConfig, patterns: string[]): Promise<boolean> {
  const rc = await readRawConfig();
  if (!rc) {
    return false;
  }
  const s = rc.obj.servers?.find((x) => x.name === server.name);
  if (!s) {
    vscode.window.showErrorMessage(`설정 파일에서 서버 "${server.name}"를 찾지 못했습니다.`);
    return false;
  }
  s.ignore = uniq(patterns);
  await vscode.workspace.fs.writeFile(
    rc.uri,
    Buffer.from(JSON.stringify(rc.obj, null, 2) + "\n", "utf8")
  );
  return true;
}

