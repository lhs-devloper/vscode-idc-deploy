# 패치노트 관리 (DB 기반)

IDC Deploy의 버전별 변경 이력을 **SQLite DB**에 직접 작성/수정/삭제하는 관리 페이지입니다.
의존성 설치가 필요 없습니다 (Node 내장 `node:sqlite` 사용, Node 22.5+ / 권장 20+ 실제 24).

## 실행

```bash
cd patchnotes
node server.js
# → http://localhost:4000
```

포트 변경: `PORT=5000 node server.js`

## 구성

- `server.js` — HTTP 서버 + REST API + SQLite (`patchnotes.db` 자동 생성·시드)
- `index.html` — 관리 UI (작성 폼 + 목록, 라이트/다크 토글)
- `patchnotes.db` — 데이터 파일 (git 추적 제외 권장)

## API (읽기 전용)

| 메서드 | 경로 | 설명 |
|--------|------|------|
| GET | `/api/notes` | 전체 목록 (최신순) |

페이지는 **조회 전용**입니다. 패치노트 추가/수정은 DB에 직접(또는 나중에 Turso 대시보드/스크립트)으로 넣습니다.

`type`: `feature`(기능) · `improve`(개선) · `fix`(버그) · `other`(기타)

### 새 패치노트 추가 (DB 직접)

```bash
sqlite3 patchnotes.db "INSERT INTO notes (version,date,type,title,body,created_at) \
  VALUES ('1.0.7','2026-09-20','feature','제목','내용', datetime('now'));"
```

## 문서 함께 서빙 (연결)

이 서버는 `../docs`도 함께 서빙합니다. 실행 후:

- `http://localhost:4000/` — 패치노트 관리
- `http://localhost:4000/docs/overview.html` — 구조 한눈에
- `http://localhost:4000/docs/help.html` — 사용 가이드

세 페이지가 상단/사이드 링크로 서로 연결됩니다.

## Turso(libSQL) 전환 (나중에)

현재는 로컬 파일 SQLite(`node:sqlite`)입니다. 나중에 Turso로 옮길 때:

```bash
npm i @libsql/client
```
```js
import { createClient } from "@libsql/client";
const db = createClient({ url: process.env.TURSO_URL, authToken: process.env.TURSO_AUTH_TOKEN });
// db.execute(...) 는 비동기 → server.js의 db.prepare(...).all/run 호출부를 await 형태로 교체
```
스키마·SQL 문법은 동일(SQLite)하므로 그대로 재사용됩니다. (`server.js` 상단 [DB] 주석 참고)

## 참고

- 첫 실행 시 지금까지의 버전 이력(1.0.0 / 1.0.5 / 1.0.6)으로 시드됩니다.
- 팀 공유가 필요하면 이 서버를 사내 호스트에서 실행하세요.
