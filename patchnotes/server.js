"use strict";
// 의존성 없는 패치노트 관리 서버 (Node 내장 http + node:sqlite)
// 실행: node server.js   →   http://localhost:4000
const http = require("http");
const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");

const PORT = process.env.PORT || 3000;
const DB_PATH = path.join(__dirname, "patchnotes.db");

// [DB] 현재는 로컬 파일 SQLite(node:sqlite). 나중에 Turso(libSQL)로 전환 예정.
//   전환 시: `@libsql/client` 설치 후 createClient({url: TURSO_URL, authToken: TURSO_AUTH_TOKEN})
//   API가 비동기라 db.prepare(...).all/run 호출부를 await 형태로 바꾸면 됨.
//   (스키마/쿼리는 동일한 SQLite 문법이라 그대로 사용 가능)
const db = new DatabaseSync(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS notes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    version    TEXT NOT NULL,
    date       TEXT NOT NULL,
    type       TEXT NOT NULL DEFAULT 'feature',
    title      TEXT NOT NULL,
    body       TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
`);

// 마이그레이션: image 컬럼(스크린샷 경로) 추가
const cols = db.prepare("PRAGMA table_info(notes)").all().map((c) => c.name);
if (!cols.includes("image")) {
  db.exec("ALTER TABLE notes ADD COLUMN image TEXT");
}

// 버전 이력(단일 소스). 코드가 기준이라 실행할 때마다 날짜·제목·본문을 동기화(upsert)한다.
const HISTORY = [
  ["1.0.0", "2026-09-28", "feature", "최초 릴리스", "SFTP/FTP 다중 서버, 사이드탭 트리, 미리보기/다운로드, 저장 시 업로드, ignore, 자동 업데이트 골격."],
  ["1.0.5", "2026-09-29", "feature", "안전장치·편의 기능", "충돌 방지·최신 갱신·로컬↔원격 비교, 폴더/서버 전체 병렬 다운로드, 원격 생성·삭제, 바이너리 업로드, 활동 로그, 서버별 설정."],
  ["1.0.6", "2026-09-30", "feature", "제외 항목 선택 (모달)", "실제 서버 디렉터리 트리를 체크박스로 탐색해 다운로드 제외를 고르는 모달 창 추가. 이전 ignore 도우미(우클릭·QuickPick)는 정리."],
  ["1.0.7", "2026-10-01", "feature", "업로드 병렬 처리", "폴더·다중 파일 업로드를 전용 연결 여러 개로 동시에 전송해 속도 개선. 동시 개수는 idcDeploy.uploadConcurrency 설정으로 조절(기본 4). 단일 저장·충돌 검사 경로는 기존대로 안전하게 직렬 유지."],
  ["1.0.8", "2026-10-16", "feature", "SSH 에이전트 인증 · 최신 버전 다운로드", "SFTP에 SSH 에이전트(Pageant·ssh-agent) 인증 추가 — 서버별 agent 옵션으로 비밀번호·개인키 없이 접속. 패치노트 상단에 최신 버전 .vsix를 바로 받는 버튼 추가."],
];
const insertNote = db.prepare(
  "INSERT INTO notes (version, date, type, title, body, created_at) " +
    "SELECT ?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM notes WHERE version=?)"
);
const syncNote = db.prepare("UPDATE notes SET date=?, type=?, title=?, body=? WHERE version=?");
const now = new Date().toISOString();
for (const r of HISTORY) {
  insertNote.run(r[0], r[1], r[2], r[3], r[4], now, r[0]);
  syncNote.run(r[1], r[2], r[3], r[4], r[0]); // 기존 행도 코드값으로 맞춤(날짜 수정 등)
}

// 버전별 스크린샷 백필 (파일이 있는 버전만; 없는 값은 건드리지 않음)
const imgByVer = {
  "1.0.0": "images/1.0.0.png",
  "1.0.5": "images/1.0.5.png",
  "1.0.6": "images/1.0.6.png",
  "1.0.7": "images/1.0.7.png",
  "1.0.8": "images/1.0.8.png",
};
const upImg = db.prepare("UPDATE notes SET image=? WHERE version=? AND (image IS NULL OR image='')");
for (const v in imgByVer) {
  if (fs.existsSync(path.join(__dirname, imgByVer[v]))) upImg.run(imgByVer[v], v);
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".md": "text/plain; charset=utf-8",
};
function ctype(file) {
  return MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
}

function send(res, status, data, headers = {}) {
  const body = typeof data === "string" ? data : JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...headers });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;

  try {
    // ---- API (읽기 전용) ----
    if (p === "/api/notes" && req.method === "GET") {
      const rows = db.prepare("SELECT * FROM notes ORDER BY date DESC, id DESC").all();
      return send(res, 200, rows);
    }

    // ---- 정적: 패치노트 index.html ----
    if (p === "/" || p === "/index.html") {
      const html = fs.readFileSync(path.join(__dirname, "index.html"));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(html);
    }

    // ---- 정적: 스크린샷 이미지(./images) ----
    if (p.startsWith("/images/") && req.method === "GET") {
      const imgRoot = path.resolve(__dirname, "images");
      const resolved = path.resolve(imgRoot, p.replace(/^\/images\//, ""));
      if (!resolved.startsWith(imgRoot)) return send(res, 403, { error: "forbidden" });
      try {
        const buf = fs.readFileSync(resolved);
        res.writeHead(200, { "Content-Type": ctype(resolved), "Cache-Control": "max-age=3600" });
        return res.end(buf);
      } catch {
        return send(res, 404, { error: "not found" });
      }
    }

    // ---- 정적: 문서(../docs) — overview.html / help.html 등 ----
    if (p.startsWith("/docs/") && req.method === "GET") {
      const docsRoot = path.resolve(__dirname, "..", "docs");
      const resolved = path.resolve(docsRoot, p.replace(/^\/docs\//, ""));
      if (!resolved.startsWith(docsRoot)) return send(res, 403, { error: "forbidden" });
      try {
        const buf = fs.readFileSync(resolved);
        res.writeHead(200, { "Content-Type": ctype(resolved) });
        return res.end(buf);
      } catch {
        return send(res, 404, { error: "not found" });
      }
    }

    send(res, 404, { error: "not found" });
  } catch (e) {
    send(res, 500, { error: String(e && e.message ? e.message : e) });
  }
});

server.listen(PORT, () => {
  console.log(`patch notes server → http://localhost:${PORT}  (db: ${DB_PATH})`);
});
