import { Client as FtpBaseClient } from "basic-ftp";
import { Writable } from "stream";
import { ServerConfig } from "../config/config";
import { Credentials, RemoteConnection, RemoteEntry, RemoteStat } from "./types";

export class FtpConnection implements RemoteConnection {
  private client = new FtpBaseClient(30000);

  constructor(
    private readonly server: ServerConfig,
    private readonly creds: Credentials
  ) {}

  async connect(): Promise<void> {
    await this.client.access({
      host: this.server.host,
      port: this.server.port ?? 21,
      user: this.server.username,
      password: this.creds.password ?? "",
      secure: this.server.secure ?? false,
    });
  }

  async list(remoteDir: string): Promise<RemoteEntry[]> {
    const items = await this.client.list(remoteDir);
    return items.map((i) => ({
      name: i.name,
      isDirectory: i.isDirectory,
      size: i.size,
      mtime: i.modifiedAt ? i.modifiedAt.getTime() : 0,
    }));
  }

  async stat(remotePath: string): Promise<RemoteStat | null> {
    try {
      const size = await this.client.size(remotePath);
      let mtime = 0;
      try {
        // MDTM 미지원 서버가 있어 별도 try
        const d = await this.client.lastMod(remotePath);
        mtime = d ? d.getTime() : 0;
      } catch {
        mtime = 0;
      }
      return { size, mtime };
    } catch {
      return null; // 존재하지 않음
    }
  }

  async mkdir(remotePath: string): Promise<void> {
    // ensureDir는 중간 경로를 만들며 해당 위치로 이동하므로 이후 루트로 복귀
    await this.client.ensureDir(remotePath);
    await this.client.cd("/");
  }

  async mkfile(remotePath: string): Promise<void> {
    const dir = remotePath.substring(0, remotePath.lastIndexOf("/"));
    if (dir) {
      await this.client.ensureDir(dir);
      await this.client.cd("/");
    }
    const { Readable } = await import("stream");
    await this.client.uploadFrom(Readable.from(Buffer.alloc(0)), remotePath);
  }

  async remove(remotePath: string, isDirectory: boolean): Promise<void> {
    if (isDirectory) {
      await this.client.removeDir(remotePath); // 내부 파일까지 재귀 삭제
      await this.client.cd("/");
    } else {
      await this.client.remove(remotePath);
    }
  }

  async download(remotePath: string): Promise<Buffer> {
    const chunks: Buffer[] = [];
    const sink = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(Buffer.from(chunk));
        cb();
      },
    });
    await this.client.downloadTo(sink, remotePath);
    return Buffer.concat(chunks);
  }

  async upload(remotePath: string, data: Buffer): Promise<void> {
    const dir = remotePath.substring(0, remotePath.lastIndexOf("/"));
    if (dir) {
      // ensureDir는 이동하므로 이후 루트 복귀
      await this.client.ensureDir(dir);
      await this.client.cd("/");
    }
    const { Readable } = await import("stream");
    const source = Readable.from(data);
    await this.client.uploadFrom(source, remotePath);
  }

  async dispose(): Promise<void> {
    this.client.close();
  }
}
