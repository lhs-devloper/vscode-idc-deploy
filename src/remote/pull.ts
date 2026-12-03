import * as vscode from "vscode";
import { isIgnored, resolveIgnore } from "../config/ignore";
import { ConnectionManager } from "../connection/manager";
import { RemoteStat } from "../connection/types";
import { buildDiffUri } from "./content";
import { Session, remoteToRel, toRemotePath } from "./session";
import { RemoteStateStore, statsDiffer } from "./state";

/**
 * 활성 로컬 파일을 현재 원격과 나란히 비교(diff)한다.
 * 왼쪽=현재 원격(캐시 우회로 항상 최신), 오른쪽=로컬.
 */
export async function diffWithRemote(
  connections: ConnectionManager,
  session: Session,
  doc: vscode.TextDocument
): Promise<void> {
  if (doc.uri.scheme !== "file") {
    vscode.window.showInformationMessage("로컬 파일에서 실행하세요.");
    return;
  }
  const server = await session.getActiveServer();
  if (!server) {
    vscode.window.showErrorMessage("활성 서버가 없습니다.");
    return;
  }
  const remotePath = toRemotePath(doc.uri, server);
  if (!remotePath) {
    vscode.window.showInformationMessage("이 파일은 활성 IDC 서버 경로에 속하지 않습니다.");
    return;
  }
  const name = remotePath.split("/").pop();
  try {
    const exists = (await connections.run(server, (c) => c.stat(remotePath))) != null;
    if (!exists) {
      vscode.window.showInformationMessage(`원격에 파일이 없습니다: ${remotePath}`);
      return;
    }
  } catch {
    /* stat 실패해도 diff는 시도 */
  }
  const remoteUri = buildDiffUri(remotePath, server);
  await vscode.commands.executeCommand(
    "vscode.diff",
    doc.uri,
    remoteUri,
    `${name} — 로컬 ↔ 원격(${server.name})`,
    { preview: true }
  );
}

/** 원격 내용을 로컬에 내려받고 기준선을 갱신한다. */
async function pull(
  connections: ConnectionManager,
  state: RemoteStateStore,
  server: import("../config/config").ServerConfig,
  remotePath: string,
  localUri: vscode.Uri
): Promise<void> {
  const data = await connections.run(server, (c) => c.download(remotePath), { timeoutMs: 0 });
  await vscode.workspace.fs.writeFile(localUri, data);
  const after = await connections.run(server, (c) => c.stat(remotePath));
  if (after) {
    await state.set(server, remotePath, after);
  }
}

/**
 * 활성/열린 로컬 파일이 원격보다 오래됐는지 확인한다.
 * - auto=true 이고 로컬에 변경이 없으면 조용히 다시 받는다.
 * - 그 외에는 안내 후 사용자가 [다시 받기]/[비교] 선택.
 */
export async function checkStale(
  connections: ConnectionManager,
  session: Session,
  state: RemoteStateStore,
  doc: vscode.TextDocument,
  opts: { auto: boolean; notifyIfCurrent?: boolean }
): Promise<void> {
  const notifyCurrent = (m: string) => {
    if (opts.notifyIfCurrent) {
      vscode.window.showInformationMessage(m);
    }
  };
  if (doc.uri.scheme !== "file") {
    return;
  }
  const server = await session.getActiveServer();
  if (!server) {
    return;
  }
  const remotePath = toRemotePath(doc.uri, server);
  if (!remotePath) {
    notifyCurrent("이 파일은 활성 IDC 서버 경로에 속하지 않습니다.");
    return;
  }
  if (isIgnored(remoteToRel(remotePath, server), resolveIgnore(server))) {
    return;
  }
  const baseline = state.get(server, remotePath);
  if (!baseline) {
    notifyCurrent("이 파일은 IDC에서 받은 기록이 없어 최신 여부를 확인할 수 없습니다.");
    return; // 받은 기록이 없으면 최신 여부 판정 불가
  }

  let remoteStat: RemoteStat | null;
  try {
    remoteStat = await connections.run(server, (c) => c.stat(remotePath));
  } catch {
    return; // 조회 실패 시 조용히 무시
  }
  if (!remoteStat || !statsDiffer(remoteStat, baseline)) {
    notifyCurrent(`이미 최신입니다: ${remotePath.split("/").pop()}`);
    return; // 원격이 그대로 → 최신
  }
  // 원격이 더 최신인지 (시각 불명이면 최신으로 간주)
  const remoteNewer =
    remoteStat.mtime === 0 || baseline.mtime === 0 ? true : remoteStat.mtime > baseline.mtime;
  if (!remoteNewer) {
    notifyCurrent(`로컬이 더 최신입니다: ${remotePath.split("/").pop()}`);
    return; // 로컬이 더 최신(방금 올린 것 등)
  }

  const localStat = await vscode.workspace.fs.stat(doc.uri);
  const localModified = doc.isDirty || localStat.size !== baseline.size;
  const name = remotePath.split("/").pop();

  if (opts.auto && !localModified) {
    await pull(connections, state, server, remotePath, doc.uri);
    vscode.window.setStatusBarMessage(`$(cloud-download) 원격 최신본으로 갱신됨: ${name}`, 3000);
    return;
  }

  const msg = localModified
    ? `원격에 더 최신 버전이 있고, 로컬도 수정된 상태입니다:\n${remotePath}`
    : `원격에 더 최신 버전이 있습니다:\n${remotePath}`;
  const pick = await vscode.window.showWarningMessage(msg, "다시 받기", "원격과 비교");
  if (pick === "다시 받기") {
    if (localModified) {
      const c = await vscode.window.showWarningMessage(
        "로컬 변경 내용이 사라집니다. 계속할까요?",
        { modal: true },
        "덮어쓰기"
      );
      if (c !== "덮어쓰기") {
        return;
      }
    }
    await pull(connections, state, server, remotePath, doc.uri);
    vscode.window.setStatusBarMessage(`$(cloud-download) 다시 받음: ${name}`, 3000);
  } else if (pick === "원격과 비교") {
    // 왼쪽 = 로컬, 오른쪽 = 현재 원격(캐시 우회)
    const remoteUri = buildDiffUri(remotePath, server);
    await vscode.commands.executeCommand(
      "vscode.diff",
      doc.uri,
      remoteUri,
      `${name} — 로컬 ↔ 원격(${server.name})`,
      { preview: true }
    );
  }
}
