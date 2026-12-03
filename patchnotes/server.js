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
  ["1.0.2", "2026-12-04", "fix", "미리보기 \"로컬로 다운로드\" 버튼 오류 수정", [
    "[탐색 · 편집]",
    "• 원격 파일 미리보기 탭 상단의 \"로컬로 다운로드\" 버튼을 눌러도 다운로드되지 않던 문제 수정",
    "• 에디터 제목줄 메뉴가 넘기는 문서 URI를 인식하도록 처리 (트리 우클릭 다운로드는 기존과 동일)",
  ].join("\n")],
  ["1.0.1", "2026-12-04", "improve", "마켓플레이스 아이콘 추가", [
    "[디자인]",
    "• VS Code Marketplace · 확장 목록에 표시되는 전용 아이콘 추가 (서버 랙 + 업로드 배지)",
  ].join("\n")],
  ["1.0.0", "2026-12-04", "feature", "최초 공개 릴리스 (VS Code Marketplace)", [
    "[연결]",
    "• SFTP/FTP 다중 서버 등록 · 전환 (서버마다 프로토콜·경로 따로 설정)",
    "• SSH 에이전트(Pageant·ssh-agent) / 개인키 / 비밀번호 인증",
    "• 비밀번호는 OS 키체인에 암호화 저장 (설정 파일에 평문 저장 안 함)",
    "",
    "[탐색 · 편집]",
    "• 전용 사이드탭에서 원격 폴더 트리 탐색 (연결 풀로 빠르게)",
    "• 클릭하면 읽기전용 미리보기, 다운로드해서 편집",
    "• 저장 시 업로드 방식 선택: 자동 / 확인 후 / 수동",
    "• 원격 파일·폴더 생성 · 삭제, 경로 복사 · 경로 패널",
    "",
    "[안전장치]",
    "• 업로드 전 덮어쓰기 충돌 감지",
    "• 파일 열 때 원격 최신 여부 확인 · 자동 갱신(autoPull)",
    "• 로컬 ↔ 원격 비교(diff)",
    "",
    "[전송]",
    "• 폴더 / 서버 전체 병렬 다운로드 (downloadConcurrency)",
    "• 폴더 · 다중 파일 병렬 업로드 (uploadConcurrency), 이미지 등 바이너리 지원",
    "",
    "[기타]",
    "• ignore 제외 규칙 + 서버 디렉터리 트리에서 제외 항목 고르는 창",
    "• 활동 로그",
    "• latest.json 기반 자동 업데이트",
  ].join("\n")],
];
// 마켓플레이스 공개 전 내부 버전(1.0.5~1.0.8)은 1.0.0으로 통합됨 → 기존 DB에 남아 있으면 정리
db.prepare("DELETE FROM notes WHERE version IN ('1.0.5','1.0.6','1.0.7','1.0.8')").run();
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

    // ---- SEO: robots.txt / sitemap.xml (./ 의 정적 파일) ----
    if ((p === "/robots.txt" || p === "/sitemap.xml") && req.method === "GET") {
      const file = path.join(__dirname, p.slice(1));
      const type = p.endsWith(".xml") ? "application/xml; charset=utf-8" : "text/plain; charset=utf-8";
      res.writeHead(200, { "Content-Type": type, "Cache-Control": "max-age=3600" });
      return res.end(fs.readFileSync(file));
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
