import * as vscode from "vscode";

/**
 * 사용법 HTML(media/help.html)을 VSCode 테마에 맞춰 Webview로 표시한다.
 * 단일 패널만 유지하며, 다시 호출하면 기존 패널을 앞으로 가져온다.
 */
export class HelpPanel {
  private panel?: vscode.WebviewPanel;

  constructor(private readonly extensionUri: vscode.Uri) {}

  async show(): Promise<void> {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Active);
      return;
    }
    this.panel = vscode.window.createWebviewPanel(
      "idcDeployHelp",
      "IDC 사용법",
      vscode.ViewColumn.Active,
      {
        enableScripts: false,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "media")],
      }
    );
    this.panel.iconPath = new vscode.ThemeIcon("question");
    this.panel.onDidDispose(() => (this.panel = undefined));

    const fileUri = vscode.Uri.joinPath(this.extensionUri, "media", "help.html");
    const bytes = await vscode.workspace.fs.readFile(fileUri);
    this.panel.webview.html = Buffer.from(bytes).toString("utf8");
  }
}
