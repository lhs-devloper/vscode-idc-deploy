import * as vscode from "vscode";
import { resolveConflictCheck, resolveUploadMode, ServerConfig } from "../config/config";
import { ConnectionManager } from "../connection/manager";
import { isIgnored, resolveIgnore } from "../config/ignore";
import { RemoteConnection, RemoteStat } from "../connection/types";
import { RemoteStateStore, statsDiffer } from "./state";
import { buildDiffUri } from "./content";
import { Session, remoteToRel, toRemotePath } from "./session";

/** 업로드 직전 원격이 그 사이 바뀐 경우 던지는 충돌 에러 */
export class UploadConflictError extends Error {
  constructor(
    readonly remotePath: string,
    readonly remoteStat: RemoteStat,
    readonly baseline: RemoteStat | undefined
  ) {
    super("원격 파일이 그 사이 변경되었습니다.");
    this.name = "UploadConflictError";
  }
}

/**
 * 파일 하나를 활성 서버에 업로드한다.
 * force가 아니고 충돌 검사가 켜져 있으면, 다운로드 기준선과 현재 원격 상태를
 * 비교해 남이 수정했을 경우 UploadConflictError를 던진다.
 * 성공하면 기준선을 새 원격 상태로 갱신한다.
 */
export async function uploadFile(
  connections: ConnectionManager,
  server: ServerConfig,
  local: vscode.Uri,
  state: RemoteStateStore,
  opts: { force?: boolean } = {}
): Promise<void> {
  const remotePath = toRemotePath(local, server);
  if (!remotePath) {
    throw new Error("워크스페이스 루트 밖의 파일은 업로드할 수 없습니다.");
  }
  const data = Buffer.from(await vscode.workspace.fs.readFile(local));

  if (!opts.force && resolveConflictCheck(server)) {
    const remoteStat = await connections.run(server, (c) => c.stat(remotePath));
    if (remoteStat) {
      const baseline = state.get(server, remotePath);
      // 기준선이 없거나(받은 기록 없음) 기준선과 다르면 충돌로 간주
      if (!baseline || statsDiffer(remoteStat, baseline)) {
        throw new UploadConflictError(remotePath, remoteStat, baseline);
      }
    }
  }

  await connections.run(server, (conn) => conn.upload(remotePath, data), { timeoutMs: 0 });

  // 업로드 후 원격 상태를 기준선으로 갱신 (다음 저장은 깨끗하게)
  const after = await connections.run(server, (c) => c.stat(remotePath));
  if (after) {
    await state.set(server, remotePath, after);
  }
}

/** 충돌 시 사용자에게 물어보고 처리한다. */
async function handleConflict(
  connections: ConnectionManager,
  server: ServerConfig,
  local: vscode.Uri,
  state: RemoteStateStore,
  err: UploadConflictError
): Promise<"uploaded" | "cancelled"> {
  const reason = err.baseline
    ? "다른 사람이 원격 파일을 수정했습니다."
    : "원격에 파일이 있지만 이 파일을 받은 기록이 없습니다.";
  const choice = await vscode.window.showWarningMessage(
    `⚠ 업로드 충돌\n${reason}\n${err.remotePath}\n\n그대로 올리면 원격의 변경이 사라질 수 있습니다.`,
    { modal: true },
    "원격과 비교",
    "덮어쓰기"
  );
  if (choice === "덮어쓰기") {
    await uploadFile(connections, server, local, state, { force: true });
    return "uploaded";
  }
  if (choice === "원격과 비교") {
    const name = err.remotePath.split("/").pop();
    // 왼쪽 = 로컬, 오른쪽 = 현재 원격(읽기전용, 캐시 우회)
    const remoteUri = buildDiffUri(err.remotePath, server);
    await vscode.commands.executeCommand(
      "vscode.diff",
      local,
      remoteUri,
      `${name} — 로컬 ↔ 원격(${server.name})`,
      { preview: true }
    );
  }
  return "cancelled";
}

/**
 * 로컬 파일/폴더를 명시적으로 원격에 업로드한다 (이미지·exe 등 바이너리 포함).
 * - 파일: 충돌 검사 후 업로드(충돌 시 사용자에게 확인)
 * - 폴더: 하위 전체를 재귀 업로드(ignore 제외, 진행률/취소). 대량이라 충돌 검사 없이 덮어씀.
 */
export async function uploadLocalPath(
  connections: ConnectionManager,
  session: Session,
  state: RemoteStateStore,
  uri: vscode.Uri,
  output: vscode.OutputChannel
): Promise<void> {
  const server = await session.getActiveServer();
  if (!server) {
    vscode.window.showErrorMessage("활성 서버가 없습니다. 먼저 IDC 서버를 선택하세요.");
    return;
  }
  if (!toRemotePath(uri, server)) {
    vscode.window.showErrorMessage("워크스페이스 루트 밖의 항목은 업로드할 수 없습니다.");
    return;
  }

  let stat: vscode.FileStat;
  try {
    stat = await vscode.workspace.fs.stat(uri);
  } catch {
    vscode.window.showErrorMessage("파일을 찾을 수 없습니다.");
    return;
  }

  // 단일 파일
  if (!(stat.type & vscode.FileType.Directory)) {
    const remotePath = toRemotePath(uri, server)!;
    try {
      await uploadFile(connections, server, uri, state);
      output.appendLine(`[업로드 성공] ${server.name} <- ${remotePath}`);
      vscode.window.setStatusBarMessage(`$(cloud-upload) 업로드 완료: ${remotePath.split("/").pop()}`, 3000);
    } catch (e) {
      if (e instanceof UploadConflictError) {
        await handleConflict(connections, server, uri, state, e);
        return;
      }
      vscode.window.showErrorMessage(`업로드 실패: ${(e as Error).message}`);
    }
    return;
  }

  // 폴더: 재귀 수집 (ignore 제외)
  const patterns = resolveIgnore(server);
  const files: vscode.Uri[] = [];
  const walk = async (dir: vscode.Uri): Promise<void> => {
    for (const [name, type] of await vscode.workspace.fs.readDirectory(dir)) {
      const child = vscode.Uri.joinPath(dir, name);
      const rp = toRemotePath(child, server);
      if (!rp || isIgnored(remoteToRel(rp, server), patterns)) {
        continue;
      }
      if (type & vscode.FileType.Directory) {
        await walk(child);
      } else if (type & vscode.FileType.File) {
        files.push(child);
      }
    }
  };
  await walk(uri);

  if (files.length === 0) {
    vscode.window.showInformationMessage("업로드할 파일이 없습니다 (제외 규칙 포함).");
    return;
  }
  const label = vscode.workspace.asRelativePath(uri);
  const ok = await vscode.window.showWarningMessage(
    `"${label}" 아래 ${files.length}개 파일을 ${server.name}에 업로드합니다.\n같은 이름의 원격 파일은 덮어써집니다. 계속할까요?`,
    { modal: true },
    "업로드"
  );
  if (ok !== "업로드") {
    return;
  }

  // 전용 연결 여러 개로 병렬 업로드 (같은 이름은 덮어씀 · 대량이라 충돌 검사 없음)
  const desired = Math.max(
    1,
    Math.min(
      vscode.workspace.getConfiguration("idcDeploy").get<number>("uploadConcurrency", 4),
      files.length
    )
  );
  let done = 0;
  let failed = 0;
  output.appendLine(`\n=== 폴더 업로드: ${label} (${files.length}개, 동시 ${desired}) ===`);
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `IDC 업로드: ${label} (${files.length}개, 동시 ${desired})`,
      cancellable: true,
    },
    async (progress, token) => {
      const step = 100 / files.length;

      // 전용 연결 풀 (일부 실패해도 만들 수 있는 만큼만 병렬)
      const pool: RemoteConnection[] = [];
      for (let i = 0; i < desired; i++) {
        try {
          pool.push(await connections.createRaw(server));
        } catch {
          /* 서버 동시접속 제한 등 */
        }
      }

      let idx = 0;
      const nextIndex = () => (idx < files.length ? idx++ : -1);

      // 워커: 자기 전용 연결로 파일을 하나씩 올린다. 연결 끊기면 1회 재생성.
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
          const remotePath = toRemotePath(f, server);
          if (!remotePath) {
            continue;
          }
          try {
            const data = Buffer.from(await vscode.workspace.fs.readFile(f));
            if (conn) {
              try {
                await conn.upload(remotePath, data);
              } catch (err) {
                // 연결 문제로 보이면 재생성 후 1회 재시도
                await conn.dispose().catch(() => undefined);
                conn = await connections.createRaw(server);
                await conn.upload(remotePath, data);
              }
            } else {
              // 전용 연결을 못 만든 경우 공용(직렬) 연결로 폴백
              await connections.run(server, (c) => c.upload(remotePath, data), { timeoutMs: 0 });
            }
            // 업로드 후 원격 상태를 기준선으로 갱신
            const after = conn
              ? await conn.stat(remotePath)
              : await connections.run(server, (c) => c.stat(remotePath));
            if (after) {
              await state.set(server, remotePath, after);
            }
            done++;
            output.appendLine(`  ✓ ${remotePath}`);
          } catch (e) {
            failed++;
            output.appendLine(`  ✗ ${f.fsPath} — ${(e as Error).message}`);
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
    vscode.window.showInformationMessage(`${label}: ${done}개 업로드 완료.`);
  } else {
    vscode.window.showWarningMessage(`${label}: ${done}개 완료, ${failed}개 실패.`);
  }
}

/** 저장 시 업로드 훅 등록. 업로드 방식(auto/confirm/manual)은 서버 설정을 따른다. */
export function registerUploadOnSave(
  ctx: vscode.ExtensionContext,
  session: Session,
  connections: ConnectionManager,
  state: RemoteStateStore,
  output: vscode.OutputChannel
): void {
  const sub = vscode.workspace.onDidSaveTextDocument(async (doc) => {
    // 설정 파일 자체는 업로드 대상에서 제외
    if (doc.uri.fsPath.endsWith("idc-deploy.json")) {
      return;
    }
    const server = await session.getActiveServer();
    if (!server) {
      return;
    }

    const mode = resolveUploadMode(server);
    if (mode === "manual") {
      return; // 저장해도 안 올림
    }

    const remotePath = toRemotePath(doc.uri, server);
    if (!remotePath) {
      return; // 워크스페이스 밖 파일
    }

    // ignore 대상이면 업로드하지 않음
    if (isIgnored(remoteToRel(remotePath, server), resolveIgnore(server))) {
      output.appendLine(`[제외됨] ${vscode.workspace.asRelativePath(doc.uri)} (ignore 규칙)`);
      return;
    }

    // confirm 모드: 업로드 전 확인
    if (mode === "confirm") {
      const ok = await vscode.window.showWarningMessage(
        `${server.name} 에 업로드할까요?\n${remotePath}`,
        { modal: true },
        "업로드"
      );
      if (ok !== "업로드") {
        return;
      }
    }

    const rel = vscode.workspace.asRelativePath(doc.uri);
    try {
      await uploadFile(connections, server, doc.uri, state);
      output.appendLine(`[업로드 성공] ${server.name} <- ${remotePath}`);
      vscode.window.setStatusBarMessage(`$(cloud-upload) ${server.name} 업로드 완료: ${rel}`, 3000);
    } catch (e) {
      if (e instanceof UploadConflictError) {
        const result = await handleConflict(connections, server, doc.uri, state, e);
        if (result === "uploaded") {
          output.appendLine(`[업로드 성공(덮어씀)] ${server.name} <- ${remotePath}`);
          vscode.window.setStatusBarMessage(`$(cloud-upload) ${server.name} 업로드 완료: ${rel}`, 3000);
        } else {
          output.appendLine(`[업로드 취소(충돌)] ${server.name} ${remotePath}`);
        }
        return;
      }
      const msg = (e as Error).message;
      output.appendLine(`[업로드 실패] ${server.name} ${remotePath}: ${msg}`);
      vscode.window.showErrorMessage(`IDC 업로드 실패 (${server.name}): ${msg}`);
    }
  });
  ctx.subscriptions.push(sub);
}
