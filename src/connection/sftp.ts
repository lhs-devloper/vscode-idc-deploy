import SftpClient from "ssh2-sftp-client";
import { ServerConfig } from "../config/config";
import { Credentials, RemoteConnection, RemoteEntry, RemoteStat } from "./types";

export class SftpConnection implements RemoteConnection {
  private client = new SftpClient();

  constructor(
    private readonly server: ServerConfig,
    private readonly creds: Credentials
  ) {}

  async connect(): Promise<void> {
    await this.client.connect({
      host: this.server.host,
      port: this.server.port ?? 22,
      username: this.server.username,
      password: this.creds.password,
      privateKey: this.creds.privateKey,
      // SSH 에이전트(Pageant/ssh-agent) 인증 — 지정 시 비밀번호·개인키 없이 인증
      agent: this.creds.agent,
      // 느린 네트워크 대비: 알고리즘 협상 실패를 줄이기 위해 readyTimeout 여유
      readyTimeout: 20000,
      // 연결 풀에서 오래 유지되므로 keepalive로 세션 유지
      keepaliveInterval: 10000,
      keepaliveCountMax: 3,
    });
  }

  async list(remoteDir: string): Promise<RemoteEntry[]> {
    const items = await this.client.list(remoteDir);
    return items.map((i) => ({
      name: i.name,
      isDirectory: i.type === "d",
      size: i.size,
      // ssh2-sftp-client는 modifyTime을 ms로 제공
      mtime: typeof i.modifyTime === "number" ? i.modifyTime : 0,
    }));
  }

  async stat(remotePath: string): Promise<RemoteStat | null> {
    try {
      const s = await this.client.stat(remotePath);
      return {
        size: s.size,
        mtime: typeof s.modifyTime === "number" ? s.modifyTime : 0,
      };
    } catch {
      return null; // 존재하지 않음
    }
  }

  async mkdir(remotePath: string): Promise<void> {
    if (await this.client.exists(remotePath)) {
      return;
    }
    await this.client.mkdir(remotePath, true); // recursive
  }

  async mkfile(remotePath: string): Promise<void> {
    const dir = remotePath.substring(0, remotePath.lastIndexOf("/"));
    if (dir && !(await this.client.exists(dir))) {
      await this.client.mkdir(dir, true);
    }
    await this.client.put(Buffer.alloc(0), remotePath);
  }

  async remove(remotePath: string, isDirectory: boolean): Promise<void> {
    if (isDirectory) {
      await this.client.rmdir(remotePath, true); // recursive
    } else {
      await this.client.delete(remotePath);
    }
  }

  async download(remotePath: string): Promise<Buffer> {
    const data = await this.client.get(remotePath);
    if (Buffer.isBuffer(data)) {
      return data;
    }
    // string 반환 케이스 방어
    return Buffer.from(data as unknown as string);
  }

  async upload(remotePath: string, data: Buffer): Promise<void> {
    // 중간 디렉터리 자동 생성
    const dir = remotePath.substring(0, remotePath.lastIndexOf("/"));
    if (dir) {
      const exists = await this.client.exists(dir);
      if (!exists) {
        await this.client.mkdir(dir, true);
      }
    }
    await this.client.put(data, remotePath);
  }

  async dispose(): Promise<void> {
    try {
      await this.client.end();
    } catch {
      /* 이미 끊긴 경우 무시 */
    }
  }
}
