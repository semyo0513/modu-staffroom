import { useMemo, useState } from 'react';
import { RECIPES, renderRecipe, type Recipe } from '@core/recipes';
import { actions, useStore } from '../store';
import { Modal } from './common';

/** 업무 레시피 — 틀을 고르고 빈칸을 채우면 요청문이 완성된다. 요청은 작성창에서 한 번 더 확인한 뒤 보낸다. */
export function RecipeGallery() {
  const arg = useStore((s) => s.overlayArg);
  const [sel, setSel] = useState<Recipe | null>(() => RECIPES.find((r) => r.id === arg) ?? null);
  const [values, setValues] = useState<Record<string, string>>({});
  const text = useMemo(() => (sel ? renderRecipe(sel, values) : ''), [sel, values]);

  return (
    <Modal title={sel ? sel.title : '업무 레시피'} wide onClose={() => actions.setOverlay(null)}>
      {!sel ? (
        <>
          <p className="muted small">자주 하는 업무를 골라 빈칸만 채우면 요청문이 만들어져요.</p>
          <div className="tpl-grid">
            {RECIPES.map((r) => (
              <button key={r.id} className="tpl" onClick={() => setSel(r)}>
                <strong>{r.title}</strong>
                <small>{r.blurb}</small>
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <button className="link small" onClick={() => setSel(null)}>
            ← 다른 레시피 고르기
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
          </div>
          <h3 className="small-h">만들어진 요청문</h3>
          <p className="recipe-preview">{text}</p>
          <div className="row end">
            <button className="btn ghost" onClick={() => actions.setOverlay(null)}>
              닫기
            </button>
            <button className="btn primary" onClick={() => actions.setDraft(text)}>
              작성창에 넣기
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
