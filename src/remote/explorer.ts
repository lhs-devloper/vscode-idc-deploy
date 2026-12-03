import * as vscode from "vscode";
import { RemoteConnection, RemoteEntry, RemoteStat } from "../connection/index";
import { ConnectionManager } from "../connection/manager";
import { isIgnored, resolveIgnore } from "../config/ignore";
import { buildPreviewUri, isTextFile } from "./content";
import { RemoteStateStore } from "./state";
import { Session, joinRemote, normalizeRemoteDir, remoteToRel, toLocalUri } from "./session";

export class RemoteNode extends vscode.TreeItem {
  constructor(
    public readonly entry: RemoteEntry,
    public readonly remotePath: string
  ) {
    super(
      entry.name,
      entry.isDirectory
        ? vscode.TreeItemCollapsibleState.Collapsed
        : vscode.TreeItemCollapsibleState.None
    );
    this.contextValue = entry.isDirectory ? "remoteDir" : "remoteFile";
    this.resourceUri = vscode.Uri.parse(`idc:${remotePath}`); // 확장자 기반 파일 아이콘
    this.iconPath = entry.isDirectory ? new vscode.ThemeIcon("folder") : vscode.ThemeIcon.File;
    if (!entry.isDirectory) {
      this.command = {
        command: "idcDeploy.previewRemoteFile",
        title: "미리보기",
        arguments: [this],
      };
      this.description = `${entry.size.toLocaleString()} B`;
      this.tooltip = `${remotePath}\n(클릭: 미리보기 · 편집하려면 "로컬로 다운로드")`;
    } else {
      this.tooltip = remotePath;
    }
  }
}

/** IDC 원격 파일 트리. 활성 서버의 remotePath를 루트로 보여준다. */
export class RemoteExplorerProvider implements vscode.TreeDataProvider<RemoteNode> {
  private _onDidChangeTreeData = new vscode.EventEmitter<RemoteNode | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(
    private readonly connections: ConnectionManager,
    private readonly session: Session,
    private readonly output: vscode.OutputChannel
  ) {
    session.onDidChange(() => this.refresh());
  }

  refresh(): void {
    this._onDidChangeTreeData.fire(undefined);
  }

  getTreeItem(el: RemoteNode): vscode.TreeItem {
    return el;
  }

  async getChildren(el?: RemoteNode): Promise<RemoteNode[]> {
    const server = await this.session.getActiveServer();
    if (!server) {
      return [];
    }
    const dir = el ? el.remotePath : normalizeRemoteDir(server.remotePath);
    try {
      const entries = await this.connections.run(server, (conn) => conn.list(dir));
      const patterns = resolveIgnore(server);
      const shown = entries
        .filter((e) => e.name !== "." && e.name !== "..")
        .filter((e) => !isIgnored(remoteToRel(joinRemote(dir, e.name), server), patterns));
      // 탐색 로그: 어느 폴더를 열어 몇 개가 보였는지
      this.output.appendLine(`[탐색] ${dir}  →  ${shown.length}개 (폴더 ${shown.filter((e) => e.isDirectory).length})`);
      return shown
        .sort((a, b) => {
          if (a.isDirectory !== b.isDirectory) {
            return a.isDirectory ? -1 : 1;
          }
          return a.name.localeCompare(b.name);
        })
        .map((e) => new RemoteNode(e, joinRemote(dir, e.name)));
    } catch (e) {
      vscode.window.showErrorMessage(`IDC 목록 조회 실패 (${server.name}): ${(e as Error).message}`);
      return [];
    }
  }
}

/**
 * 파일을 클릭했을 때: 로컬에 쓰지 않고 읽기전용 미리보기로 연다.
 * 이미지 등 텍스트가 아닌 파일은 미리보기 대신 다운로드를 안내한다.
 */
export async function previewRemoteFile(
  connections: ConnectionManager,
  session: Session,
  node: RemoteNode,
  state: RemoteStateStore,
  output: vscode.OutputChannel
): Promise<void> {
  const server = await session.getActiveServer();
  if (!server) {
    return;
  }
  if (!isTextFile(node.entry.name)) {
    const pick = await vscode.window.showInformationMessage(
      `${node.entry.name} 은(는) 텍스트로 미리볼 수 없습니다. 로컬로 다운로드할까요?`,
      "로컬로 다운로드"
    );
    if (pick === "로컬로 다운로드") {
      await downloadRemoteFile(connections, session, node, state, output);
    }
    return;
  }
  const uri = buildPreviewUri(node.remotePath, server);
  const doc = await vscode.workspace.openTextDocument(uri); // 프로바이더가 원격에서 내려받음
  await vscode.window.showTextDocument(doc, { preview: true });
}

interface CollectedFile {
  path: string;
  stat: RemoteStat;
}

/** 바이트 크기를 사람이 읽기 쉬운 문자열로 */
function fmtSize(bytes: number): string {
  if (!bytes || bytes < 1024) {
    return `${bytes || 0} B`;
  }
  const units = ["KB", "MB", "GB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(1)} ${units[i]}`;
}

/**
 * 원격에 새 폴더를 만든다. parentDir 아래에 이름(또는 하위 경로)을 입력받아 생성한다.
 * 성공 시 생성한 경로를 반환(없으면 undefined).
 */
export async function createRemoteFolder(
  connections: ConnectionManager,
  session: Session,
  parentDir: string
): Promise<string | undefined> {
  const server = await session.getActiveServer();
  if (!server) {
    return undefined;
  }
  const name = await vscode.window.showInputBox({
    title: "새 원격 폴더",
    prompt: `${parentDir} 아래에 만들 폴더 이름 (하위 경로도 가능, 예: assets/img)`,
    ignoreFocusOut: true,
    validateInput: (v) => {
      const t = v.trim();
      if (!t) {
        return "폴더 이름을 입력하세요.";
      }
      if (t.startsWith("/")) {
        return "상대 경로로 입력하세요 (앞에 / 없이).";
      }
      if (/[\\:*?"<>|]/.test(t)) {
        return '다음 문자는 쓸 수 없습니다: \\ : * ? " < > |';
      }
      return undefined;
    },
  });
  if (!name) {
    return undefined;
  }
  const target = joinRemote(parentDir, name.trim().replace(/^\/+|\/+$/g, ""));
  try {
    await connections.run(server, (conn) => conn.mkdir(target));
    vscode.window.setStatusBarMessage(`$(new-folder) 폴더 생성됨: ${target}`, 3000);
    return target;
  } catch (e) {
    vscode.window.showErrorMessage(`폴더 생성 실패: ${(e as Error).message}`);
    return undefined;
  }
}

/**
 * 원격에 빈 파일을 만든다. parentDir 아래에 이름(또는 하위 경로)을 입력받아 생성.
 * 성공 시 생성한 경로 반환.
 */
export async function createRemoteFile(
  connections: ConnectionManager,
  session: Session,
  parentDir: string
): Promise<string | undefined> {
  const server = await session.getActiveServer();
  if (!server) {
    return undefined;
  }
  const name = await vscode.window.showInputBox({
    title: "새 원격 파일",
    prompt: `${parentDir} 아래에 만들 파일 이름 (하위 경로 가능, 예: inc/new.php)`,
    ignoreFocusOut: true,
    validateInput: (v) => {
      const t = v.trim();
      if (!t) {
        return "파일 이름을 입력하세요.";
      }
      if (t.startsWith("/") || t.endsWith("/")) {
        return "파일 이름은 / 로 시작/끝날 수 없습니다.";
      }
      if (/[\\:*?"<>|]/.test(t)) {
        return '다음 문자는 쓸 수 없습니다: \\ : * ? " < > |';
      }
      return undefined;
    },
  });
  if (!name) {
    return undefined;
  }
  const target = joinRemote(parentDir, name.trim().replace(/^\/+/, ""));
  try {
    const existing = await connections.run(server, (c) => c.stat(target));
    if (existing) {
      vscode.window.showErrorMessage(`이미 존재합니다: ${target}`);
      return undefined;
    }
    await connections.run(server, (conn) => conn.mkfile(target));
    vscode.window.setStatusBarMessage(`$(new-file) 파일 생성됨: ${target}`, 3000);
    return target;
  } catch (e) {
    vscode.window.showErrorMessage(`파일 생성 실패: ${(e as Error).message}`);
    return undefined;
  }
}

/**
 * 원격 파일/폴더를 삭제한다. 되돌릴 수 없으므로 항상 모달 확인을 받는다.
 * 폴더는 하위 전체가 삭제된다. 삭제 시 해당 파일의 기준선(state)도 정리.
 */
export async function deleteRemoteNode(
  connections: ConnectionManager,
  session: Session,
  state: RemoteStateStore,
  node: RemoteNode
): Promise<boolean> {
  const server = await session.getActiveServer();
  if (!server) {
    return false;
  }
  const isDir = node.entry.isDirectory;
  const message = isDir
    ? `이 폴더와 그 안의 모든 파일을 원격에서 삭제합니다:\n${node.remotePath}\n\n되돌릴 수 없습니다. 삭제할까요?`
    : `이 원격 파일을 삭제합니다:\n${node.remotePath}\n\n되돌릴 수 없습니다. 삭제할까요?`;
  const ok = await vscode.window.showWarningMessage(message, { modal: true }, "삭제");
  if (ok !== "삭제") {
    return false;
  }
  try {
    await connections.run(server, (conn) => conn.remove(node.remotePath, isDir), { timeoutMs: 0 });
    if (!isDir) {
      await state.clear(server, node.remotePath);
    }
    vscode.window.setStatusBarMessage(`$(trash) 삭제됨: ${node.remotePath}`, 3000);
    return true;
  } catch (e) {
    vscode.window.showErrorMessage(`삭제 실패: ${(e as Error).message}`);
    return false;
  }
}

/** 원격 디렉터리를 재귀 순회하며 (ignore 제외) 모든 파일과 상태를 모은다. */
async function collectFiles(
  conn: RemoteConnection,
  dir: string,
  server: import("../config/config").ServerConfig,
  patterns: string[],
  token: vscode.CancellationToken,
  onFound?: (path: string, kind: "dir" | "file") => void
): Promise<CollectedFile[]> {
  if (token.isCancellationRequested) {
    return [];
  }
  const out: CollectedFile[] = [];
  const entries = await conn.list(dir);
  for (const e of entries) {
    if (e.name === "." || e.name === "..") {
      continue;
    }
    const full = joinRemote(dir, e.name);
    if (isIgnored(remoteToRel(full, server), patterns)) {
      continue;
    }
    if (e.isDirectory) {
      onFound?.(full, "dir");
      out.push(...(await collectFiles(conn, full, server, patterns, token, onFound)));
    } else {
      onFound?.(full, "file");
      out.push({ path: full, stat: { mtime: e.mtime, size: e.size } });
    }
  }
  return out;
}

/**
 * 폴더 전체 다운로드: 지정한 원격 디렉터리 아래의 모든 하위 폴더·파일을
 * 로컬 워크스페이스에 미러링한다. ignore 규칙 적용, 진행률/취소 지원.
 */
export async function downloadFolder(
  connections: ConnectionManager,
  session: Session,
  dirRemotePath: string,
  dirLabel: string,
  state: RemoteStateStore,
  output: vscode.OutputChannel
): Promise<void> {
  const server = await session.getActiveServer();
  if (!server) {
    return;
  }
  if (!toLocalUri(dirRemotePath, server)) {
    vscode.window.showErrorMessage("워크스페이스 폴더가 열려있지 않습니다.");
    return;
  }

  const confirm = await vscode.window.showWarningMessage(
    `"${dirLabel}" 아래 모든 하위 폴더·파일을 로컬로 받습니다.\n같은 이름의 로컬 파일은 덮어써집니다. 계속할까요?`,
    { modal: true },
    "다운로드"
  );
  if (confirm !== "다운로드") {
    return;
  }

  const patterns = resolveIgnore(server);
  output.show(true); // 활동 로그를 보여준다 (포커스는 유지)
  output.appendLine(`\n=== 폴더 다운로드: ${dirLabel} (${dirRemotePath}) ===`);

  // 1단계: 파일 목록 수집 (발견 파일을 실시간 로그)
  let files: CollectedFile[] = [];
  let scanCount = 0;
  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `폴더 스캔 중: ${dirLabel}`, cancellable: true },
    async (progress, token) => {
      files = await connections.run(
        server,
        (conn) =>
          collectFiles(conn, dirRemotePath, server, patterns, token, (path, kind) => {
            if (kind === "file") {
              scanCount++;
              progress.report({ message: `${scanCount}개 발견 · ${path.split("/").pop()}` });
              output.appendLine(`  [발견] ${path}`);
            } else {
              output.appendLine(`  [폴더] ${path}/`);
            }
          }),
        { timeoutMs: 0 } // 큰 서버는 스캔이 오래 걸릴 수 있어 타임아웃 없음
      );
    }
  );

  if (files.length === 0) {
    output.appendLine("받을 파일이 없습니다 (제외 규칙 포함).");
    vscode.window.showInformationMessage(`${dirLabel}: 받을 파일이 없습니다 (제외 규칙 포함).`);
    return;
  }
  output.appendLine(`스캔 완료: ${files.length}개 파일. 다운로드 시작…`);

  // 2단계: 파일별 다운로드 (전용 연결 여러 개로 병렬)
  const desired = Math.max(
    1,
    Math.min(
      vscode.workspace.getConfiguration("idcDeploy").get<number>("downloadConcurrency", 4),
      files.length
    )
  );
  let done = 0;
  let failed = 0;
  const failures: string[] = [];
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `IDC 폴더 다운로드: ${dirLabel} (${files.length}개, 동시 ${desired})`,
      cancellable: true,
    },
    async (progress, token) => {
      const step = 100 / files.length;

      // 전용 연결 풀 생성 (일부 실패해도 성공한 수만큼 병렬)
      const pool: RemoteConnection[] = [];
      for (let i = 0; i < desired; i++) {
        try {
          pool.push(await connections.createRaw(server));
        } catch {
          /* 서버 동시접속 제한 등 — 만들 수 있는 만큼만 */
        }
      }

      let idx = 0;
      const nextIndex = () => (idx < files.length ? idx++ : -1);

      // 워커: 자기 전용 연결로 파일을 하나씩 받는다. 연결 끊기면 1회 재생성.
      const worker = async (initial: RemoteConnection | null): Promise<void> => {
        let conn = initial;
        for (;;) {
          if (token.isCancellationRequested) {
            return;
          }
          const i = nextIndex();
          if (i < 0) {
            return;
          }
          const f = files[i];
          const localUri = toLocalUri(f.path, server);
          if (!localUri) {
            continue;
          }
          try {
            let data: Buffer;
            if (conn) {
              try {
                data = await conn.download(f.path);
              } catch (err) {
                // 연결 문제로 보이면 재생성 후 1회 재시도
                await conn.dispose().catch(() => undefined);
                conn = await connections.createRaw(server);
                data = await conn.download(f.path);
              }
            } else {
              // 전용 연결을 못 만든 경우 공용(직렬) 연결로 폴백
              data = await connections.run(server, (c) => c.download(f.path), { timeoutMs: 0 });
            }
            await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(localUri, ".."));
            await vscode.workspace.fs.writeFile(localUri, data);
            await state.set(server, f.path, f.stat);
            done++;
            output.appendLine(`  ✓ ${f.path}  (${fmtSize(f.stat.size)})`);
          } catch (e) {
            failed++;
            failures.push(`${f.path}: ${(e as Error).message}`);
            output.appendLine(`  ✗ ${f.path}  — ${(e as Error).message}`);
          }
          progress.report({
            increment: step,
            message: `${done + failed}/${files.length}  ${f.path.split("/").pop()}`,
          });
        }
      };

      const workers = pool.length > 0 ? pool.map((c) => worker(c)) : [worker(null)];
      await Promise.all(workers);
      await Promise.all(pool.map((c) => c.dispose().catch(() => undefined)));
    }
  );

  output.appendLine(`=== 완료: ${done}개 성공${failed ? `, ${failed}개 실패` : ""} ===`);
  if (failed === 0) {
    vscode.window.showInformationMessage(`${dirLabel}: ${done}개 파일 다운로드 완료.`);
  } else {
    vscode.window.showWarningMessage(`${dirLabel}: ${done}개 완료, ${failed}개 실패. (예: ${failures[0]})`);
  }
}

/**
 * "로컬로 다운로드": 원격 파일을 실제 로컬 워크스페이스에 저장하고 편집용으로 연다.
 * 이 파일은 저장 시 자동 업로드 대상이 된다.
 */
export async function downloadRemoteFile(
  connections: ConnectionManager,
  session: Session,
  node: RemoteNode,
  state: RemoteStateStore,
  output: vscode.OutputChannel
): Promise<void> {
  const server = await session.getActiveServer();
  if (!server) {
    return;
  }
  const localUri = toLocalUri(node.remotePath, server);
  if (!localUri) {
    vscode.window.showErrorMessage("워크스페이스 폴더가 열려있지 않습니다.");
    return;
  }
  // 이미 로컬에 있으면 덮어쓸지 확인
  try {
    await vscode.workspace.fs.stat(localUri);
    const ans = await vscode.window.showWarningMessage(
      `이미 로컬에 있습니다: ${vscode.workspace.asRelativePath(localUri)}\n원격 내용으로 덮어쓸까요?`,
      { modal: true },
      "덮어쓰기",
      "기존 파일 열기"
    );
    if (ans === "기존 파일 열기") {
      const doc = await vscode.workspace.openTextDocument(localUri);
      await vscode.window.showTextDocument(doc);
      return;
    }
    if (ans !== "덮어쓰기") {
      return;
    }
  } catch {
    /* 로컬에 없음 → 그대로 진행 */
  }
  output.appendLine(`↓ 다운로드: ${node.remotePath}`);
  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `IDC 다운로드: ${node.entry.name}` },
    async () => {
      const data = await connections.run(server, (conn) => conn.download(node.remotePath), {
        timeoutMs: 0,
      });
      const dir = vscode.Uri.joinPath(localUri, "..");
      await vscode.workspace.fs.createDirectory(dir);
      await vscode.workspace.fs.writeFile(localUri, data);
      // 다운로드 기준선 기록
      const stat: RemoteStat = await connections
        .run(server, (c) => c.stat(node.remotePath))
        .then((s) => s ?? { mtime: node.entry.mtime, size: node.entry.size });
      await state.set(server, node.remotePath, stat);
      output.appendLine(`  ✓ ${node.remotePath}  (${fmtSize(stat.size)}) → ${vscode.workspace.asRelativePath(localUri)}`);
    }
  );
  const doc = await vscode.workspace.openTextDocument(localUri);
  await vscode.window.showTextDocument(doc);
}
