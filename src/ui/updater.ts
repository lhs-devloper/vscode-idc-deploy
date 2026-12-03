import * as vscode from "vscode";

interface LatestInfo {
  version: string;
  /** .vsix 다운로드 URL (사내 파일서버 또는 GitHub Release 자산) */
  url: string;
  notes?: string;
}

/** "1.2.3" 비교. a가 b보다 크면 1, 작으면 -1, 같으면 0 */
function compareSemver(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) > (pb[i] ?? 0)) return 1;
    if ((pa[i] ?? 0) < (pb[i] ?? 0)) return -1;
  }
  return 0;
}

/**
 * 설정된 updateUrl(JSON)을 조회해 새 버전이 있으면 알림 후 설치한다.
 * updateUrl 예시 응답: { "version": "0.0.2", "url": ".../idc-deploy-0.0.2.vsix" }
 */
export async function checkForUpdate(
  ctx: vscode.ExtensionContext,
  output: vscode.OutputChannel,
  opts: { silent: boolean }
): Promise<void> {
  const url = vscode.workspace.getConfiguration("idcDeploy").get<string>("updateUrl", "");
  if (!url) {
    if (!opts.silent) {
      vscode.window.showInformationMessage(
        "자동 업데이트 URL(idcDeploy.updateUrl)이 설정되지 않았습니다."
      );
    }
    return;
  }

  const current = ctx.extension.packageJSON.version as string;
  let latest: LatestInfo;
  try {
    const res = await fetch(url, { headers: { "cache-control": "no-cache" } });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    latest = (await res.json()) as LatestInfo;
  } catch (e) {
    output.appendLine(`[업데이트 확인 실패] ${(e as Error).message}`);
    if (!opts.silent) {
      vscode.window.showErrorMessage(`업데이트 확인 실패: ${(e as Error).message}`);
    }
    return;
  }

  if (compareSemver(latest.version, current) <= 0) {
    if (!opts.silent) {
      vscode.window.showInformationMessage(`이미 최신 버전입니다 (v${current}).`);
    }
    return;
  }

  const choice = await vscode.window.showInformationMessage(
    `IDC Deploy 새 버전 v${latest.version} 이 있습니다 (현재 v${current}).${latest.notes ? "\n" + latest.notes : ""}`,
    "지금 설치",
    "나중에"
  );
  if (choice !== "지금 설치") {
    return;
  }

  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `v${latest.version} 다운로드 중...` },
    async () => {
      const res = await fetch(latest.url);
      if (!res.ok) {
        throw new Error(`vsix 다운로드 실패: HTTP ${res.status}`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      const vsixUri = vscode.Uri.joinPath(
        ctx.globalStorageUri,
        `idc-deploy-${latest.version}.vsix`
      );
      await vscode.workspace.fs.createDirectory(ctx.globalStorageUri);
      await vscode.workspace.fs.writeFile(vsixUri, buf);
      await vscode.commands.executeCommand("workbench.extensions.installExtension", vsixUri);
    }
  );

  const reload = await vscode.window.showInformationMessage(
    `v${latest.version} 설치 완료. 적용하려면 창을 다시 로드하세요.`,
    "다시 로드"
  );
  if (reload === "다시 로드") {
    await vscode.commands.executeCommand("workbench.action.reloadWindow");
  }
}
