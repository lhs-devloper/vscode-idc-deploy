import * as vscode from "vscode";
import {
  configUri,
  initConfig,
  resolveAutoPull,
  resolveCheckRemoteOnOpen,
  resolveUploadMode,
} from "./config/config";
import { isIgnored, resolveIgnore } from "./config/ignore";
import { RemoteEntry } from "./connection/index";
import { ConnectionManager } from "./connection/manager";
import { setPassword } from "./connection/secrets";
import { parsePreviewUri, PREVIEW_SCHEME, RemoteContentProvider } from "./remote/content";
import {
  createRemoteFile,
  createRemoteFolder,
  deleteRemoteNode,
  downloadFolder,
  downloadRemoteFile,
  previewRemoteFile,
  RemoteExplorerProvider,
  RemoteNode,
} from "./remote/explorer";
import { normalizeRemoteDir, remoteToRel, Session, toRemotePath } from "./remote/session";
import { registerUploadOnSave, uploadFile, uploadLocalPath, UploadConflictError } from "./remote/sync";
import { RemoteStateStore } from "./remote/state";
import { checkStale, diffWithRemote } from "./remote/pull";
import { IgnorePanel } from "./ui/ignorePanel";
import { IdcDecorationProvider } from "./ui/decorations";
import { HelpPanel } from "./ui/helpPanel";
import { HelpViewProvider } from "./ui/helpView";
import { PathPanel } from "./ui/pathPanel";
import { checkForUpdate } from "./ui/updater";

let connections: ConnectionManager | undefined;

export function activate(ctx: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel("IDC Deploy");
  ctx.subscriptions.push(output);

  const session = new Session(ctx);
  connections = new ConnectionManager(ctx.secrets);
  const state = new RemoteStateStore(ctx.workspaceState);

  // 상태바: 활성 서버 + 연결 상태 표시, 클릭 시 서버 전환
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.command = "idcDeploy.selectServer";
  ctx.subscriptions.push(statusBar);

  const refreshStatusBar = async () => {
    const s = await session.getActiveServer();
    if (!s) {
      statusBar.text = "$(server) IDC: 미설정";
      statusBar.tooltip = "클릭하여 설정/서버 선택";
      statusBar.show();
      return;
    }
    const state = connections!.state(s);
    const icon =
      state === "connected" ? "$(pass-filled)" : state === "connecting" ? "$(sync~spin)" : "$(circle-outline)";
    statusBar.text = `$(server) IDC: ${s.name} ${icon}`;
    statusBar.tooltip = `${s.protocol}://${s.username}@${s.host}${s.remotePath}\n연결 상태: ${state}\n클릭하여 서버 선택`;
    statusBar.show();
  };
  session.onDidChange(refreshStatusBar);
  connections.onStateChange(() => void refreshStatusBar());
  void refreshStatusBar();

  // 원격 탐색기 (선택 이벤트를 받기 위해 createTreeView 사용)
  const remoteProvider = new RemoteExplorerProvider(connections, session, output);
  const treeView = vscode.window.createTreeView("idcDeployRemote", {
    treeDataProvider: remoteProvider,
  });
  ctx.subscriptions.push(treeView);

  // 원격 파일 읽기전용 미리보기 프로바이더 (로컬에 쓰지 않음)
  const contentProvider = new RemoteContentProvider(connections, session);
  ctx.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(PREVIEW_SCHEME, contentProvider)
  );

  // 원격 미리보기 파일에 뱃지/색 (로컬과 구분)
  ctx.subscriptions.push(
    vscode.window.registerFileDecorationProvider(new IdcDecorationProvider())
  );

  // 활성 에디터가 IDC 원격/업로드 대상인지 우측 하단에 표시
  const editorStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  ctx.subscriptions.push(editorStatus);
  const updateEditorStatus = async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      editorStatus.hide();
      return;
    }
    const uri = editor.document.uri;
    if (uri.scheme === PREVIEW_SCHEME) {
      const { serverName } = parsePreviewUri(uri);
      editorStatus.text = `$(cloud) IDC 원격 · 읽기전용`;
      editorStatus.tooltip = `${serverName || "IDC"} 원격 파일 미리보기입니다. 편집하려면 "로컬로 다운로드" 하세요.`;
      editorStatus.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
      editorStatus.show();
      return;
    }
    // 로컬 파일의 업로드 방식 표시
    const server = await session.getActiveServer();
    if (server && uri.scheme === "file") {
      const remotePath = toRemotePath(uri, server);
      if (remotePath && !isIgnored(remoteToRel(remotePath, server), resolveIgnore(server))) {
        const mode = resolveUploadMode(server);
        if (mode === "manual") {
          editorStatus.text = `$(cloud) IDC 수동 · ${server.name}`;
          editorStatus.tooltip = `${server.name}: 저장해도 자동 업로드되지 않습니다. "IDC: 현재 파일 업로드"로 수동 업로드하세요.`;
        } else if (mode === "confirm") {
          editorStatus.text = `$(cloud-upload) IDC 저장 시 확인 · ${server.name}`;
          editorStatus.tooltip = `${server.name} (${remotePath}): 저장 시 확인 후 업로드됩니다.`;
        } else {
          editorStatus.text = `$(cloud-upload) IDC 저장 시 업로드 · ${server.name}`;
          editorStatus.tooltip = `${server.name} (${remotePath}): 저장하면 바로 업로드됩니다.`;
        }
        editorStatus.backgroundColor = undefined;
        editorStatus.show();
        return;
      }
    }
    editorStatus.hide();
  };
  ctx.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(() => void updateEditorStatus())
  );
  session.onDidChange(() => void updateEditorStatus());
  void updateEditorStatus();

  // 사용법 HTML 패널 (에디터 탭)
  const helpPanel = new HelpPanel(ctx.extensionUri);

  // 제외 항목 선택 웹뷰 (체크박스 UI)
  const ignorePanel = new IgnorePanel(connections, session, () => remoteProvider.refresh());

  // 사이드탭 내 사용법·바로가기 웹뷰 뷰
  ctx.subscriptions.push(
    vscode.window.registerWebviewViewProvider("idcDeployHelp", new HelpViewProvider())
  );

  // 우측 경로 패널: 트리 선택이 바뀌면 열려 있을 때 갱신
  const pathPanel = new PathPanel();
  ctx.subscriptions.push(
    treeView.onDidChangeSelection((e) => {
      const node = e.selection[0];
      if (node) {
        pathPanel.update({ remotePath: node.remotePath, isDirectory: node.entry.isDirectory });
      }
    })
  );

  // 저장 시 자동 업로드
  registerUploadOnSave(ctx, session, connections, state, output);

  // 파일을 열거나 활성화할 때 원격이 더 최신인지 확인 (오래된 로컬 갱신)
  // 켜기/끄기·자동여부는 서버별 설정을 우선 적용한다.
  const runStaleCheck = async (doc: vscode.TextDocument | undefined) => {
    if (!doc || doc.uri.scheme !== "file") {
      return;
    }
    const server = await session.getActiveServer();
    if (!server || !resolveCheckRemoteOnOpen(server)) {
      return;
    }
    await checkStale(connections!, session, state, doc, { auto: resolveAutoPull(server) });
  };
  ctx.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((e) => void runStaleCheck(e?.document))
  );

  // 설정 파일이 저장되면 서버 목록/트리 갱신
  ctx.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((doc) => {
      const saved = doc.uri.toString();
      if (saved === configUri()?.toString()) {
        void refreshStatusBar();
        remoteProvider.refresh();
      }
    })
  );

  // 활성 서버 자동 선접속 → 사이드탭이 즉시 뜨도록
  void (async () => {
    const s = await session.getActiveServer();
    if (s) {
      await connections!.warmUp(s);
      remoteProvider.refresh();
    }
  })();

  ctx.subscriptions.push(
    vscode.commands.registerCommand("idcDeploy.initConfig", async () => {
      try {
        const created = await initConfig();
        if (created) {
          // 첫 설정 생성 시 사용법을 함께 띄운다
          await vscode.commands.executeCommand("idcDeploy.help");
        }
      } catch (e) {
        vscode.window.showErrorMessage((e as Error).message);
      }
    }),

    vscode.commands.registerCommand("idcDeploy.selectServer", async () => {
      try {
        const s = await session.pickServer();
        if (s) {
          await connections!.warmUp(s);
        }
        remoteProvider.refresh();
      } catch (e) {
        vscode.window.showErrorMessage((e as Error).message);
      }
    }),

    vscode.commands.registerCommand("idcDeploy.uploadActiveFile", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        return;
      }
      const server = await session.getActiveServer();
      if (!server) {
        vscode.window.showErrorMessage("활성 서버가 없습니다. 먼저 설정 파일을 만드세요.");
        return;
      }
      try {
        await uploadFile(connections!, server, editor.document.uri, state);
        vscode.window.setStatusBarMessage(`$(cloud-upload) ${server.name} 업로드 완료`, 3000);
      } catch (e) {
        if (e instanceof UploadConflictError) {
          const choice = await vscode.window.showWarningMessage(
            `⚠ 업로드 충돌: 원격이 그 사이 변경되었습니다.\n${e.remotePath}`,
            { modal: true },
            "덮어쓰기"
          );
          if (choice === "덮어쓰기") {
            await uploadFile(connections!, server, editor.document.uri, state, { force: true });
            vscode.window.setStatusBarMessage(`$(cloud-upload) ${server.name} 업로드 완료`, 3000);
          }
          return;
        }
        vscode.window.showErrorMessage(`업로드 실패: ${(e as Error).message}`);
      }
    }),

    vscode.commands.registerCommand("idcDeploy.uploadRemoteNode", async () => {
      const editor = vscode.window.activeTextEditor;
      if (editor) {
        void vscode.commands.executeCommand("idcDeploy.uploadActiveFile");
      } else {
        vscode.window.showInformationMessage(
          "업로드할 파일을 에디터에서 먼저 여세요. (원격에서 열기 → 수정 → 저장이 자동 업로드됩니다)"
        );
      }
    }),

    vscode.commands.registerCommand("idcDeploy.previewRemoteFile", async (node: RemoteNode) => {
      try {
        await previewRemoteFile(connections!, session, node, state, output);
      } catch (e) {
        vscode.window.showErrorMessage(`미리보기 실패: ${(e as Error).message}`);
      }
    }),

    vscode.commands.registerCommand("idcDeploy.downloadRemoteFile", async (arg?: RemoteNode | vscode.Uri) => {
      try {
        // 트리에서 호출되면 node, 미리보기 에디터에서 호출되면 활성 문서 URI로부터 복원.
        // editor/title 메뉴는 인자로 문서 URI를 넘기므로 Uri 도 처리한다.
        let node = arg instanceof RemoteNode ? arg : undefined;
        if (!node) {
          const uri = arg instanceof vscode.Uri ? arg : vscode.window.activeTextEditor?.document.uri;
          if (uri?.scheme === PREVIEW_SCHEME) {
            const { remotePath } = parsePreviewUri(uri);
            const name = remotePath.split("/").pop() ?? remotePath;
            const entry: RemoteEntry = { name, isDirectory: false, size: 0, mtime: 0 };
            node = new RemoteNode(entry, remotePath);
          } else {
            node = treeView.selection[0];
          }
        }
        if (!node) {
          vscode.window.showInformationMessage("다운로드할 파일을 IDC 트리에서 선택하거나 미리보기에서 실행하세요.");
          return;
        }
        await downloadRemoteFile(connections!, session, node, state, output);
      } catch (e) {
        vscode.window.showErrorMessage(`다운로드 실패: ${(e as Error).message}`);
      }
    }),

    vscode.commands.registerCommand("idcDeploy.downloadFolder", async (node?: RemoteNode) => {
      const server = await session.getActiveServer();
      if (!server) {
        vscode.window.showErrorMessage("활성 서버가 없습니다.");
        return;
      }
      const dir = node ? node.remotePath : normalizeRemoteDir(server.remotePath);
      const label = node ? node.entry.name : `${server.name} (전체)`;
      try {
        await downloadFolder(connections!, session, dir, label, state, output);
      } catch (e) {
        vscode.window.showErrorMessage(`폴더 다운로드 실패: ${(e as Error).message}`);
      }
    }),

    vscode.commands.registerCommand("idcDeploy.downloadServer", async () => {
      const server = await session.getActiveServer();
      if (!server) {
        vscode.window.showErrorMessage("접속된(활성) 서버가 없습니다. 먼저 IDC 서버를 선택하세요.");
        return;
      }
      const dir = normalizeRemoteDir(server.remotePath);
      try {
        await downloadFolder(connections!, session, dir, `${server.name} (서버 전체)`, state, output);
      } catch (e) {
        vscode.window.showErrorMessage(`서버 다운로드 실패: ${(e as Error).message}`);
      }
    }),

    vscode.commands.registerCommand("idcDeploy.pullActive", async () => {
      const doc = vscode.window.activeTextEditor?.document;
      if (!doc) {
        return;
      }
      await checkStale(connections!, session, state, doc, { auto: false, notifyIfCurrent: true });
    }),

    vscode.commands.registerCommand("idcDeploy.diffWithRemote", async () => {
      const doc = vscode.window.activeTextEditor?.document;
      if (!doc) {
        return;
      }
      await diffWithRemote(connections!, session, doc);
    }),

    vscode.commands.registerCommand(
      "idcDeploy.uploadPath",
      async (uri?: vscode.Uri, uris?: vscode.Uri[]) => {
        // 탐색기 다중 선택 시 uris 배열, 아니면 단일 uri, 둘 다 없으면 활성 문서
        const targets = uris && uris.length ? uris : uri ? [uri] : [];
        if (targets.length === 0) {
          const active = vscode.window.activeTextEditor?.document.uri;
          if (active?.scheme === "file") {
            targets.push(active);
          }
        }
        if (targets.length === 0) {
          vscode.window.showInformationMessage("업로드할 파일/폴더를 탐색기에서 선택하세요.");
          return;
        }
        for (const t of targets) {
          await uploadLocalPath(connections!, session, state, t, output);
        }
      }
    ),

    vscode.commands.registerCommand("idcDeploy.createFolder", async (node?: RemoteNode) => {
      const server = await session.getActiveServer();
      if (!server) {
        vscode.window.showErrorMessage("활성 서버가 없습니다.");
        return;
      }
      // 폴더 노드면 그 안에, 파일 노드면 그 상위, 없으면 서버 루트에 생성
      let parentDir: string;
      if (node) {
        parentDir = node.entry.isDirectory
          ? node.remotePath
          : node.remotePath.slice(0, node.remotePath.lastIndexOf("/")) || "/";
      } else {
        parentDir = normalizeRemoteDir(server.remotePath);
      }
      const created = await createRemoteFolder(connections!, session, parentDir);
      if (created) {
        remoteProvider.refresh();
      }
    }),

    vscode.commands.registerCommand("idcDeploy.createFile", async (node?: RemoteNode) => {
      const server = await session.getActiveServer();
      if (!server) {
        vscode.window.showErrorMessage("활성 서버가 없습니다.");
        return;
      }
      let parentDir: string;
      if (node) {
        parentDir = node.entry.isDirectory
          ? node.remotePath
          : node.remotePath.slice(0, node.remotePath.lastIndexOf("/")) || "/";
      } else {
        parentDir = normalizeRemoteDir(server.remotePath);
      }
      const created = await createRemoteFile(connections!, session, parentDir);
      if (created) {
        remoteProvider.refresh();
      }
    }),

    vscode.commands.registerCommand("idcDeploy.deleteRemote", async (node?: RemoteNode) => {
      const target = node ?? treeView.selection[0];
      if (!target) {
        vscode.window.showInformationMessage("삭제할 항목을 IDC 트리에서 선택하세요.");
        return;
      }
      const deleted = await deleteRemoteNode(connections!, session, state, target);
      if (deleted) {
        remoteProvider.refresh();
      }
    }),

    vscode.commands.registerCommand("idcDeploy.selectExclusions", async () => {
      await ignorePanel.show();
    }),

    vscode.commands.registerCommand("idcDeploy.refreshRemote", () => {
      remoteProvider.refresh();
    }),

    vscode.commands.registerCommand("idcDeploy.showLog", () => {
      output.show(true);
    }),

    vscode.commands.registerCommand("idcDeploy.copyRemotePath", async (node?: RemoteNode) => {
      const target = node ?? treeView.selection[0];
      if (!target) {
        return;
      }
      await vscode.env.clipboard.writeText(target.remotePath);
      vscode.window.setStatusBarMessage(`$(copy) 경로 복사됨: ${target.remotePath}`, 2500);
    }),

    vscode.commands.registerCommand("idcDeploy.showPathView", () => {
      const node = treeView.selection[0];
      pathPanel.show(
        node ? { remotePath: node.remotePath, isDirectory: node.entry.isDirectory } : undefined
      );
    }),

    vscode.commands.registerCommand("idcDeploy.reconnect", async () => {
      const server = await session.getActiveServer();
      if (!server) {
        return;
      }
      connections!.invalidate(server);
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Window, title: `IDC 재접속: ${server.name}` },
        async () => {
          await connections!.warmUp(server);
        }
      );
      remoteProvider.refresh();
    }),

    vscode.commands.registerCommand("idcDeploy.setPassword", async () => {
      const server = await session.getActiveServer();
      if (!server) {
        vscode.window.showErrorMessage("활성 서버가 없습니다.");
        return;
      }
      const pw = await vscode.window.showInputBox({
        title: `${server.name} 비밀번호 설정`,
        password: true,
        ignoreFocusOut: true,
        prompt: `${server.username}@${server.host}`,
      });
      if (pw !== undefined) {
        await setPassword(ctx.secrets, server, pw);
        // 기존 연결은 이전 자격증명일 수 있으니 폐기
        connections!.invalidate(server);
        vscode.window.showInformationMessage(`${server.name} 비밀번호가 저장되었습니다.`);
      }
    }),

    vscode.commands.registerCommand("idcDeploy.checkUpdate", async () => {
      await checkForUpdate(ctx, output, { silent: false });
    }),

    vscode.commands.registerCommand("idcDeploy.help", async () => {
      await helpPanel.show();
    })
  );

  // 시작 시 조용히 업데이트 확인
  void checkForUpdate(ctx, output, { silent: true });
}

export function deactivate(): Thenable<void> | undefined {
  return connections?.disposeAll();
}
