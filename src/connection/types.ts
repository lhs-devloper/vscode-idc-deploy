export interface RemoteEntry {
  name: string;
  /** true면 디렉터리 */
  isDirectory: boolean;
  size: number;
  /** 수정시각(ms). 알 수 없으면 0 */
  mtime: number;
}

/** 원격 파일 상태 (충돌·최신여부 판정용) */
export interface RemoteStat {
  /** 수정시각(ms). 서버가 제공 못하면 0 */
  mtime: number;
  size: number;
}

/** SFTP/FTP 공통 연결 인터페이스 */
export interface RemoteConnection {
  connect(): Promise<void>;
  list(remoteDir: string): Promise<RemoteEntry[]>;
  download(remotePath: string): Promise<Buffer>;
  upload(remotePath: string, data: Buffer): Promise<void>;
  /** 파일 상태 조회. 없으면 null */
  stat(remotePath: string): Promise<RemoteStat | null>;
  /** 원격 디렉터리 생성 (중간 경로 포함, 이미 있으면 무시) */
  mkdir(remotePath: string): Promise<void>;
  /** 빈 원격 파일 생성 (중간 경로 자동 생성) */
  mkfile(remotePath: string): Promise<void>;
  /** 원격 파일/폴더 삭제. isDirectory면 하위 전체 재귀 삭제 */
  remove(remotePath: string, isDirectory: boolean): Promise<void>;
  dispose(): Promise<void>;
}

export interface Credentials {
  password?: string;
  privateKey?: Buffer;
  /** SSH 에이전트 소켓/파이프 경로 (또는 "pageant"). 지정 시 에이전트 인증 */
  agent?: string;
}
