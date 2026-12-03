import * as vscode from "vscode";
import * as fs from "fs";
import { ServerConfig } from "../config/config";
import { ensurePassword } from "./secrets";
import { FtpConnection } from "./ftp";
import { SftpConnection } from "./sftp";
import { RemoteConnection } from "./types";

export * from "./types";

/**
 * 서버의 agent 설정을 실제 소켓/파이프 경로로 해석한다.
 * - 문자열: 그대로 사용 (경로 또는 "pageant")
 * - true: 환경변수 SSH_AUTH_SOCK → 없으면 Windows는 Pageant
 */
export function resolveAgent(server: ServerConfig): string | undefined {
  const a = server.agent;
  if (!a) {
    return undefined;
  }
  if (typeof a === "string") {
    return a.trim() || undefined;
  }
  if (process.env.SSH_AUTH_SOCK) {
    return process.env.SSH_AUTH_SOCK;
  }
  return process.platform === "win32" ? "pageant" : undefined;
}

/** 서버 설정 + 자격증명으로 연결 객체를 만들고 connect까지 완료해 반환한다. */
export async function createConnection(
  secrets: vscode.SecretStorage,
  server: ServerConfig
): Promise<RemoteConnection> {
  const password = await ensurePassword(secrets, server);

  let privateKey: Buffer | undefined;
  let agent: string | undefined;
  if (server.protocol === "sftp") {
    if (server.privateKeyPath) {
      privateKey = await fs.promises.readFile(server.privateKeyPath);
    }
    agent = resolveAgent(server);
  }

  const conn: RemoteConnection =
    server.protocol === "sftp"
      ? new SftpConnection(server, { password, privateKey, agent })
      : new FtpConnection(server, { password });

  await conn.connect();
  return conn;
}
