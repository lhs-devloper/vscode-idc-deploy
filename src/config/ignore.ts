import { minimatch } from "minimatch";
import * as vscode from "vscode";
import { ServerConfig } from "./config";

/** 별도 설정이 없어도 기본으로 제외하는 항목 */
export const DEFAULT_IGNORE = [
  "node_modules",
  ".git",
  ".svn",
  ".hg",
  ".DS_Store",
  "Thumbs.db",
  ".vscode",
  "*.log",
];

const OPTS = { dot: true, matchBase: true } as const;

/**
 * 활성 서버에 적용할 최종 ignore 패턴 목록.
 * 기본값 + 워크스페이스 설정(idcDeploy.ignore) + 서버별 ignore 를 합친다.
 */
export function resolveIgnore(server: ServerConfig): string[] {
  const global = vscode.workspace.getConfiguration("idcDeploy").get<string[]>("ignore", []);
  const merged = [...DEFAULT_IGNORE, ...(global ?? []), ...(server.ignore ?? [])];
  return [...new Set(merged)];
}

/**
 * 상대 경로가 ignore 대상인지 판정한다.
 * 경로 자신뿐 아니라 모든 상위 폴더도 검사하므로,
 * 제외된 폴더(node_modules 등) 안의 파일도 함께 걸러진다.
 */
export function isIgnored(relPath: string, patterns: string[]): boolean {
  const clean = relPath.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
  if (!clean) {
    return false;
  }
  const segs = clean.split("/");
  for (let i = 1; i <= segs.length; i++) {
    const prefix = segs.slice(0, i).join("/");
    for (const pat of patterns) {
      if (minimatch(prefix, pat, OPTS)) {
        return true;
      }
    }
  }
  return false;
}
