import { useRef, useState } from 'react';
import { copyPlan, formatTime, importSummary, type Plan } from './domain';
import { useI18n } from './i18n';
import type { TranslationKey } from './locales';
import type { useLibrary } from './useLibrary';

type Library = ReturnType<typeof useLibrary>;

export function Summary({ plan }: { plan: Plan }) {
  const { t } = useI18n();
  return <ol className="summary">{plan.blocks.map(block =>
    <li key={block.id}><span>{formatTime(block.startMin)}–{formatTime(block.endMin)}</span>
      <b>{t(`cat.${block.categoryId}` as TranslationKey)}</b></li>)}</ol>;
}

export function Transfer({ library, destination }: { library: Library; destination: { id: string; label: string } | null }) {
  const { t, locale } = useI18n();
  const [invalid, setInvalid] = useState(false);
  const fileVersion = useRef(0);
  const { candidates, selection, preview, busy } = library;
  async function read(file: File) {
    const revision = ++fileVersion.current;
    library.setPreview(null);
    library.clearError();
    setInvalid(false);
    try {
      if (file.size > 65536 || !file.size) throw new Error('size');
      const plan = importSummary(JSON.parse(await file.text()), locale);
      if (fileVersion.current !== revision) return;
      if (!plan) throw new Error('schema');
      library.setPreview(plan);
    } catch {
      if (fileVersion.current === revision) setInvalid(true);
    }
  }
  return <>
    <section className="transfer">
      <h2>{t('import.choose')}</h2>
      <p>{t('import.info')}</p>
      <input type="file" accept=".json,application/json" aria-label={t('import.choose')} disabled={busy}
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void read(file);
        }} />
      {invalid && <p role="alert">{t('import.invalid')}</p>}
      {preview && <div className="import-preview">
        <h3>{t('import.preview', { n: preview.blocks.length })}</h3>
        <Summary plan={preview} />
        <button className="accent" disabled={busy} onClick={() => void library.execute({ kind: 'import', plan: preview })}>{t('import.confirm')}</button>
        <button disabled={busy} onClick={() => { library.setPreview(null); library.clearError(); }}>{t('import.cancel')}</button>
      </div>}
    </section>
    {destination && <section className="transfer migration">
      <h2>{t('store.migrate')}</h2>
      <p>{t('store.destination', { name: destination.label })}</p>
      <button disabled={busy} onClick={() => void library.chooseLocal(null)}>{t('store.guestSource')}</button>
      <button disabled={busy} onClick={() => void library.chooseLocal(destination.id)}>{t('store.deviceSource')}</button>
      {candidates && <div>
        {!candidates.length && <p>{t('store.noCandidates')}</p>}
        {candidates.map(plan => <button key={plan.planId} disabled={busy} aria-pressed={selection === plan}
          onClick={() => { library.setSelection(plan); library.clearError(); }}>{plan.title}</button>)}
        {selection && <>
          <p>{t('store.confirm', { title: selection.title, name: destination.label })}</p>
          <button className="accent" disabled={busy} onClick={() => void library.execute({ kind: 'upload', plan: copyPlan(selection, selection.title) })}>{t('store.upload')}</button>
        </>}
        <button disabled={busy} onClick={() => { library.closePicker(); library.clearError(); }}>{t('import.cancel')}</button>
      </div>}
    </section>}
  </>;
}
