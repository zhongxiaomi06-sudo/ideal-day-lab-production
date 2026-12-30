import { useLayoutEffect } from 'react';
import { EazoProvider, useEazo } from '@eazo/sdk/react';
import { auth } from '@eazo/sdk';
import { useI18n } from './i18n';

export type Account = { id: string; label: string };
type Props = { onChange: (account: Account | null) => void };

function Session({ onChange }: Props) {
  const { t } = useI18n();
  const user = useEazo(state => state.auth.user);
  const loading = useEazo(state => state.auth.loading);
  const identity = user as { id?: string; userId?: string } | null;
  const id = identity?.id || identity?.userId || user?.email;
  const label = user?.name || user?.email || id;
  useLayoutEffect(() => {
    onChange(!loading && id && label ? { id, label } : null);
  }, [id, label, loading, onChange]);
  if (loading) return <span>{t('store.loading')}</span>;
  if (!user) return <button className="account-btn" onClick={() => void auth.showLogin()}>{t('auth.signIn')}</button>;
  return <button className="account-btn" onClick={() => void auth.logout()}>{t('auth.signOut')}</button>;
}

// The provider and its session checks are loaded only after explicit opt-in.
export default function AccountControl(props: Props) {
  return <EazoProvider><Session {...props} /></EazoProvider>;
}
