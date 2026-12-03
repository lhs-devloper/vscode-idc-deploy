import * as crypto from "crypto";
import * as vscode from "vscode";

interface QuickAction {
  cmd: string;
  icon: string;
  label: string;
}

const ACTIONS: QuickAction[] = [
  { cmd: "idcDeploy.initConfig", icon: "📄", label: "설정 파일 생성" },
  { cmd: "idcDeploy.selectServer", icon: "🖥", label: "서버 선택" },
  { cmd: "idcDeploy.downloadServer", icon: "⬇", label: "서버 전체 받기" },
  { cmd: "idcDeploy.reconnect", icon: "↻", label: "재접속" },
  { cmd: "idcDeploy.help", icon: "❓", label: "전체 사용법" },
];

/**
 * IDC 사이드탭 안에 표시되는 "사용법 · 바로가기" 패널.
 * VSCode 테마 변수를 사용해 라이트/다크에 자동 대응한다.
 */
export class HelpViewProvider implements vscode.WebviewViewProvider {
  resolveWebviewView(view: vscode.WebviewView): void {
    view.webview.options = { enableScripts: true };
    view.webview.html = this.html();
    view.webview.onDidReceiveMessage((msg) => {
      if (msg?.command && typeof msg.command === "string") {
        void vscode.commands.executeCommand(msg.command);
      }
    });
  }

  private html(): string {
    const nonce = crypto.randomBytes(16).toString("hex");
    const buttons = ACTIONS.map(
      (a) =>
        `<button class="act" data-cmd="${a.cmd}"><span class="ic">${a.icon}</span>${a.label}</button>`
    ).join("");

    return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground);
         padding: 10px 12px 16px; font-size: 12.5px; }
  h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .04em;
       color: var(--vscode-descriptionForeground); margin: 4px 0 8px; }
  ol { padding-left: 18px; margin: 0 0 14px; }
  li { margin: 3px 0; line-height: 1.5; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  button.act {
    display: flex; align-items: center; gap: 6px; text-align: left;
    font-family: inherit; font-size: 12px; cursor: pointer;
    padding: 7px 9px; border: 1px solid var(--vscode-widget-border, transparent);
    border-radius: 6px;
    background: var(--vscode-button-secondaryBackground, rgba(128,128,128,.12));
    color: var(--vscode-button-secondaryForeground, var(--vscode-foreground));
  }
  button.act:hover { background: var(--vscode-button-hoverBackground); }
  .ic { font-size: 14px; line-height: 1; }
  .hint { margin-top: 14px; color: var(--vscode-descriptionForeground);
          font-size: 11.5px; line-height: 1.6; }
  code { background: var(--vscode-textBlockQuote-background); padding: 0 4px;
         border-radius: 3px; font-family: var(--vscode-editor-font-family, monospace); }
</style>
</head>
<body>
  <h3>빠른 시작</h3>
  <ol>
    <li>설정 만들기 → 서버 정보 입력</li>
    <li>서버 선택 (위 트리 상단)</li>
    <li>파일 클릭 = 미리보기 → <b>로컬로 다운로드</b> → 수정·저장</li>
  </ol>

  <h3>바로가기</h3>
  <div class="grid">${buttons}</div>

  <div class="hint">
    저장 시 업로드 방식은 <code>uploadMode</code>(auto/confirm/manual)로 정합니다.<br/>
    자세한 내용은 <b>❓ 전체 사용법</b>을 눌러 확인하세요.
  </div>

<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  document.querySelectorAll('.act').forEach(function (b) {
    b.addEventListener('click', function () {
      vscode.postMessage({ command: b.getAttribute('data-cmd') });
    });
  });
</script>
</body>
</html>`;
  }
}
