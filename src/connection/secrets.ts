import * as vscode from "vscode";
import { ServerConfig } from "../config/config";

/**
 * 비밀번호는 OS 키체인(SecretStorage)에 서버별로 암호화 저장한다.
 * 설정 파일(idc-deploy.json)에는 절대 평문 비밀번호를 두지 않는다.
 */

function keyFor(server: ServerConfig): string {
  return `idcDeploy:pw:${server.protocol}:${server.username}@${server.host}:${server.port ?? ""}`;
}

export async function getPassword(
  secrets: vscode.SecretStorage,
  server: ServerConfig
): Promise<string | undefined> {
  return secrets.get(keyFor(server));
}

export async function setPassword(
  secrets: vscode.SecretStorage,
  server: ServerConfig,
  password: string
): Promise<void> {
  await secrets.store(keyFor(server), password);
}

/**
 * 비밀번호를 가져오되, 없으면 사용자에게 입력받아 저장한 뒤 반환한다.
 * SFTP에서 privateKeyPath가 지정된 서버는 비밀번호가 불필요하므로 undefined를 반환한다.
 */
export async function ensurePassword(
  secrets: vscode.SecretStorage,
  server: ServerConfig
): Promise<string | undefined> {
  if (server.protocol === "sftp" && (server.privateKeyPath || server.agent)) {
    return undefined; // 키 인증 또는 SSH 에이전트 인증
  }
  let pw = await getPassword(secrets, server);
  if (pw === undefined) {
    pw = await vscode.window.showInputBox({
      title: `${server.name} 비밀번호`,
      prompt: `${server.username}@${server.host} 접속 비밀번호를 입력하세요 (키체인에 안전하게 저장됩니다)`,
      password: true,
      ignoreFocusOut: true,
    });
    if (pw === undefined) {
      throw new Error("비밀번호 입력이 취소되었습니다.");
    }
    await setPassword(secrets, server, pw);
  }
  return pw;
}
