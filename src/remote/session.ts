import * as vscode from "vscode";
import { loadConfig, ServerConfig, workspaceRoot } from "../config/config";

const ACTIVE_SERVER_KEY = "idcDeploy.activeServerName";

/** 현재 선택된 활성 서버를 관리한다. workspaceState에 이름으로 저장. */
export class Session {
  constructor(private readonly ctx: vscode.ExtensionContext) {}

  private _onDidChange = new vscode.EventEmitter<ServerConfig | undefined>();
  readonly onDidChange = this._onDidChange.event;

  /** 저장된 활성 서버. 없으면 첫 번째 서버. 설정 오류면 undefined. */
  async getActiveServer(): Promise<ServerConfig | undefined> {
    let config;
    try {
      config = await loadConfig();
    } catch {
      return undefined;
    }
    const savedName = this.ctx.workspaceState.get<string>(ACTIVE_SERVER_KEY);
    return config.servers.find((s) => s.name === savedName) ?? config.servers[0];
  }

  async setActiveServer(server: ServerConfig): Promise<void> {
    await this.ctx.workspaceState.update(ACTIVE_SERVER_KEY, server.name);
    this._onDidChange.fire(server);
  }

  /** 서버 선택 QuickPick을 띄우고 선택 결과를 저장한다. */
  async pickServer(): Promise<ServerConfig | undefined> {
    const config = await loadConfig();
    const active = await this.getActiveServer();
    const items = config.servers.map((s) => ({
      label: (s.name === active?.name ? "$(check) " : "") + s.name,
      description: `${s.protocol}://${s.username}@${s.host}${s.remotePath}`,
      server: s,
    }));
    const picked = await vscode.window.showQuickPick(items, {
      title: "IDC 서버 선택",
      placeHolder: "저장/업로드 대상 서버",
    });
    if (picked) {
      await this.setActiveServer(picked.server);
      return picked.server;
    }
    return undefined;
  }
}

/**
 * 로컬 파일 URI -> 원격 절대 경로로 변환.
 * workspace 루트 밖의 파일이면 undefined.
 */
export function toRemotePath(local: vscode.Uri, server: ServerConfig): string | undefined {
  const root = workspaceRoot();
  if (!root) {
    return undefined;
  }
  const rootPath = root.fsPath.replace(/[\\/]+$/, "");
  const localPath = local.fsPath;
  if (!localPath.startsWith(rootPath)) {
    return undefined;
  }
  const rel = localPath.slice(rootPath.length).replace(/\\/g, "/").replace(/^\//, "");
  if (!rel) {
    return undefined;
  }
  const base = server.remotePath.replace(/\/+$/, "");
  return `${base}/${rel}`;
}

/** remotePath를 정규화한 디렉터리 경로. "/" 는 "/" 로 유지하고 끝 슬래시는 제거. */
export function normalizeRemoteDir(remotePath: string): string {
  const trimmed = remotePath.replace(/\/+$/, "");
  return trimmed === "" ? "/" : trimmed;
}

/** 원격 경로 결합. 중복 슬래시 없이 dir + name 을 잇는다. */
export function joinRemote(dir: string, name: string): string {
  return (dir.endsWith("/") ? dir : dir + "/") + name;
}

/** 원격 절대 경로 -> remotePath 기준 상대 경로 (ignore 판정용) */
export function remoteToRel(remotePath: string, server: ServerConfig): string {
  const base = server.remotePath.replace(/\/+$/, "");
  let rel = remotePath;
  if (remotePath.startsWith(base)) {
    rel = remotePath.slice(base.length);
  }
  return rel.replace(/^\/+/, "");
}

/** 원격 경로 -> 로컬 URI (원격 열기 시 캐시 저장 위치) */
export function toLocalUri(remotePath: string, server: ServerConfig): vscode.Uri | undefined {
  const root = workspaceRoot();
  if (!root) {
    return undefined;
  }
  const base = server.remotePath.replace(/\/+$/, "");
  let rel = remotePath;
  if (remotePath.startsWith(base)) {
    rel = remotePath.slice(base.length);
  }
  rel = rel.replace(/^\/+/, "");
  return vscode.Uri.joinPath(root, ...rel.split("/"));
}
