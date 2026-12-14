export interface GoogleConnectPromptProps {
  onConnect: () => unknown;
  busy?: boolean;
  error?: string | null;
}

/**
 * 尚未連線 Google 時的共用提示。
 * （2026-12-13 使用者決定：所有 APP 統一使用置中的 Google 連線畫面與文字。）
 */
export function GoogleConnectPrompt({ onConnect, busy = false, error }: GoogleConnectPromptProps) {
  return (
    <section className="google-connect" aria-labelledby="google-connect-title">
      <h2 id="google-connect-title">連線 Google 試算表</h2>
      <p>資料會儲存在你的 Google 試算表，請先連線。</p>
      <button type="button" className="primary big" disabled={busy} onClick={() => void onConnect()}>
        連線 Google
      </button>
      {error && <p className="error-text" role="alert">{error}</p>}
      <p className="muted small">APP 只能存取由自己建立的試算表。</p>
    </section>
  );
}
