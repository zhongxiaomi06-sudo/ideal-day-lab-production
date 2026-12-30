import { useLayoutEffect, useRef, useState } from 'react';
import { copyPlan, type Plan } from './domain';
import type { TranslationKey } from './locales';
import { listPlans, removePlan, savePlan, type Failure, type Inventory, type Scope } from './repository';

type Operation =
  | { kind: 'list' }
  | { kind: 'save' | 'restore' | 'copy' | 'upload' | 'import' | 'delete'; plan: Plan };

export function useLibrary(owner: string | null, cloud: boolean, notify: (key: TranslationKey) => void) {
  const [inventory, setInventory] = useState<Inventory>({ plans: [], damaged: 0 });
  const [lastDeleted, setLastDeleted] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code: Failure; operation: Operation } | null>(null);
  const [candidates, setCandidates] = useState<Plan[] | null>(null);
  const [selection, setSelection] = useState<Plan | null>(null);
  const [preview, setPreview] = useState<Plan | null>(null);
  const session = useRef<Scope | null>(null);
  const writing = useRef(false);
  const version = useRef(0);

  async function execute(operation: Operation) {
    const scope = session.current;
    if (!scope || scope.signal.aborted || writing.current) return;
    const revision = ++version.current;
    writing.current = operation.kind !== 'list';
    setBusy(true);
    setError(null);
    const result = operation.kind === 'list' ? await listPlans(scope)
      : operation.kind === 'delete' ? await removePlan(scope, operation.plan.planId)
      : await savePlan(scope, operation.plan, operation.kind !== 'save');
    if (scope.signal.aborted || revision !== version.current) return;
    writing.current = false;
    setBusy(false);
    if (!result.ok) { setError({ code: result.code, operation }); return; }
    if (result.value) setInventory(result.value);
    if (operation.kind === 'list') return;
    const { plan, kind } = operation;
    if (!result.value) {
      // A confirmed cloud write is authoritative even if a later refresh fails.
      setInventory(current => {
        const others = current.plans.filter(item => item.planId !== plan.planId);
        return { ...current, plans: kind === 'delete' ? others : [plan, ...others] };
      });
    }
    if (kind === 'delete') setLastDeleted(plan);
    if (kind === 'restore') setLastDeleted(null);
    if (kind === 'upload') { setCandidates(null); setSelection(null); }
    if (kind === 'import') setPreview(null);
    notify(kind === 'delete' ? 'store.removed' : kind === 'restore' ? 'store.restored'
      : cloud ? 'store.cloudSaved' : 'notice.saved');
  }

  useLayoutEffect(() => {
    const controller = new AbortController();
    session.current = { owner, cloud, signal: controller.signal };
    void execute({ kind: 'list' });
    return () => { controller.abort(); session.current = null; };
  }, [owner, cloud]);

  async function chooseLocal(sourceOwner: string | null) {
    const scope = session.current;
    if (!scope || !scope.cloud || !owner || busy) return;
    if (sourceOwner !== null && sourceOwner !== scope.owner) return;
    setSelection(null);
    setCandidates(null);
    setBusy(true);
    setError(null);
    const result = await listPlans({ ...scope, cloud: false, owner: sourceOwner });
    if (scope.signal.aborted) return;
    setBusy(false);
    if (result.ok) setCandidates(result.value.plans);
    else setError({ code: result.code, operation: { kind: 'list' } });
  }

  const retry = () => {
    if (error) void execute(error.operation);
  };
  const saveConflictCopy = () => {
    if (error && 'plan' in error.operation && error.operation.kind !== 'delete') {
      const original = error.operation.plan;
      void execute({ kind: 'copy', plan: copyPlan(original, original.title) });
    }
  };
  return { ...inventory, busy, error, clearError: () => setError(null), retry, saveConflictCopy, execute,
    lastDeleted, chooseLocal, candidates, selection, setSelection,
    closePicker: () => { setCandidates(null); setSelection(null); }, preview, setPreview };
}
