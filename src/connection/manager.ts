import * as vscode from "vscode";
import { createConnection, RemoteConnection } from "./index";
import { ServerConfig } from "../config/config";

export type ConnState = "disconnected" | "connecting" | "connected";

/** 개별 작업(list/download/upload)이 이 시간 넘게 응답 없으면 실패로 간주 */
const OP_TIMEOUT_MS = 20000;

function serverKey(s: ServerConfig): string {
  return `${s.protocol}:${s.username}@${s.host}:${s.port ?? ""}`;
}

/** 죽은 소켓에 매달리는 작업을 막기 위해 타임아웃을 건다. ms<=0이면 타임아웃 없음. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  if (ms <= 0) {
    return p;
  }
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("operation timed out")), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

/** 연결이 끊어졌을 때 나는 에러인지 대략 판별 */
function looksLikeConnDrop(e: unknown): boolean {
  const msg = (e as Error)?.message?.toLowerCase() ?? "";
  return (
    msg.includes("closed") ||
    msg.includes("not connected") ||
    msg.includes("no sftp connection") ||
    msg.includes("econnreset") ||
    msg.includes("timed out") ||
    msg.includes("timeout") ||
    msg.includes("end of stream") ||
    msg.includes("channel open failure")
  );
}

/**
 * 서버당 살아있는 연결 1개를 유지·재사용한다.
 * - 목록/다운로드/업로드가 매번 새 핸드셰이크를 하지 않아 빠르다.
 * - 연결이 끊기면 자동으로 한 번 재접속 후 재시도한다.
 */
export class ConnectionManager {
  private pool = new Map<string, RemoteConnection>();
  private connecting = new Map<string, Promise<RemoteConnection>>();
  /** 서버별 작업 큐 꼬리. 같은 연결에서 명령이 동시에 겹치지 않도록 직렬화한다. */
  private queues = new Map<string, Promise<unknown>>();

  private _onStateChange = new vscode.EventEmitter<{ key: string; state: ConnState }>();
  readonly onStateChange = this._onStateChange.event;

  constructor(private readonly secrets: vscode.SecretStorage) {}

  state(server: ServerConfig): ConnState {
    const key = serverKey(server);
    if (this.pool.has(key)) return "connected";
    if (this.connecting.has(key)) return "connecting";
    return "disconnected";
  }

  private async get(server: ServerConfig): Promise<RemoteConnection> {
    const key = serverKey(server);
    const live = this.pool.get(key);
    if (live) return live;

    const pending = this.connecting.get(key);
    if (pending) return pending;

    this._onStateChange.fire({ key, state: "connecting" });
    const p = (async () => {
      const conn = await createConnection(this.secrets, server);
      this.pool.set(key, conn);
      this.connecting.delete(key);
      this._onStateChange.fire({ key, state: "connected" });
      return conn;
    })();
    this.connecting.set(key, p);
    try {
      return await p;
    } catch (e) {
      this.connecting.delete(key);
      this._onStateChange.fire({ key, state: "disconnected" });
      throw e;
    }
  }

  /** 캐시된 연결을 닫고 풀에서 제거. 매달린 작업 뒤에 새 작업이 줄서지 않도록 큐도 리셋. */
  invalidate(server: ServerConfig): void {
    const key = serverKey(server);
    const conn = this.pool.get(key);
    this.pool.delete(key);
    this.connecting.delete(key);
    // 큐 꼬리를 비워, 이후 run()이 죽은(매달린) 작업 뒤에서 대기하지 않게 한다.
    this.queues.delete(key);
    // 죽은 소켓의 end()가 매달릴 수 있으므로 대기하지 않고 백그라운드로 정리.
    if (conn) {
      void conn.dispose().catch(() => undefined);
    }
    this._onStateChange.fire({ key, state: "disconnected" });
  }

  /**
   * 풀과 별개의 새 연결을 만든다 (병렬 대량 전송용).
   * 직렬화 큐를 거치지 않으므로 여러 개를 만들면 동시에 전송할 수 있다.
   * 호출자가 dispose 책임을 진다.
   */
  createRaw(server: ServerConfig): Promise<RemoteConnection> {
    return createConnection(this.secrets, server);
  }

  /** 활성 서버에 미리 접속(사이드탭 즉시 표시용). 실패해도 조용히 무시. */
  async warmUp(server: ServerConfig): Promise<void> {
    try {
      await this.get(server);
    } catch {
      /* 사용자가 실제로 조작할 때 에러를 보여준다 */
    }
  }

  /**
   * 살아있는 연결로 작업을 실행한다. 같은 서버의 작업은 순차 실행되어
   * (SFTP/FTP는 한 연결에서 동시 명령 불가) 채널 충돌·무한 로딩을 막는다.
   * 연결이 끊긴 것으로 보이면 한 번 재접속 후 재시도한다.
   */
  /**
   * @param opts.timeoutMs 개별 작업 타임아웃(ms). 생략 시 기본 20초.
   *   다운로드/업로드처럼 큰 파일로 오래 걸릴 수 있는 전송은 0(무제한)을 넘겨
   *   라이브러리 keepalive/소켓 타임아웃에 맡긴다.
   */
  run<T>(
    server: ServerConfig,
    fn: (conn: RemoteConnection) => Promise<T>,
    opts: { timeoutMs?: number } = {}
  ): Promise<T> {
    const timeoutMs = opts.timeoutMs ?? OP_TIMEOUT_MS;
    const key = serverKey(server);
    const prev = this.queues.get(key) ?? Promise.resolve();
    // 이전 작업의 성공/실패와 무관하게 다음 작업을 이어 실행 (직렬화)
    const next = prev.catch(() => undefined).then(() => this.runOnce(server, fn, timeoutMs));
    // 큐 꼬리는 에러를 삼켜 다음 작업이 막히지 않게 한다 (실제 에러는 next로 전파)
    this.queues.set(key, next.catch(() => undefined));
    return next;
  }

  private async runOnce<T>(
    server: ServerConfig,
    fn: (conn: RemoteConnection) => Promise<T>,
    timeoutMs: number
  ): Promise<T> {
    let conn = await this.get(server);
    try {
      return await withTimeout(fn(conn), timeoutMs);
    } catch (e) {
      if (!looksLikeConnDrop(e)) {
        throw e;
      }
      // 끊긴/매달린 연결 폐기 후 1회 재시도 (새 연결로)
      this.invalidate(server);
      conn = await this.get(server);
      return await withTimeout(fn(conn), timeoutMs);
    }
  }

  async disposeAll(): Promise<void> {
    const conns = [...this.pool.values()];
    this.pool.clear();
    this.connecting.clear();
    await Promise.all(conns.map((c) => c.dispose().catch(() => undefined)));
  }
}
