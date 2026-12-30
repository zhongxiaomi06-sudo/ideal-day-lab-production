import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { TimeBlock, Plan, SbtiPersonality } from './domain';
import {
  DAY_MINUTES, MAX_BLOCKS, blankPlan, classifyLocally, copyPlan, isPlan, moveBlock, validateBlocks, wishParts, categories, comparisons, deleteAsOpenTime, deleteBlock as removeBlock, analyzeSBTI, averagePlan,
  formatTime, minutesOf, resizeSharedBoundary, samplePlan, sanitizeForShare, splitBlock,
} from './domain';
import { useLibrary } from './useLibrary';
import { Summary, Transfer } from './Transfer';
import type { Account } from './Account';
import { ProductionEazoAdapter } from './eazo';
import { useI18n } from './i18n';
import type { TranslationKey, TranslationVars } from './locales';
import { sound } from './sound';

type View = 'compose' | 'edit' | 'discover' | 'library';
type PersonaView = 'current' | 'history';
type Notice = { key: TranslationKey; vars?: TranslationVars } | null;

const host = new ProductionEazoAdapter();
type AccountComponent = typeof import('./Account').default;

const downloadJson = (name: string, value: unknown) => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
};

/* ── tiny linear SVG icons (24px stroke set) ─────────────────────── */

const iconProps = {
  width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
  strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true,
};
const IconUndo = () => (<svg {...iconProps}><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg>);
const IconRedo = () => (<svg {...iconProps}><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></svg>);
const IconMinus = () => (<svg {...iconProps}><path d="M5 12h14" /></svg>);
const IconPlus = () => (<svg {...iconProps}><path d="M12 5v14M5 12h14" /></svg>);
const IconSplit = () => (<svg {...iconProps}><path d="M12 3v7" /><path d="M12 10l-4.5 4.5" /><path d="M12 10l4.5 4.5" /><path d="M6 21h3" /><path d="M15 21h3" /></svg>);
const IconClose = () => (<svg {...iconProps}><path d="M6 6l12 12M18 6 6 18" /></svg>);
const IconTrash = () => (<svg {...iconProps}><path d="M4 7h16" /><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /><path d="M6.5 7l1 12.5a1 1 0 0 0 1 .9h7a1 1 0 0 0 1-.9L17.5 7" /><path d="M10 11v6M14 11v6" /></svg>);
const IconArrow = () => (<svg {...iconProps}><path d="M5 12h14" /><path d="M13 6l6 6-6 6" /></svg>);
const IconClock = () => (<svg {...iconProps}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>);
const IconOpen = () => (<svg {...iconProps}><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" /></svg>);
const IconOverlap = () => (<svg {...iconProps}><rect x="6.5" y="6.5" width="11" height="11" /><rect x="9.5" y="9.5" width="11" height="11" opacity=".55" /></svg>);
const IconCheck = () => (<svg {...iconProps}><path d="M4.5 12.5l5 5L19.5 6.5" /></svg>);
const IconWarn = () => (<svg {...iconProps}><path d="M12 4v10" /><path d="M12 18.5h.01" /></svg>);
const IconSoundOn = () => (<svg {...iconProps}><path d="M4 9.5v5h3.5L12 18V6L7.5 9.5H4z" /><path d="M15.5 9a4.5 4.5 0 0 1 0 6" /><path d="M18 6.5a8 8 0 0 1 0 11" /></svg>);
const IconSoundOff = () => (<svg {...iconProps}><path d="M4 9.5v5h3.5L12 18V6L7.5 9.5H4z" /><path d="M16 9l5 6M21 9l-5 6" /></svg>);
const IconLock = () => (<svg {...iconProps}><rect x="5.5" y="10.5" width="13" height="9" rx="1" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></svg>);
const IconUnlock = () => (<svg {...iconProps}><rect x="5.5" y="10.5" width="13" height="9" rx="1" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 6.8-1.2" /></svg>);

/* ── brand ────────────────────────────────────────────────────────── */

function Logo() {
  const { t } = useI18n();
  return (
    <div className="brand" aria-label="Ideal Day Lab">
      <span className="mark" aria-hidden="true">EA</span>
      <span><b>{t('brand.title')}</b><i>{t('brand.sub')}</i></span>
    </div>
  );
}

function Timeline({ blocks }: { blocks: TimeBlock[] }) {
  return (
    <div className="timeline-wrap">
      <div className="timeline" role="img" aria-label={blocks.map((block) => `${block.title}, ${minutesOf(block)} minutes`).join('. ')}>
        {blocks.map((block) => <div key={block.id} title={block.title} style={{ width: `${minutesOf(block) / 14.4}%`, background: categories[block.categoryId].color }} />)}
      </div>
      <div className="timeline-labels" aria-hidden="true"><span>12 AM</span><span>6</span><span>NOON</span><span>6</span><span>12 AM</span></div>
    </div>
  );
}

const durationText = (minutes: number, t: (key: TranslationKey, vars?: TranslationVars) => string) =>
  t('edit.duration', { h: Math.floor(minutes / 60), m: minutes % 60 });

type T = (key: TranslationKey, vars?: TranslationVars) => string;

function PersonaCard({ reading, t }: { reading: SbtiPersonality; t: T }) {
  return (
    <article className="persona" data-el="persona-card">
      <div className="persona-head">
        <div>
          <p className="kicker">{t('sbti.kicker')}</p>
          <h2>{t('sbti.title')}</h2>
        </div>
        <div className="persona-type" aria-label={`${reading.code} · ${t(`sbti.person.${reading.code}` as TranslationKey)}`}>
          <strong>{reading.code}</strong>
          <span>{t(`sbti.person.${reading.code}` as TranslationKey)}</span>
        </div>
      </div>
      <p className="persona-trait">{t(`sbti.tag.${reading.code}` as TranslationKey)}</p>
      <h3 className="persona-axes-title">{t('sbti.axesTitle')}</h3>
      <div className="persona-axes">
        {reading.axes.map((axis) => (
          <div key={axis.id} className="persona-axis">
            <div className="persona-axis-meta">
              <b>{t(`sbti.axis.${axis.id}` as TranslationKey)}</b>
              <span>{t(axis.leftKey)} {Math.round(axis.leftPct)}% · {t(axis.rightKey)} {100 - Math.round(axis.leftPct)}%</span>
            </div>
            <div className="persona-bar" role="img" aria-label={`${t(`sbti.axis.${axis.id}` as TranslationKey)}: ${t(axis.leftKey)} ${Math.round(axis.leftPct)}% / ${t(axis.rightKey)} ${100 - Math.round(axis.leftPct)}%`}>
              <i style={{ width: `${axis.leftPct}%` }} className={axis.winner === axis.leftKey ? 'win' : ''} />
              <em style={{ width: `${100 - axis.leftPct}%` }} className={axis.winner === axis.rightKey ? 'win' : ''} />
            </div>
          </div>
        ))}
      </div>
      <div className="persona-stats">
        <div className="pstat"><i className="pstat-ring" style={{ background: `conic-gradient(var(--ink) ${Math.round(reading.sleepMin / DAY_MINUTES * 100)}%, var(--line) 0)` }}><b>{Math.round(reading.sleepMin / 60)}<small>h</small></b></i><em>{t('sbti.statSleep')}</em></div>
        <div className="pstat"><i className="pstat-ring" style={{ background: `conic-gradient(var(--acid) ${Math.round(reading.createMin / DAY_MINUTES * 100)}%, var(--line) 0)` }}><b>{Math.round(reading.createMin / 60)}<small>h</small></b></i><em>{t('sbti.statCreate')}</em></div>
        <div className="pstat"><i className="pstat-ring" style={{ background: `conic-gradient(#d8b800 ${Math.round(reading.socialMin / DAY_MINUTES * 100)}%, var(--line) 0)` }}><b>{Math.round(reading.socialMin / 60)}<small>h</small></b></i><em>{t('sbti.statSocial')}</em></div>
        <div className="pstat"><i className="pstat-ring" style={{ background: `conic-gradient(#0090d8 ${Math.round(reading.openMin / DAY_MINUTES * 100)}%, var(--line) 0)` }}><b>{Math.round(reading.openMin / 60)}<small>h</small></b></i><em>{t('sbti.statOpen')}</em></div>
      </div>
      <p className="persona-caveat">{t('sbti.caveat')}</p>
    </article>
  );
}

export function App() {
  const { t, locale, setLocale } = useI18n();
  const [AccountControl, setControl] = useState<AccountComponent | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState(false);
  const connect = async () => {
    setConnecting(true);
    setConnectError(false);
    try {
      const { default: Control } = await import('./Account');
      setControl(() => Control);
    } catch { setConnectError(true); }
    finally { setConnecting(false); }
  };
  const [account, setAccount] = useState<Account | null>(null);
  const [cloud, setCloud] = useState(false);
  const [soundOn, setSoundOn] = useState(!sound.muted);
  const onChange = useCallback((next: Account | null) => {
    setAccount(next);
    setCloud(false);
  }, []);
  return <div className="app-shell">
    <a className="skip-link" href="#main">{t('nav.skip')}</a>
    <header className="topbar">
      <Logo />
      <div className="topbar-right">
        {AccountControl ? <AccountControl onChange={onChange} /> : <button className="account-btn"
          disabled={connecting} onClick={() => void connect()}>{t(connecting ? 'store.loading' : 'store.connect')}</button>}
        <button className="locale-btn" aria-label={t('lang.label')} onClick={() => setLocale(locale === 'zh-CN' ? 'en-US' : 'zh-CN')}>
          {locale === 'zh-CN' ? 'EN' : 'ZH'}
        </button>
        <button className="sound-btn" aria-label={soundOn ? t('sound.offAria') : t('sound.onAria')}
          aria-pressed={soundOn} onClick={() => setSoundOn(!sound.toggle())}>
          {soundOn ? <IconSoundOn /> : <IconSoundOff />}
        </button>
      </div>
    </header>
    {connectError && <p role="alert" className="store-error">{t('store.NETWORK')}</p>}
    <Workspace key={JSON.stringify([account?.id, cloud])} account={account} cloud={cloud} switchScope={() => setCloud(!cloud)} />
  </div>;
}

function Workspace({ account, cloud, switchScope }: { account: Account | null; cloud: boolean; switchScope: () => void }) {
  const { locale, t } = useI18n();
  const [view, setView] = useState<View>('compose');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [wishes, setWishes] = useState('');
  const [wishError, setWishError] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [snap, setSnap] = useState(5);
  const [notice, setNotice] = useState<Notice>(null);
  const [history, setHistory] = useState<TimeBlock[][]>([]);
  const [future, setFuture] = useState<TimeBlock[][]>([]);
  const drag = useRef<{ id: string; from: TimeBlock[]; x: number; start: number; pointer: number } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [durMin, setDurMin] = useState(60);
  const pressRef = useRef<{ timer: number; from: TimeBlock[]; pointer: number } | null>(null);
  const [personaView, setPersonaView] = useState<PersonaView>('current');
  const library = useLibrary(account?.id ?? null, cloud, key => { setNotice({ key }); sound.play('success'); });
  const { plans: savedPlans, lastDeleted, busy, error } = library;
  const target = account ? `${account.label} · ${t(cloud ? 'store.cloud' : 'store.local')}` : t('store.guest');
  const active = useRef(true);
  const planRef = useRef<Plan | null>(null);
  planRef.current = plan;
  const saved = savedPlans.find(item => item.planId === plan?.planId);
  const dirty = plan && (!saved || saved.title !== plan.title || JSON.stringify(saved.blocks) !== JSON.stringify(plan.blocks));
  const mayReplace = () => !dirty || window.confirm(t('compose.dirty'));

  const stopPress = () => {
    const press = pressRef.current;
    if (press) window.clearTimeout(press.timer);
    pressRef.current = null;
    return press;
  };
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; stopPress(); drag.current = null; };
  }, []);
  useLayoutEffect(() => {
    document.querySelector<HTMLElement>('#main')?.focus({ preventScroll: true });
    document.querySelector('.app-shell')?.scrollTo(0, 0);
  }, [view]);
  useEffect(() => { host.requestResize(document.documentElement.scrollHeight); }, [view, plan]);
  useLayoutEffect(() => {
    if (error) document.querySelector<HTMLElement>('.store-error[tabindex]')?.focus();
    else if (notice && ['notice.saved', 'store.cloudSaved', 'store.restored', 'store.removed', 'notice.shareFallback', 'notice.shared', 'edit.invalid'].includes(notice.key)) {
      document.querySelector('.live-region')?.scrollIntoView({ block: 'nearest' });
    }
  }, [error, notice]);
  const total = useMemo(() => plan?.blocks.reduce((sum, block) => sum + minutesOf(block), 0) ?? 0, [plan]);
  const openMinutes = useMemo(() => plan?.blocks.filter((block) => block.categoryId === 'unallocated').reduce((sum, block) => sum + minutesOf(block), 0) ?? 0, [plan]);
  const insights = useMemo(() => plan ? comparisons(plan, locale).slice(0, 5) : [], [plan, locale]);
  const personality = useMemo(() => plan ? analyzeSBTI(plan) : null, [plan]);
  const historyPlan = useMemo(() => savedPlans.length > 0 ? averagePlan(savedPlans) : null, [savedPlans]);
  const historyPersonality = useMemo(() => historyPlan ? analyzeSBTI(historyPlan) : null, [historyPlan]);
  const historyInsights = useMemo(() => historyPlan ? comparisons(historyPlan, locale).slice(0, 5) : [], [historyPlan, locale]);
  const errors = plan ? validateBlocks(plan.blocks) : [];
  const conserved = total === DAY_MINUTES && !errors.length;
  const valid = conserved && isPlan(plan);
  // The day is time-conserved by design; "writing the day" means leaving no
  // open (unallocated) minutes — that is when the portrait unlocks.
  const unlocked = valid && openMinutes === 0;

  const openDay = (next: Plan, key: TranslationKey) => {
    if (!mayReplace()) return;
    stopPress();
    drag.current = null;
    setEditingId(null);
    setPlan(next);
    setHistory([]);
    setFuture([]);
    setNotice({ key });
    setPersonaView('current');
    setView('edit');
    library.clearError();
    sound.play('enter');
  };

  const startDay = () => openDay(samplePlan(locale), 'notice.sampleReady');
  const buildWishes = () => {
    const parts = wishParts(wishes);
    if (!parts.length || parts.length > MAX_BLOCKS || parts.some(part => part.length > 80)) {
      setWishError(true);
      return;
    }
    openDay(classifyLocally(wishes, locale), 'notice.localClassified');
  };

  const commit = (blocks: TimeBlock[], message: Notice) => {
    if (!plan || blocks === plan.blocks || validateBlocks(blocks).length) return;
    if (error?.operation.kind === 'save') library.clearError();
    setHistory((items) => [...items.slice(-49), plan.blocks]);
    setFuture([]);
    setPlan({ ...plan, blocks, updatedAt: new Date().toISOString() });
    setNotice(message);
  };

  // One gesture creates one undo point, including hold-to-repeat.
  const previewBlocks = (blocks: TimeBlock[]) => {
    const current = planRef.current;
    if (!current || blocks === current.blocks) return;
    const next = { ...current, blocks, updatedAt: new Date().toISOString() };
    planRef.current = next;
    setPlan(next);
    sound.play('step');
  };
  const finishGesture = (from: TimeBlock[], cancel: boolean) => {
    const current = planRef.current;
    if (!current || !current.blocks.some((block, index) => block.startMin !== from[index]?.startMin)) return;
    if (cancel) {
      planRef.current = { ...current, blocks: from };
      setPlan(planRef.current);
      return;
    }
    setHistory(items => [...items.slice(-49), from]);
    setFuture([]);
    setNotice({ key: 'notice.blockUpdated' });
  };
  useEffect(() => {
    const cancel = () => {
      const from = stopPress()?.from ?? drag.current?.from;
      drag.current = null;
      if (from) finishGesture(from, true);
    };
    window.addEventListener('blur', cancel);
    return () => window.removeEventListener('blur', cancel);
  }, []);

  const step = (index: number, dir: 1 | -1, keyboard: boolean) => {
    const current = planRef.current;
    const block = current?.blocks[index];
    if (!current || !block) return;
    const result = resizeSharedBoundary(current.blocks, index, block.endMin + dir * snap, 1);
    if (!result.ok) return;
    if (keyboard) {
      commit(result.blocks, { key: 'notice.boundaryMoved', vars: { n: snap } });
      sound.play('step');
    } else previewBlocks(result.blocks);
  };

  const onStepDown = (event: ReactPointerEvent<HTMLButtonElement>, index: number, dir: 1 | -1) => {
    if (event.button !== 0 || !plan || pressRef.current || drag.current) return;
    event.preventDefault();
    setEditingId(null);
    event.currentTarget.setPointerCapture(event.pointerId);
    const press = { timer: 0, from: plan.blocks, pointer: event.pointerId };
    pressRef.current = press;
    step(index, dir, false);
    let delay = 100;
    const repeat = () => {
      if (pressRef.current !== press) return;
      step(index, dir, false);
      press.timer = window.setTimeout(repeat, delay);
      delay = Math.max(45, Math.round(delay * .8));
    };
    press.timer = window.setTimeout(repeat, 360);
  };

  const onStepUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.pointerId !== pressRef.current?.pointer) return;
    const press = stopPress();
    if (press) finishGesture(press.from, event.type === 'pointercancel');
  };

  const startEdit = (block: TimeBlock) => {
    setDurMin(minutesOf(block));
    setEditingId(block.id);
  };

  const applyExact = (id: string) => {
    if (!plan) return;
    const index = plan.blocks.findIndex((item) => item.id === id);
    if (index < 0) return;
    const block = plan.blocks[index];
    if (!block) return;
    if (!Number.isInteger(durMin) || durMin < 1 || durMin > DAY_MINUTES) {
      setNotice({ key: 'edit.invalid' });
      return;
    }
    const target = durMin;
    const delta = target - minutesOf(block);
    setEditingId(null);
    if (delta === 0) return;
    // Grow: borrow from the next block first, then the previous one.
    // Shrink: hand the surplus to the next block, or the previous one when last.
    let result = resizeSharedBoundary(plan.blocks, index, block.endMin + delta, 1);
    if (!result.ok && index > 0) result = resizeSharedBoundary(plan.blocks, index - 1, block.startMin - delta, 1);
    if (!result.ok) { sound.play('warn'); setNotice({ key: 'notice.overlap' }); return; }
    commit(result.blocks, { key: 'notice.boundaryMoved', vars: { n: Math.abs(delta) } });
    sound.play('apply');
  };

  const updateBlock = (id: string, patch: Partial<TimeBlock>) => {
    if (!plan) return;
    commit(plan.blocks.map((block) => block.id === id ? { ...block, ...patch } : block), { key: 'notice.blockUpdated' });
  };

  const split = (id: string) => {
    if (!plan) return;
    const result = splitBlock(plan.blocks, id, snap);
    if (!result.ok) {
      sound.play('warn');
      setNotice(result.code === 'TOO_MANY_BLOCKS' ? { key: 'notice.tooManyBlocks' } : { key: 'notice.tooShort' });
      return;
    }
    commit(result.blocks, { key: 'notice.splitDone' });
    sound.play('split');
  };

  const onPosDown = (event: ReactPointerEvent<HTMLElement>, block: TimeBlock) => {
    if (!plan || event.button !== 0 || drag.current || pressRef.current) return;
    if (block.startMin === 0 || block.endMin === DAY_MINUTES) { setNotice({ key: 'edit.anchored' }); return; }
    drag.current = { id: block.id, from: plan.blocks, x: event.clientX, start: block.startMin, pointer: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPosMove = (event: ReactPointerEvent<HTMLElement>, block: TimeBlock) => {
    const gesture = drag.current;
    if (!gesture || gesture.id !== block.id || event.pointerId !== gesture.pointer) return;
    const width = event.currentTarget.getBoundingClientRect().width;
    if (!width) return;
    const delta = Math.round((event.clientX - gesture.x) * DAY_MINUTES / width / snap) * snap;
    const next = gesture.start + delta;
    if (next === block.startMin) return;
    const moved = moveBlock(gesture.from, block.id, next);
    if (moved) previewBlocks(moved);
    else setNotice({ key: 'notice.overlap' });
  };

  const onPosUp = (event: ReactPointerEvent<HTMLElement>) => {
    const gesture = drag.current;
    if (!gesture || gesture.pointer !== event.pointerId) return;
    drag.current = null;
    finishGesture(gesture.from, event.type === 'pointercancel');
  };

  const onPosKey = (event: ReactKeyboardEvent<HTMLElement>, block: TimeBlock) => {
    if (!plan || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const next = block.startMin + (['ArrowRight', 'ArrowUp'].includes(event.key) ? snap : -snap);
    const moved = moveBlock(plan.blocks, block.id, next);
    if (!moved) { setNotice({ key: 'notice.overlap' }); sound.play('warn'); return; }
    commit(moved, { key: 'notice.blockUpdated' });
    sound.play('step');
  };

  const openBlock = (id: string) => {
    if (!plan) return;
    const block = plan.blocks.find((item) => item.id === id);
    commit(deleteAsOpenTime(plan.blocks, id, locale), { key: 'notice.openTime', vars: { title: block?.title ?? '' } });
    sound.play('apply');
  };

  const onDeleteBlock = (id: string) => {
    if (!plan) return;
    const block = plan.blocks.find((item) => item.id === id);
    const result = removeBlock(plan.blocks, id);
    if (!result.ok) return;
    commit(result.blocks, { key: 'notice.deleted', vars: { title: block?.title ?? '' } });
    sound.play('delete');
  };

  const undo = () => {
    if (!plan || !history.length) return;
    const previous = history.at(-1)!;
    setFuture((items) => [plan.blocks, ...items].slice(0, 50));
    setHistory((items) => items.slice(0, -1));
    setPlan({ ...plan, blocks: previous, updatedAt: new Date().toISOString() });
    setNotice({ key: 'notice.undo' });
    sound.play('undo');
  };

  const redo = () => {
    if (!plan || !future.length) return;
    const next = future[0]!;
    setHistory((items) => [...items, plan.blocks].slice(-50));
    setFuture((items) => items.slice(1));
    setPlan({ ...plan, blocks: next, updatedAt: new Date().toISOString() });
    setNotice({ key: 'notice.redo' });
    sound.play('redo');
  };

  const save = () => {
    if (!valid || !plan) { library.clearError(); setNotice({ key: 'edit.invalid' }); return; }
    setNotice(null);
    void library.execute({ kind: 'save', plan: { ...plan, updatedAt: new Date().toISOString() } });
  };

  const sharePlan = async () => {
    if (!plan || !valid || sharing) return;
    setSharing(true);
    const publicData = sanitizeForShare(plan);
    const result = await host.share({ appId: 'ideal-day-lab', schemaVersion: 2, publicData: publicData as unknown as Record<string, unknown> });
    if (!active.current) return;
    setSharing(false);
    if (result.ok) { setNotice({ key: 'notice.shared' }); sound.play('success'); }
    else {
      downloadJson('my-ideal-day.private-safe.json', publicData);
      setNotice({ key: 'notice.shareFallback' });
      sound.play('apply');
    }
  };

  const goto = (target: View) => {
    if (target === 'edit' && !plan) { startDay(); return; }
    const from = stopPress()?.from ?? drag.current?.from;
    drag.current = null;
    if (from) finishGesture(from, true);
    setEditingId(null);
    setNotice(null);
    setView(target);
  };

  return (
    <>
      <nav className="nav-pill" aria-label={t('nav.main')} data-el="main-nav">
        <button aria-label={t('nav.startAria')} className={view === 'compose' ? 'active' : ''} onClick={() => goto('compose')}><span className="nav-glyph" aria-hidden="true">✦</span><span className="nav-label">{t('nav.start')}</span></button>
        <button aria-label={t('nav.dayAria')} className={view === 'edit' ? 'active' : ''} onClick={() => goto('edit')}><span className="nav-glyph" aria-hidden="true">◴</span><span className="nav-label">{t('nav.day')}</span></button>
        <button aria-label={t('nav.libraryAria', { n: savedPlans.length })} className={view === 'library' ? 'active' : ''} onClick={() => goto('library')}><span className="nav-glyph" aria-hidden="true">▣</span><span className="nav-label">{t('nav.library')}</span>{savedPlans.length > 0 && <span className="nav-count">{savedPlans.length}</span>}</button>
      </nav>

      <main id="main" tabIndex={-1} onKeyDown={event => {
        if (view !== 'edit' || !(event.metaKey || event.ctrlKey) || event.altKey
          || (event.target as Element).closest('input,select,textarea,[contenteditable]')) return;
        const key = event.key.toLowerCase();
        if (key !== 'z' && key !== 'y') return;
        event.preventDefault();
        if (key === 'y' || event.shiftKey) redo();
        else undo();
      }}>
        <div className="scope">
          <span>{target}</span>
          {account && <button disabled={busy} onClick={() => { if (mayReplace()) switchScope(); }}>
            {t(cloud ? 'store.switchLocal' : 'store.switchCloud')}
          </button>}
        </div>
        <p className="live-region" role="status" aria-live="polite">{busy ? t('store.loading') : notice ? t(notice.key, notice.vars) : ''}</p>
        {error && <div className="store-error" role="alert" tabIndex={-1}>
          <p>{target} · {t(`store.${error.code}`)}</p>
          {error.code === 'CONFLICT' && error.operation.kind !== 'delete'
            ? <button onClick={library.saveConflictCopy}>{t('library.recover')}</button>
            : <button onClick={error.operation.kind === 'save' ? save : library.retry}>{t('store.retry')}</button>}
          <button onClick={library.clearError}>{t('store.close')}</button>
        </div>}

        <div className="view" key={view}>
        {view === 'compose' && (
          <div className="start-grid">
            <section className="hero" data-el="landing-enter">
              <div className="clock-art" aria-hidden="true"><i className="hand" /><i className="hub">24H</i></div>
              <h1>{t('compose.heroTitle')}</h1>
              <button aria-label={t('compose.start')} onClick={startDay}>{t('compose.sample')} <IconArrow /></button>
            </section>
            <section className="wishes">
              <p className="kicker">{t('compose.kicker')}</p>
              <h2><label htmlFor="wishes">{t('compose.describe')}</label></h2>
              <textarea id="wishes" rows={4} value={wishes} maxLength={2000}
                onChange={event => { setWishes(event.target.value); setWishError(false); }} placeholder={t('compose.example')} />
              <p>{t('compose.wishHint')}</p>
              {wishError && <p role="alert">{t('compose.invalid')}</p>}
              <button className="accent" onClick={buildWishes}>{t('compose.create')}</button>
              <button className="start-blank" onClick={() => openDay(blankPlan(locale), 'edit.positionHint')}>{t('compose.blank')}</button>
              {new URLSearchParams(location.search).has('remix') && <p>{t('share.received')}</p>}
              <button onClick={() => goto('library')}>{t('import.choose')}</button>
            </section>
          </div>
        )}

        {view === 'edit' && plan && (
          <section className="ed-workspace" data-el="day-editor">
            <div className="ed-head">
              <div className="ed-title">
                <p className="kicker">{dirty ? t('edit.unsaved') : t('edit.kicker')}</p>
                <textarea rows={1} className="ed-title-input" aria-label={t('edit.titleAria')} value={plan.title} maxLength={80} aria-invalid={!plan.title.trim()} onChange={(event) => {
                  if (error?.operation.kind === 'save') library.clearError();
                  setNotice(null);
                  setPlan({ ...plan, title: event.target.value.replace(/[\r\n]/g, ' ') });
                }} />
              </div>
              <div className="ed-tools">
                <button className="ed-icon-btn" aria-label={t('edit.undo')} disabled={!history.length} onClick={undo}><IconUndo /></button>
                <button className="ed-icon-btn" aria-label={t('edit.redo')} disabled={!future.length} onClick={redo}><IconRedo /></button>
                <button className="ed-save" disabled={busy} onClick={save}>{t('edit.save')}</button>
                <button className="ed-persona" aria-label={unlocked ? t('edit.personaAria') : t('edit.personaLock')} disabled={!unlocked} onClick={() => { setPersonaView('current'); setView('discover'); sound.play('success'); }}>{unlocked ? <IconUnlock /> : <IconLock />}{unlocked ? t('edit.personaBtn') : t('edit.personaLockShort')}</button>
              </div>
            </div>

            <div className={`ed-dash ${conserved ? 'ok' : total > DAY_MINUTES ? 'over' : 'warn'}`}>
              <div className="ed-dash-main">
                <span className="ed-dash-label">{t('edit.dashLabel')}</span>
                <strong>{durationText(total, t)}</strong>
                <div className="ed-progress" role="img" aria-label={t('edit.statusOk')}><i style={{ width: `${Math.min(100, total / DAY_MINUTES * 100)}%` }} /></div>
              </div>
              <div className="ed-dash-stats">
                <div><IconClock /><span>{t('edit.scheduled')}</span><strong>{durationText(total - openMinutes, t)}</strong></div>
                <div><IconOpen /><span>{t('edit.open')}</span><strong>{durationText(openMinutes, t)}</strong></div>
                <div><IconOverlap /><span>{t('edit.overlap')}</span><strong>{errors.includes('TIME_OVERLAP') ? '!' : '0'}</strong></div>
                <div className={conserved ? 'ok' : ''}>{conserved ? <IconCheck /> : <IconWarn />}<span>{t('edit.status')}</span><strong>{conserved ? t('edit.statusOk') : t('edit.statusFix')}</strong></div>
              </div>
            </div>

            <p className="position-help">{t('edit.total', { n: total })} · {t('edit.positionHint')}</p>
            <div className="ed-toolbar">
              <h2>{t('edit.heading')}</h2>
              <label>{t('edit.snap')}<select value={snap} onChange={(event) => setSnap(Number(event.target.value))}>
                <option value="1">{t('edit.snap1')}</option>
                <option value="5">{t('edit.snap5')}</option>
                <option value="15">{t('edit.snap15')}</option>
                <option value="30">{t('edit.snap30')}</option>
              </select></label>
            </div>

            <div className="ed-list" data-el="day-sliders">
              {plan.blocks.map((block, index) => {
                const isLast = index === plan.blocks.length - 1;
                const fixed = index === 0 || isLast;
                const dur = minutesOf(block);
                return (
                  <article key={block.id} className="ed-card">
                    <div className="ed-card-main">
                      <span className="ed-idx" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                      <span className="ed-stripe" style={{ background: categories[block.categoryId].color }} aria-hidden="true" />
                      <textarea rows={1} className="ed-card-title" aria-label={`${index + 1}. ${t('edit.titleAria')}`} value={block.title} aria-invalid={!block.title.trim()} maxLength={80} onChange={(event) => updateBlock(block.id, { title: event.target.value.replace(/[\r\n]/g, ' ') })} />
                    </div>
                    <div className="ed-card-meta">
                      <span className="ed-chip">
                        <i style={{ background: categories[block.categoryId].color }} aria-hidden="true" />
                        <select aria-label={`${block.title} · ${t('nav.day')}`} value={block.categoryId} onChange={(event) => {
                          const categoryId = event.target.value as TimeBlock['categoryId'];
                          const autoTitle = block.title === t('title.openBlock') || block.title === t(`cat.${block.categoryId}` as TranslationKey);
                          updateBlock(block.id, { categoryId, ...(autoTitle ? { title: t(`cat.${categoryId}` as TranslationKey) } : {}) });
                        }}>
                          {Object.entries(categories).map(([id]) => <option key={id} value={id}>{t(`cat.${id}` as TranslationKey)}</option>)}
                        </select>
                      </span>
                      <span className="ed-time">{formatTime(block.startMin)}–{formatTime(block.endMin)}</span>
                    </div>
                    <div className={editingId === block.id ? 'ed-time-row is-editing' : 'ed-time-row'}>
                      <button className="ed-stepper" aria-label={t('edit.shortenAria', { title: block.title, n: snap })} disabled={isLast || dur <= snap}
                        onPointerDown={(event) => onStepDown(event, index, -1)} onPointerUp={onStepUp} onPointerCancel={onStepUp}
                        onLostPointerCapture={onStepUp} onClick={event => { if (event.detail === 0) step(index, -1, true); }}><IconMinus /></button>
                      {editingId === block.id ? (
                        <div className="ed-dur-edit">
                          <input type="number" inputMode="numeric" autoFocus min={1} max={DAY_MINUTES} step={1}
                            aria-label={t('edit.durAria', { title: block.title })} value={durMin}
                            onChange={(event) => setDurMin(Math.max(0, Number(event.target.value) || 0))}
                            onKeyDown={(event) => { if (event.key === 'Enter') applyExact(block.id); if (event.key === 'Escape') { setEditingId(null); sound.play('cancel'); } }} />
                          <i>{t('edit.durUnit')}</i>
                          <button className="ed-dur-apply" onClick={() => applyExact(block.id)}>{t('edit.durApply')}</button>
                          <button className="ed-dur-cancel" onClick={() => { setEditingId(null); sound.play('cancel'); }}>{t('edit.durCancel')}</button>
                        </div>
                      ) : (
                        <button type="button" className="ed-time-big" disabled={plan.blocks.length === 1} aria-label={t('edit.durAria', { title: block.title })} title={t('edit.durAria', { title: block.title })} onClick={() => startEdit(block)}>
                          <strong>{formatTime(block.startMin)}–{formatTime(block.endMin)}</strong>
                          <span>{durationText(dur, t)}</span>
                        </button>
                      )}
                      <button className="ed-stepper" aria-label={t('edit.extendAria', { title: block.title, n: snap })} disabled={isLast || minutesOf(plan.blocks[index + 1]!) <= snap}
                        onPointerDown={(event) => onStepDown(event, index, 1)} onPointerUp={onStepUp} onPointerCancel={onStepUp}
                        onLostPointerCapture={onStepUp} onClick={event => { if (event.detail === 0) step(index, 1, true); }}><IconPlus /></button>
                    </div>
                    <div
                      className="ed-card-pos"
                      role="slider"
                      tabIndex={fixed ? -1 : 0}
                      aria-disabled={fixed}
                      title={fixed ? t('edit.anchored') : t('edit.positionHint')}
                      aria-label={t('edit.posAria', { title: block.title, start: formatTime(block.startMin), end: formatTime(block.endMin) })}
                      aria-valuemin={fixed ? block.startMin : plan.blocks[index - 1]!.startMin + 1}
                      aria-valuemax={fixed ? block.startMin : plan.blocks[index + 1]!.endMin - dur - 1}
                      aria-valuenow={block.startMin}
                      aria-valuetext={`${formatTime(block.startMin)}–${formatTime(block.endMin)}`}
                      onPointerDown={(event) => onPosDown(event, block)}
                      onPointerMove={(event) => onPosMove(event, block)}
                      onPointerUp={onPosUp}
                      onPointerCancel={onPosUp}
                      onLostPointerCapture={onPosUp}
                      onKeyDown={(event) => onPosKey(event, block)}
                    >
                      <i className="ed-card-pos-fill" style={{ left: `${block.startMin / DAY_MINUTES * 100}%`, width: `${dur / DAY_MINUTES * 100}%` }} aria-hidden="true" />
                      <i className="ed-card-pos-knob" style={{ left: `${block.startMin / DAY_MINUTES * 100}%` }} aria-hidden="true" />
                    </div>
                    <div className="ed-card-actions">
                      <button aria-label={t('edit.splitAria', { title: block.title })} disabled={dur < 2 || plan.blocks.length >= MAX_BLOCKS} onClick={() => split(block.id)}><IconSplit /><span>{t('edit.splitBtn')}</span></button>
                      <button className="danger" aria-label={t('edit.openAria', { title: block.title })} onClick={() => openBlock(block.id)}><IconClose /><span>{t('edit.openBtn')}</span></button>
                      <button className="danger strong" aria-label={t('edit.deleteAria', { title: block.title })} disabled={plan.blocks.length <= 1} title={t('edit.deleteHint')} onClick={() => onDeleteBlock(block.id)}><IconTrash /><span>{t('edit.deleteBtn')}</span></button>
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="editor-end">
              <button disabled={!history.length} onClick={undo}>{t('edit.undo')}</button>
              <button disabled={!future.length} onClick={redo}>{t('edit.redo')}</button>
              <button className="accent" disabled={busy} onClick={save}>{t('edit.save')}</button>
            </div>
            <div className="ed-cta">
              <div>
                <b>{t('edit.ctaTitle')}</b>
                <p>{unlocked ? t('edit.ctaSub') : t('edit.lockHint', { n: openMinutes })}</p>
              </div>
              <button className="ed-cta-btn" disabled={!unlocked} onClick={() => { setPersonaView('current'); setView('discover'); sound.play('success'); }}>{unlocked ? <IconUnlock /> : <IconLock />}{t('edit.cta')} {unlocked && <IconArrow />}</button>
            </div>
          </section>
        )}

        {view === 'discover' && plan && personality && (
          <section className="discover" data-el="scale-view">
            <div className="discover-nav">
              <button className="discover-back" onClick={() => { setView('edit'); sound.play('cancel'); }}><IconArrow /><span>{t('discover.back')}</span></button>
              <div className="discover-tabs" role="tablist" aria-label={t('discover.tabsAria')}>
                <button role="tab" aria-selected={personaView === 'current'} className={personaView === 'current' ? 'active' : ''} onClick={() => setPersonaView('current')}>{t('discover.tabCurrent')}</button>
                <button role="tab" aria-selected={personaView === 'history'} className={personaView === 'history' ? 'active' : ''} onClick={() => setPersonaView('history')}>{t('discover.tabHistory')}</button>
              </div>
            </div>

            {personaView === 'current' && (
              <>
                <div className="discover-hero">
                  <p className="kicker">{t('discover.kicker')}</p>
                  <h1>{t('discover.h1a')}<em>{t('discover.h1em')}</em></h1>
                  <div className="year-scale" aria-hidden="true">{Array.from({ length: 12 }).map((_, i) => <i key={i} className={i === 6 ? 'mark' : ''} />)}</div>
                </div>
                <PersonaCard reading={personality} t={t} />
                <div className="insight-grid">{insights.map((item, index) => <details key={item.id} open={index === 0}><summary><span>0{index + 1}</span><h2>{item.text}</h2><b>+</b></summary><p>{item.detail}</p></details>)}</div>
                {valid && <section className="share-panel">
                  <div>
                    <p className="kicker">{t('discover.shareKicker')}</p>
                    <h2>{t('discover.shareTitle')}</h2>
                    <p>{t('discover.shareSub')}</p>
                    <details><summary>{t('share.preview')}</summary><Summary plan={plan} /></details>
                  </div>
                  <div>
                    <button className="build-button" disabled={sharing} onClick={() => void sharePlan()}>{t('discover.shareBtn')} <span>↗</span></button>
                    <button onClick={() => downloadJson('my-ideal-day.json', sanitizeForShare(plan))}>{t('discover.exportBtn')}</button>
                  </div>
                </section>}
              </>
            )}

            {personaView === 'history' && (
              <>
                <div className="discover-hero">
                  <p className="kicker">{historyPersonality ? t('discover.historyKicker', { n: savedPlans.length }) : t('discover.kicker')}</p>
                  <h1>{t('discover.historyH1')}</h1>
                  <p>{t('discover.historySub')}</p>
                </div>
                {historyPersonality ? (
                  <>
                    <PersonaCard reading={historyPersonality} t={t} />
                    <div className="insight-grid">{historyInsights.map((item, index) => <details key={item.id} open={index === 0}><summary><span>0{index + 1}</span><h2>{item.text}</h2><b>+</b></summary><p>{item.detail}</p></details>)}</div>
                  </>
                ) : (
                  <div className="empty history-empty">
                    <span>{t('discover.historyEmpty')}</span>
                    <h2>{t('discover.historyEmptyTitle')}</h2>
                    <button className="accent" onClick={() => { setPersonaView('current'); setView('edit'); }}>{t('discover.historyCta')}</button>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {view === 'library' && (
          <section className="library" data-el="library-view">
            <div className="library-head">
              <div><p className="kicker">{t('library.kicker')}</p><h1>{t('library.title')}</h1></div>
              {lastDeleted && <button className="accent" disabled={busy} onClick={() => void library.execute({ kind: 'restore', plan: lastDeleted })}>{t('library.restore')}</button>}
            </div>
            {library.damaged > 0 && <p role="alert">{t('store.damaged', { n: library.damaged })}</p>}
            <Transfer library={library} destination={cloud ? account : null} />
            {savedPlans.length === 0 ? !busy && !error && <div className="empty">
              <span>{t('library.emptyNo')}</span><h2>{t('library.emptyTitle')}</h2>
              <button className="accent" onClick={() => goto('compose')}>{t('library.emptyCta')}</button>
            </div> : <div className="plan-grid">{savedPlans.map((item) => {
              const d = new Date(item.updatedAt);
              const month = d.toLocaleDateString(locale, { month: 'short' });
              const day = String(d.getDate()).padStart(2, '0');
              return <article key={item.planId}>
                <div className="plan-poster" aria-hidden="true"><span className="plan-month">{month}</span><b className="plan-day">{day}</b><i className="plan-mark" /></div>
                <h2>{item.title}</h2><Timeline blocks={item.blocks} />
                <div>
                  <button onClick={() => openDay(item, 'notice.openedPlan')}>{t('library.open')}</button>
                  <button disabled={busy} onClick={() => void library.execute({ kind: 'copy', plan: copyPlan(item, `${item.title.slice(0, 68)} — ${t('library.copy')}`) })}>{t('library.copy')}</button>
                  <button disabled={busy} onClick={() => void library.execute({ kind: 'delete', plan: item })}>{t('library.delete')}</button>
                </div>
              </article>;
            })}</div>}
          </section>
        )}
        </div>
      </main>
      <footer><Logo /><p>{t('footer.tagline')}</p><button onClick={() => { if (mayReplace()) { setPlan(null); setWishes(''); goto('compose'); } }}>{t('footer.reset')}</button></footer>
    </>
  );
}
