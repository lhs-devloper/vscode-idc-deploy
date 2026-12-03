import * as vscode from "vscode";

export type Protocol = "sftp" | "ftp";

/**
 * 저장 시 업로드 방식:
 * - "auto":    저장하면 바로 업로드
 * - "confirm": 저장 시 확인창 후 업로드
 * - "manual":  저장해도 자동 업로드 안 함 (수동 업로드 명령만)
 */
export type UploadMode = "auto" | "confirm" | "manual";

/** 하나의 IDC 서버 정의 */
export interface ServerConfig {
  /** 사람이 읽는 이름 (서버 선택 목록에 표시) */
  name: string;
  protocol: Protocol;
  host: string;
  port?: number;
  username: string;
  /**
   * 원격 루트 경로. 로컬 workspace 루트가 이 경로에 매핑된다.
   * 예: 로컬 index.php -> {remotePath}/index.php
   */
  remotePath: string;
  /** SFTP 전용: 개인키 파일 경로. 지정 시 비밀번호 대신 키 인증 */
  privateKeyPath?: string;
  /**
   * SFTP 전용: SSH 에이전트로 인증. 비밀번호·개인키 없이 실행 중인 에이전트에 맡긴다.
   * - true: 플랫폼 기본값 (환경변수 SSH_AUTH_SOCK, 없으면 Windows는 Pageant)
   * - 문자열: 에이전트 소켓/파이프 경로 또는 "pageant"
   *   (예: Windows OpenSSH `\\\\.\\pipe\\openssh-ssh-agent`, PuTTY `pageant`)
   */
  agent?: string | boolean;
  /** FTP 전용: 명시적 TLS 사용 여부 */
  secure?: boolean;
  /** 저장 시 업로드 방식 (auto/confirm/manual). 미지정 시 파일 기본값을 따름 */
  uploadMode?: UploadMode;
  /** (레거시) 저장 시 자동 업로드 끄기. uploadMode가 우선. */
  uploadOnSave?: boolean;
  /** 이 서버에서 추가로 제외할 glob 패턴 (예: ["tmp", "*.bak"]) */
  ignore?: string[];
  /** 이 서버만 업로드 충돌 확인 켜기/끄기 (미지정 시 워크스페이스 설정) */
  conflictCheck?: boolean;
  /** 이 서버만 파일 열 때 원격 최신 확인 켜기/끄기 (미지정 시 워크스페이스 설정) */
  checkRemoteOnOpen?: boolean;
  /** 이 서버만 자동 재다운로드 켜기/끄기 (미지정 시 워크스페이스 설정) */
  autoPull?: boolean;
}

export interface DeployConfig {
  /** IDC 서버 목록. 모든 설정은 각 서버 객체 안에 둔다. */
  servers: ServerConfig[];
}

const CONFIG_RELATIVE_PATH = ".vscode/idc-deploy.json";

/** workspace 루트 폴더 URI (없으면 undefined) */
export function workspaceRoot(): vscode.Uri | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri;
}

export function configUri(): vscode.Uri | undefined {
  const root = workspaceRoot();
  return root ? vscode.Uri.joinPath(root, CONFIG_RELATIVE_PATH) : undefined;
}

/**
 * 프로젝트 설정 파일(.vscode/idc-deploy.json)을 읽어 서버 목록을 만든다.
 * 없거나 비어 있으면 에러를 던진다.
 */
export async function loadConfig(): Promise<DeployConfig> {
  const uri = configUri();
  if (!uri) {
    throw new Error("워크스페이스 폴더가 열려있지 않습니다.");
  }
  let raw: Uint8Array;
  try {
    raw = await vscode.workspace.fs.readFile(uri);
  } catch {
    throw new Error(
      '등록된 IDC 서버가 없습니다.\n"IDC: 설정 파일 생성"으로 서버를 추가하세요.'
    );
  }
  let parsed: DeployConfig;
  try {
    parsed = JSON.parse(Buffer.from(raw).toString("utf8"));
  } catch (e) {
    throw new Error(`설정 JSON 파싱 실패: ${(e as Error).message}`);
  }
  if (!parsed.servers || !Array.isArray(parsed.servers) || parsed.servers.length === 0) {
    throw new Error("설정 파일에 servers 배열이 비어있습니다.");
  }
  for (const s of parsed.servers) {
    if (!s.name || !s.host || !s.username || !s.remotePath || !s.protocol) {
      throw new Error(
        `서버 설정 누락 (name/host/username/remotePath/protocol 필수): ${JSON.stringify(s)}`
      );
    }
  }
  // 모든 설정은 서버 객체 안에만 둔다 (top-level 공통값 없음 → 혼동 방지)
  return { servers: parsed.servers };
}

/**
 * 서버의 최종 업로드 방식을 결정한다.
 * 우선순위: 서버(uploadMode) → 서버(레거시 uploadOnSave:false→manual)
 *          → 워크스페이스 설정(uploadOnSave/confirmUpload) → 기본 "auto"
 */
export function resolveUploadMode(server: ServerConfig): UploadMode {
  if (server.uploadMode) {
    return server.uploadMode;
  }
  if (server.uploadOnSave === false) {
    return "manual";
  }
  const cfg = vscode.workspace.getConfiguration("idcDeploy");
  if (cfg.get<boolean>("uploadOnSave", true) === false) {
    return "manual";
  }
  if (cfg.get<boolean>("confirmUpload", false)) {
    return "confirm";
  }
  return "auto";
}

// 주석 없는 순수 JSON (그대로 수정해서 바로 사용 가능). 설명은 HELP.md 참고.
function boolSetting(key: string, def: boolean): boolean {
  return vscode.workspace.getConfiguration("idcDeploy").get<boolean>(key, def);
}

/** 업로드 충돌 확인 여부 (서버 설정 우선, 없으면 워크스페이스 설정) */
export function resolveConflictCheck(server: ServerConfig): boolean {
  return server.conflictCheck ?? boolSetting("conflictCheck", true);
}

/** 파일 열 때 원격 최신 확인 여부 (서버 설정 우선) */
export function resolveCheckRemoteOnOpen(server: ServerConfig): boolean {
  return server.checkRemoteOnOpen ?? boolSetting("checkRemoteOnOpen", true);
}

/** 자동 재다운로드 여부 (서버 설정 우선) */
export function resolveAutoPull(server: ServerConfig): boolean {
  return server.autoPull ?? boolSetting("autoPull", false);
}

const PROJECT_SAMPLE = JSON.stringify(
  {
    servers: [
      {
        name: "IDC-A (운영)",
        protocol: "sftp",
        host: "10.0.1.10",
        port: 22,
        username: "company",
        remotePath: "/var/www/html",
        uploadMode: "confirm",
        ignore: [".vscode", "*.map", "tmp", "*.bak", "logs/**"],
      },
      {
        name: "IDC-B (개발)",
        protocol: "ftp",
        host: "10.0.2.20",
        port: 21,
        username: "company",
        remotePath: "/home/www",
        uploadMode: "auto",
        ignore: [".vscode", "*.map"],
      },
    ],
  },
  null,
  2
);

/** 파일을 생성(없을 때만)하고 연다. 새로 만들었으면 true 반환. */
async function ensureAndOpen(uri: vscode.Uri, sample: string): Promise<boolean> {
  let created = false;
  try {
    await vscode.workspace.fs.stat(uri);
    // 이미 있으면 그냥 연다
  } catch {
    await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(uri, ".."));
    await vscode.workspace.fs.writeFile(uri, Buffer.from(sample + "\n", "utf8"));
    created = true;
  }
  const doc = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(doc);
  return created;
}

/** 프로젝트 설정 파일(.vscode/idc-deploy.json)을 생성/열기. 새로 만들었으면 true. */
export async function initConfig(): Promise<boolean> {
  const uri = configUri();
  if (!uri) {
    throw new Error("워크스페이스 폴더가 열려있지 않습니다.");
  }
  return ensureAndOpen(uri, PROJECT_SAMPLE);
}
