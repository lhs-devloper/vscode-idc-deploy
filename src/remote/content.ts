import * as vscode from "vscode";
import { ConnectionManager } from "../connection/manager";
import { loadConfig, ServerConfig } from "../config/config";
import { Session } from "./session";

/** 미리보기 전용 가상 스킴 (로컬 디스크에 쓰지 않음, 읽기전용) */
export const PREVIEW_SCHEME = "idcview";

/** 텍스트로 미리보기 가능한 확장자 (그 외 이미지/바이너리는 다운로드 유도) */
const TEXT_EXT = new Set([
  "html", "htm", "css", "scss", "less", "js", "mjs", "cjs", "jsx", "ts", "tsx",
  "php", "phtml", "json", "xml", "svg", "txt", "md", "sql", "sh", "bash", "conf",
  "ini", "env", "log", "yml", "yaml", "vue", "py", "rb", "pl", "java", "c", "h",
  "cpp", "cs", "go", "rs", "tpl", "inc", "htaccess",
]);

export function isTextFile(name: string): boolean {
  const dot = name.lastIndexOf(".");
  if (dot < 0) {
    return true; // 확장자 없으면 텍스트로 시도
  }
  return TEXT_EXT.has(name.slice(dot + 1).toLowerCase());
}

/** 원격 파일에 대한 미리보기 URI 생성 (server 이름을 query에 담아 다운로드 소스 식별) */
export function buildPreviewUri(remotePath: string, server: ServerConfig): vscode.Uri {
  return vscode.Uri.from({ scheme: PREVIEW_SCHEME, path: remotePath, query: server.name });
}

/** 미리보기 URI → { remotePath, serverName } */
export function parsePreviewUri(uri: vscode.Uri): { remotePath: string; serverName: string } {
  return { remotePath: uri.path, serverName: uri.query };
}

let diffCounter = 0;

/**
 * diff 비교용 원격 URI. fragment를 매번 다르게 하여 VSCode 캐시를 우회하고
 * 항상 "현재" 원격 내용을 새로 가져오게 한다 (스테일 캐시로 로컬과 같아 보이는 문제 방지).
 * fragment는 프로바이더가 무시하므로 parsePreviewUri는 그대로 동작한다.
 */
export function buildDiffUri(remotePath: string, server: ServerConfig): vscode.Uri {
  diffCounter += 1;
  return vscode.Uri.from({
    scheme: PREVIEW_SCHEME,
    path: remotePath,
    query: server.name,
    fragment: "d" + diffCounter,
  });
}

/**
 * 원격 파일 내용을 읽기전용 가상 문서로 제공한다.
 * 클릭 시 이 프로바이더가 원격에서 내려받아 메모리로만 보여주므로
 * 로컬 디스크에는 아무것도 생성되지 않는다.
 */
export class RemoteContentProvider implements vscode.TextDocumentContentProvider {
  private _onDidChange = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this._onDidChange.event;

  constructor(
    private readonly connections: ConnectionManager,
    private readonly session: Session
  ) {}

  /** 특정 미리보기를 강제로 다시 읽게 한다 */
  refresh(uri: vscode.Uri): void {
    this._onDidChange.fire(uri);
  }

  private async resolveServer(name: string): Promise<ServerConfig | undefined> {
    try {
      const cfg = await loadConfig();
      const byName = cfg.servers.find((s) => s.name === name);
      if (byName) {
        return byName;
      }
    } catch {
      /* fall through */
    }
    return this.session.getActiveServer();
  }

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const { remotePath, serverName } = parsePreviewUri(uri);
    const server = await this.resolveServer(serverName);
    if (!server) {
      return "// IDC: 활성 서버가 없습니다.";
    }
    const data = await this.connections.run(server, (conn) => conn.download(remotePath), {
      timeoutMs: 0,
    });
    return data.toString("utf8");
  }
}
