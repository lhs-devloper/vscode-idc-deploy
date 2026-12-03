import * as vscode from "vscode";
import { PREVIEW_SCHEME } from "../remote/content";

/**
 * IDC 원격 미리보기 문서에 탭/탐색기 라벨 뱃지와 색을 입혀
 * 로컬 파일과 시각적으로 확실히 구분한다.
 */
export class IdcDecorationProvider implements vscode.FileDecorationProvider {
  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (uri.scheme === PREVIEW_SCHEME) {
      return {
        badge: "☁",
        tooltip: "IDC 원격 미리보기 (읽기전용)",
        color: new vscode.ThemeColor("idcDeploy.remoteForeground"),
      };
    }
    return undefined;
  }
}
