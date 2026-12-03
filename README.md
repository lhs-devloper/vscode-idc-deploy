# IDC Deploy — IDC 서버 VSCode 연결 (SFTP/FTP)

[![VS Code Marketplace](https://img.shields.io/visual-studio-marketplace/v/lhs-developer.idc-deploy?label=VS%20Code%20Marketplace)](https://marketplace.visualstudio.com/items?itemName=lhs-developer.idc-deploy)
[![Installs](https://img.shields.io/visual-studio-marketplace/i/lhs-developer.idc-deploy)](https://marketplace.visualstudio.com/items?itemName=lhs-developer.idc-deploy)

> 📦 설치: **[VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=lhs-developer.idc-deploy)** · `code --install-extension lhs-developer.idc-deploy`
>
> 🌐 홈페이지·사용 가이드: **[IDC 서버 VSCode 연결 가이드](https://vscode.lhs-devloper.com/docs/help.html)** · [구조 한눈에](https://vscode.lhs-devloper.com/docs/overview.html) · [패치노트 / 최신 .vsix](https://vscode.lhs-devloper.com/)

IDC 서버(SFTP/FTP)의 파일을 VSCode에서 **미리보고, 로컬로 받아 편집하고, 저장하면 자동 업로드**하는 VSCode 확장입니다. SFTP/FTP로 접속하는 어떤 서버(IDC, 호스팅, VPS 등)에서도 사용할 수 있습니다.

- ✅ SFTP / FTP 지원, 서버마다 프로토콜·경로 다르게 설정 (여러 서버 등록 후 전환)
- ✅ 전용 **IDC 사이드탭**에서 원격 폴더 구조 탐색 (연결 풀로 빠른 탐색)
- ✅ 클릭 = **읽기전용 미리보기**(로컬에 안 씀), 명시적 **다운로드**로 편집
- ✅ 저장 시 업로드 방식 선택: **자동 / 확인 후 / 수동** (`uploadMode`)
- ✅ **덮어쓰기 충돌 감지** + 원격↔로컬 diff, **오래된 로컬 자동 갱신**
- ✅ 폴더·서버 전체 다운로드, 경로 복사, 우측 경로 패널
- ✅ 비밀번호는 OS 키체인(SecretStorage)에 암호화 저장 — 설정 파일에 평문 금지
- ✅ `ignore` 제외 규칙, 자체 서버/GitHub Release 기반 자동 업데이트

> 전체 사용 가이드: 확장 안에서 **`IDC: Help`** 실행, 또는 `docs/help.html`(웹).

> 누구나 쓸 수 있는 **오픈소스(MIT)** 입니다. 서버 정보는 각자 `.vscode/idc-deploy.json`에 설정하세요 — 저장소에는 실제 서버 정보가 포함되지 않습니다.

---

## 1. 개발 / 빌드

```bash
npm install        # 의존성 설치
npm run build      # esbuild 번들 → dist/extension.js
npm run watch      # 개발 중 자동 재빌드
npm run package    # → idc-deploy-<버전>.vsix
```

VSCode에서 이 폴더를 열고 **F5** → "Run Extension" 으로 디버그 실행됩니다.

## 2. 사용 흐름

1. 프로젝트 폴더를 VSCode로 연다.
2. 명령 팔레트(⇧⌘P) → **"IDC: 설정 파일 생성"** → `.vscode/idc-deploy.json` 생성. (첫 생성 시 도움말이 함께 열림)
3. 왼쪽 **IDC 사이드탭**(🖥) 상단 **서버 선택**, 또는 하단 상태바 `IDC: …` 클릭.
4. 트리에서 파일 클릭 → **읽기전용 미리보기**(탭에 ☁ 뱃지).
5. **"로컬로 다운로드"**(미리보기 상단 버튼/우클릭)로 실제 로컬 저장 + 편집.
6. 수정 후 **저장(⌘S)** → 서버의 `uploadMode`에 따라 업로드.

로컬 ↔ 원격 매핑: `remotePath`의 **내용물**이 워크스페이스 루트에 대응됩니다.
예) 원격 `/var/www/html/inc/db.php` ↔ 로컬 `<워크스페이스>/inc/db.php`

## 3. 설정 파일 (`.vscode/idc-deploy.json`)

```jsonc
{
  "servers": [
    {
      "name": "IDC-A (운영)",
      "protocol": "sftp",
      "host": "10.0.1.10",
      "port": 22,
      "username": "deploy",
      "remotePath": "/var/www/html",
      "uploadMode": "confirm",
      "ignore": [".vscode", "*.map", "tmp", "*.bak"]
      // 키 인증 시: "privateKeyPath": "/Users/you/.ssh/id_rsa"
    }
  ]
}
```

> 실제 생성되는 파일은 주석 없는 순수 JSON입니다. **모든 설정(`ignore`·`uploadMode`·`conflictCheck` 등)은 각 서버 객체 안에** 둡니다 — 파일 최상위 공통 설정은 지원하지 않습니다. 비밀번호는 넣지 않습니다(최초 접속 시 입력 → 키체인 저장).

### 서버 파라미터

| 파라미터 | 필수 | 값 | 설명 |
|---|:---:|---|---|
| `name` | ✔ | 문자열 | 서버 표시 이름 |
| `protocol` | ✔ | `"sftp"` / `"ftp"` | 접속 프로토콜 |
| `host` | ✔ | 문자열 | 서버 IP/도메인 |
| `username` | ✔ | 문자열 | 접속 계정 |
| `remotePath` | ✔ | 문자열 | 원격 루트 경로 (워크스페이스 루트에 매핑) |
| `port` | | 숫자 | 생략 시 SFTP=22, FTP=21 |
| `uploadMode` | | `auto`/`confirm`/`manual` | 저장 시 업로드 방식 |
| `privateKeyPath` | | 문자열 | SFTP 키 인증용 개인키 경로 |
| `agent` | | 불리언/문자열 | SFTP: SSH 에이전트(Pageant/ssh-agent) 인증. `true`=플랫폼 기본, 또는 소켓/파이프 경로·`"pageant"` |
| `secure` | | 불리언 | FTP 전용, 명시적 TLS(FTPS) |
| `ignore` | | 문자열[] | 이 서버 추가 제외 패턴 |

추가 서버별 옵션: `conflictCheck`·`checkRemoteOnOpen`·`autoPull`(원격 비교 켜기/끄기). 모든 설정은 서버 객체 안에 둡니다(파일 최상위 공통 설정 미지원).

**SFTP 인증 방식 (하나 선택)** — 우선순위: `agent` → `privateKeyPath` → 비밀번호(키체인).
- **비밀번호**: 둘 다 생략 → 최초 접속 시 입력, OS 키체인에 저장.
- **개인키**: `"privateKeyPath": "/Users/you/.ssh/id_rsa"`.
- **SSH 에이전트**: `"agent": true` (실행 중인 ssh-agent/Pageant 사용). 경로를 직접 줄 수도 있음:
  - Windows(PuTTY Pageant): `"agent": "pageant"`
  - Windows(OpenSSH): `"agent": "\\\\.\\pipe\\openssh-ssh-agent"`
  - mac/Linux: `"agent": true` → 환경변수 `SSH_AUTH_SOCK` 사용(또는 소켓 경로 직접 지정).

## 4. 저장 시 업로드 방식 (`uploadMode`)

| 값 | 동작 |
|---|---|
| `"auto"` | 저장하면 **바로 업로드** |
| `"confirm"` | 저장 시 **확인 후 업로드** |
| `"manual"` | 저장해도 **안 올라감** (수동 업로드만) |

우선순위: 서버 `uploadMode` → 워크스페이스 설정(`uploadOnSave`/`confirmUpload`) → 기본 `auto`. 지금 보는 파일의 방식은 우측 하단 상태바에 표시됩니다.

## 5. 안전장치 — 충돌 방지 · 최신 갱신

다운로드 시점의 원격 상태(수정시각·크기)를 기록해 비교합니다.

- **덮어쓰기 사고 방지**: 업로드 직전 원격을 확인해, 받은 뒤 남이 수정했으면 경고 + **원격↔로컬 diff**. (`idcDeploy.conflictCheck`)
- **오래된 로컬 갱신**: 파일을 열거나 전환할 때 원격이 더 최신이면 **다시 받기** 안내. `idcDeploy.autoPull`을 켜면 로컬 변경이 없을 때 자동 갱신. 수동은 **"IDC: 현재 파일 원격 최신 변경 받기"**.

## 6. 열기 · 다운로드

- **미리보기**: 트리에서 파일 클릭(읽기전용, 로컬에 안 씀). 이미지 등은 다운로드 안내.
- **단일 다운로드**: 미리보기 상단 버튼 또는 우클릭 → 로컬 저장 + 편집.
- **폴더 전체**: 폴더 우클릭/인라인 버튼 → 하위 전체 재귀 다운로드(진행률·취소, ignore 제외).
- **서버 전체**: `Cmd/Ctrl+Shift+P` → **"IDC: 접속된 서버 전체 로컬로 다운로드"**.
- **경로 복사 / 경로 패널**: 트리 우클릭 "경로 복사", 상단 "경로 패널 열기(우측)".

## 7. 제외 (ignore)

트리 표시·업로드·다운로드에서 제외됩니다. 세 곳이 합쳐집니다:

1. **기본**(항상): `node_modules`, `.git`, `.svn`, `.hg`, `.DS_Store`, `Thumbs.db`, `.vscode`, `*.log`
2. **워크스페이스 설정** `idcDeploy.ignore`
3. **서버별** `ignore` (설정 파일의 각 서버 객체 안)

패턴: `node_modules`(어느 깊이든), `*.bak`(어느 위치든), `logs/**`(remotePath 기준 하위 전체). 제외된 폴더 **안의 파일**도 함께 제외됩니다.

> **제외 항목 선택 (창)**: 트리 상단 아이콘 또는 `IDC: 제외 항목 선택 (창)` → 모달에서 실제 서버 디렉터리를 체크박스로 골라 저장하면 그 항목이 활성 서버 `ignore`에 자동 반영됩니다.

## 8. 명령 목록

| 명령 | 설명 |
|------|------|
| IDC: Help | 사용법 열기 |
| IDC: 설정 파일 생성 | `.vscode/idc-deploy.json` 스캐폴드 |
| IDC: 서버 선택 | 활성 서버 전환 |
| IDC: 현재 파일 업로드 | 활성 에디터 파일 수동 업로드 |
| IDC: 접속된 서버 전체 로컬로 다운로드 | 서버 remotePath 전체 병렬 다운로드 |
| IDC: 현재 파일 원격 최신 변경 받기 | 활성 파일 최신 여부 확인·갱신 |
| IDC: 현재 파일 원격과 비교 | 로컬 ↔ 원격 diff |
| IDC: 제외 항목 선택 (창) | 모달에서 제외 항목 체크 → 서버 ignore 반영 |
| IDC: 활동 로그 보기 | 탐색·다운로드·업로드 로그(출력 패널) |
| IDC: 원격 새로고침 / 재접속 | 트리 갱신 / 연결 재설정 |
| IDC: 비밀번호/키 설정 | 활성 서버 비밀번호 재설정 |
| IDC: 확장 업데이트 확인 | 수동 업데이트 확인 |

> 트리 전용(우클릭·인라인): 미리보기, 로컬로 다운로드, **폴더/파일 생성**, **원격에서 삭제**, 폴더 전체 다운로드, 경로 복사 — 팔레트에는 숨김.
> 로컬 탐색기 우클릭: **IDC: 원격으로 업로드**(이미지·exe 등 바이너리·폴더 재귀). 폴더·다중 파일은 `uploadConcurrency` 개수만큼 **동시 전송**.

## 9. 설정 항목

| 설정 | 기본값 | 설명 |
|------|--------|------|
| `idcDeploy.uploadOnSave` | `true` | (레거시) 저장 시 자동 업로드 — `uploadMode` 우선 |
| `idcDeploy.confirmUpload` | `false` | (레거시) 업로드 전 확인창 — `uploadMode` 우선 |
| `idcDeploy.ignore` | `[]` | 모든 서버 공통 제외 패턴 |
| `idcDeploy.conflictCheck` | `true` | 업로드 전 원격 변경 확인(덮어쓰기 방지) |
| `idcDeploy.checkRemoteOnOpen` | `true` | 파일 열 때 원격 최신 여부 확인 |
| `idcDeploy.autoPull` | `false` | 원격이 최신이고 로컬 변경 없으면 자동 재다운로드 |
| `idcDeploy.downloadConcurrency` | `4` | 폴더/서버 전체 다운로드 동시 개수(전용 연결 수) |
| `idcDeploy.uploadConcurrency` | `4` | 폴더/다중 파일 업로드 동시 개수(전용 연결 수) |
| `idcDeploy.updateUrl` | `""` | 자동 업데이트용 latest.json URL |

> `conflictCheck`·`checkRemoteOnOpen`·`autoPull`은 `idc-deploy.json`의 서버별 값으로 덮어쓸 수 있습니다.

## 10. 패키징 · 배포

```bash
npm run package     # → idc-deploy-<버전>.vsix
```
- 설치: VSCode → Extensions → `...` → **Install from VSIX**, 또는
  `code --install-extension idc-deploy-1.0.1.vsix`

### 자동 업데이트

확장은 시작 시 `idcDeploy.updateUrl`(JSON)을 조회해 새 버전이면 알림 → 원클릭 설치합니다.

1. **`latest.json`** 을 접근 가능한 URL(자체 서버, GitHub Release 등)에 둠:
   ```json
   { "version": "1.0.1", "url": "https://example.com/ext/idc-deploy-1.0.1.vsix", "notes": "변경 요약" }
   ```
2. 해당 `url` 위치에 새 `.vsix` 업로드.
3. 사용자 `settings.json`에 `{ "idcDeploy.updateUrl": "https://example.com/ext/latest.json" }` (또는 `package.json` 기본값에 심어 배포).

새 버전 릴리스: `package.json` version 올림 → `npm run package` → vsix + latest.json 업로드.

## 11. 문서

- **확장 내부**: `IDC: Help`(웹뷰) — `media/help.html`
- **사이드탭**: IDC 탭 하단 "사용법 · 바로가기" 패널 — 주요 명령 버튼
- **웹사이트**: `docs/help.html` — 사이드바 목차 + 라이트/다크 토글

## 12. 코드 구조

```
src/
├── extension.ts          진입점 (명령·상태바·이벤트)
├── config/               config.ts(설정 로드/uploadMode), ignore.ts
├── connection/           types·sftp·ftp·index·manager(연결 풀)·secrets
├── remote/               session·explorer(트리)·content(미리보기)·sync(업로드/충돌)·state·pull(최신)
└── ui/                   pathPanel·decorations·helpView·helpPanel·updater
```

## 13. 라이선스

[MIT](LICENSE) © lhs-devloper
