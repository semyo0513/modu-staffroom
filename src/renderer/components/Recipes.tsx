import { useEffect, useMemo, useState } from 'react';
import { ownerFor } from '@core/classify';
import { departmentOf } from '@core/departments';
import { RECIPES, renderRecipe, type Recipe } from '@core/recipes';
import { matchSkills, type Skill } from '@core/skills';
import { actions, api, useStore } from '../store';
import { Modal } from './common';

/** 작업 가이드 — 상황을 고르면 맡길 직원·참고할 교무 스킬·요청문이 채워진다. 요청은 작성창에서 한 번 더 확인한 뒤 보낸다. */
export function RecipeGallery() {
  const arg = useStore((s) => s.overlayArg);
  const agents = useStore((s) => s.snap?.agents) ?? [];
  const departments = useStore((s) => s.snap?.departments) ?? [];
  const [sel, setSel] = useState<Recipe | null>(() => RECIPES.find((r) => r.id === arg) ?? null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [dept, setDept] = useState('');
  const [owner, setOwner] = useState('');
  const [skills, setSkills] = useState<Skill[]>([]);
  useEffect(() => {
    void api()
      .listSkills()
      .then(setSkills, () => undefined);
  }, []);
  const text = useMemo(() => (sel ? renderRecipe(sel, values) : ''), [sel, values]);
  const used = useMemo(() => (sel ? matchSkills(skills, sel.type, text) : []), [sel, skills, text]);

  /** 그 부서에 직원이 있으면 그 직원, 없으면 업무 종류에 맞는 직원 */
  const suggest = (r: Recipe) => agents.find((a) => a.roleKey === 'custom' && departmentOf(a, departments) === r.dept) ?? ownerFor(r.type, agents);
  const tabs = departments.filter((d) => RECIPES.some((r) => r.dept === d.id));
  // 부서를 지웠더라도 그 부서의 상황은 '전체'에서 계속 고를 수 있다
  const shown = RECIPES.filter((r) => !dept || r.dept === dept);
  const picked = sel ? (agents.find((a) => a.id === owner) ?? suggest(sel)) : undefined;

  return (
    <Modal title={sel ? sel.title : '작업 가이드'} wide onClose={() => actions.setOverlay(null)}>
      {!sel ? (
        <>
          <p className="muted small">지금 상황을 고르면 맡길 직원과 요청문을 준비해 드려요.</p>
          <div className="chips" role="group" aria-label="부서로 고르기">
            <button className={`chip${dept === '' ? ' on' : ''}`} aria-pressed={dept === ''} onClick={() => setDept('')}>
              전체
            </button>
            {tabs.map((d) => (
              <button key={d.id} className={`chip${dept === d.id ? ' on' : ''}`} aria-pressed={dept === d.id} onClick={() => setDept(d.id)}>
                {d.name}
              </button>
            ))}
          </div>
          <div className="tpl-grid">
            {shown.map((r) => (
              <button key={r.id} className="tpl" onClick={() => setSel(r)}>
                <strong>{r.situation}</strong>
                <small>
                  {r.title} · {r.blurb}
                </small>
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <button className="link small" onClick={() => { setSel(null); setOwner(''); }}>
            ← 다른 상황 고르기
          </button>
          <div className="stack recipe-form">
            {sel.fields.map((f) => (
              <label key={f.key} className="field">
                <span>
                  {f.label} <small className="muted">· 비우면 “{f.fallback}”</small>
                </span>
                <input className="input" maxLength={80} value={values[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
              </label>
            ))}
            <label className="field">
              <span>맡길 직원</span>
              <select className="input" value={picked?.id ?? ''} onChange={(e) => setOwner(e.target.value)}>
                {agents
                  .filter((a) => a.roleKey !== 'review')
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} · {a.role}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <p className="small muted">{used.length ? `참고할 교무 스킬: ${used.map((s) => s.name).join(', ')}` : '이 업무에 맞는 교무 스킬은 아직 없어요. 설정에서 만들 수 있어요.'}</p>
          <h3 className="small-h">만들어진 요청문</h3>
          <p className="recipe-preview">{text}</p>
          <div className="row end">
            <button className="btn ghost" onClick={() => actions.setOverlay(null)}>
              닫기
            </button>
            <button className="btn primary" onClick={() => actions.setDraft(text, picked?.id ?? null)}>
              작성창에 넣기
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
