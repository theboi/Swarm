import { useEffect, useId, useState } from "react";
import { EdenButton } from "@/components/primitives/EdenButton/EdenButton";
import { EdenIcon } from "@/components/primitives/EdenIcon/EdenIcon";
import { supportsInteractiveLogin, type AccountSnapshot } from "../../../../shared/contracts.js";
import { useEdenModal } from "@/components/overlay/EdenOverlayProvider/useEdenModal";
import type { ProfileLoginResponse } from "../../../api.js";
import { ProfileLoginDialog } from "../../../components/ProfileLoginDialog.js";
import type { ChatsApi } from "../types.js";
import { AccountUsageBar } from "../../../components/AccountSummaryPanel.js";
import { RateLimitBar } from "../../../components/RateLimitBar.js";
import { remainingPercent } from "../../../usage.js";
import styles from "./styles.module.scss";

export function ChatAccountUsage({ account, api, onRefresh }: {
  account: AccountSnapshot;
  api: Pick<ChatsApi, "startAccountLogin" | "cancelAccountLogin" | "logoutAccount">;
  onRefresh: () => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const [challenge, setChallenge] = useState<ProfileLoginResponse | null>(null);
  const [pending, setPending] = useState(false);
  const [dialogPending, setDialogPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signedIn = account.authentication === "authenticated";
  useEffect(() => { if (signedIn) setChallenge(null); }, [signedIn]);
  const authAction = async () => {
    if (!supportsInteractiveLogin(account.id)) return;
    setPending(true);
    setError(null);
    try {
      if (signedIn && api.logoutAccount) {
        const result = await api.logoutAccount(account.id);
        if ("error" in result && result.error) { setError(result.error.message); return; }
        await onRefresh();
      } else if (api.startAccountLogin) {
        const result = await api.startAccountLogin(account.id, "device_code");
        if ("error" in result && result.error) { setError(result.error.message); return; }
        setChallenge(result.data);
      }
    } catch { setError(signedIn ? "Unable to sign out." : "Unable to start sign-in."); }
    finally { setPending(false); }
  };
  const loginModal = useEdenModal({
    title: `Sign in to ${account.id}`,
    open: challenge !== null && !signedIn,
    dismissible: !dialogPending,
    onClose: () => {
      if (challenge) void api.cancelAccountLogin?.(challenge.accountId).catch(() => undefined);
      setChallenge(null);
    },
    content: challenge && api.startAccountLogin && api.cancelAccountLogin ? <ProfileLoginDialog accountId={challenge.accountId} challenge={challenge} onStart={api.startAccountLogin} onCancel={api.cancelAccountLogin} onClose={() => setChallenge(null)} onPendingChange={setDialogPending} /> : null,
  });
  const fiveHour = account.rateLimits.find(window => /five|primary/i.test(window.label) || /five|primary/i.test(window.id));
  const weekly = account.rateLimits.find(window => /week|secondary/i.test(window.label) || /week|secondary/i.test(window.id));
  return <footer className={`thread-picker__usage ${styles.footer}`}>
    <EdenButton density="superCompact" appearance="borderless" isFloating={false} className={styles.toggle} aria-label={`Usage limits for ${account.id}`} aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(value => !value)}>
      <span className={styles.summary}>{expanded ? account.id : <AccountUsageBar account={account} showLabels />}</span>
      <EdenIcon name={expanded ? "chevronDown" : "chevronUp"} size={16} aria-hidden="true" />
    </EdenButton>
    {expanded ? <div id={id} className={styles.details}>
      <RateLimitBar density="compact" label="Five-hour" window={fiveHour} forceEmpty={remainingPercent(weekly) === 0} />
      <RateLimitBar density="compact" label="Weekly" window={weekly} />
      {supportsInteractiveLogin(account.id) && (signedIn ? api.logoutAccount : api.startAccountLogin && api.cancelAccountLogin) ? <div>
        <EdenButton type="button" density="superCompact" appearance={signedIn ? "secondary" : "primary"} isFloating={false} disabled={pending} onClick={() => void authAction()}>{signedIn ? "Sign out" : "Sign in"}</EdenButton>
        {error ? <p role="alert">{error}</p> : null}
      </div> : null}
    </div> : null}
    {loginModal.modal}
  </footer>;
}
