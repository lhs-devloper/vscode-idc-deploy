import * as vscode from "vscode";
import { ServerConfig } from "../config/config";
import { RemoteStat } from "../connection/types";

/**
 * "다운로드 시점의 원격 상태(mtime·size)"를 파일별로 기록한다.
 * - 업로드 전: 현재 원격 상태와 비교해 그 사이 남이 바꿨는지(충돌) 판정
 * - 열기 시: 원격이 더 최신인지(오래된 로컬) 판정
 */
function keyFor(server: ServerConfig, remotePath: string): string {
  return `idcState:${server.protocol}:${server.username}@${server.host}:${server.port ?? ""}:${remotePath}`;
}

/** 두 상태가 "다른 파일"로 볼 만큼 차이나는지. mtime 불명(0)이면 크기만 신뢰. */
export function statsDiffer(a: RemoteStat, b: RemoteStat): boolean {
  if (a.size !== b.size) {
    return true;
  }
  if (a.mtime === 0 || b.mtime === 0) {
    return false;
  }
  // FTP 등 시각 정밀도 차이를 감안해 2초 허용
  return Math.abs(a.mtime - b.mtime) > 2000;
}

export class RemoteStateStore {
  constructor(private readonly memento: vscode.Memento) {}

  get(server: ServerConfig, remotePath: string): RemoteStat | undefined {
    return this.memento.get<RemoteStat>(keyFor(server, remotePath));
  }

  set(server: ServerConfig, remotePath: string, stat: RemoteStat): Thenable<void> {
    return this.memento.update(keyFor(server, remotePath), stat);
  }

  clear(server: ServerConfig, remotePath: string): Thenable<void> {
    return this.memento.update(keyFor(server, remotePath), undefined);
  }
}
