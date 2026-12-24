import { useEffect, useState } from 'react';
import { DEFAULT_DEPARTMENTS, MAX_DEPARTMENTS, departmentOf, type Department } from '@core/departments';
import { errMsg } from '@core/util';
import { api, toast, useStore } from '../store';

/** 설정 — 부서 이름·순서 바꾸기, 추가, 삭제 */
export function DepartmentsPanel() {
  const saved = useStore((s) => s.snap?.departments);
  const agents = useStore((s) => s.snap?.agents);
  const [list, setList] = useState<Department[]>(saved ?? []);
  useEffect(() => setList(saved ?? []), [saved]);
  if (!saved) return null;
  const dirty = JSON.stringify(list) !== JSON.stringify(saved);
  const members = (id: string) => (saved.some((d) => d.id === id) ? (agents ?? []).filter((a) => departmentOf(a, saved) === id) : []);
  const swap = (i: number, j: number) => {
    const next = [...list];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setList(next);
  };
  const add = () => {
    let n = 1;
    while ([...list, ...saved].some((d) => d.id === `dept-${n}`)) n++;
    setList([...list, { id: `dept-${n}`, name: '' }]);
  };
  const save = async () => {
    try {
      await api().saveDepartments(list);
      toast('ok', '부서를 저장했어요.');
    } catch (e) {
      toast('err', errMsg(e));
    }
  };
  return (
    <section className="panel">
      <h2>부서</h2>
      <p className="small muted">우리 학교 부서 이름으로 바꿔 쓰세요. 사무실의 방 이름과 순서가 함께 바뀌어요. 직원의 소속은 직원을 눌러 [프로필·모습]에서 바꿀 수 있어요.</p>
      <ul className="dept-edit">
        {list.map((d, i) => {
          const who = members(d.id);
          return (
            <li key={d.id}>
              <input className="input grow" value={d.name} maxLength={12} placeholder="부서 이름" aria-label={`${i + 1}번째 부서 이름`} onChange={(e) => setList(list.map((x) => (x.id === d.id ? { ...x, name: e.target.value } : x)))} />
              <span className="small muted dept-who">{who.length ? who.map((a) => a.name).join(', ') : '직원 없음'}</span>
              <span className="row nowrap tight">
                <button className="btn ghost small" disabled={i === 0} aria-label={`${d.name} 앞으로`} onClick={() => swap(i, i - 1)}>
                  ▲
                </button>
                <button className="btn ghost small" disabled={i === list.length - 1} aria-label={`${d.name} 뒤로`} onClick={() => swap(i, i + 1)}>
                  ▼
                </button>
                <button className="btn ghost small" disabled={who.length > 0 || list.length === 1} title={who.length ? '직원을 다른 부서로 옮긴 뒤 지울 수 있어요' : undefined} onClick={() => setList(list.filter((x) => x.id !== d.id))}>
                  삭제
                </button>
              </span>
            </li>
          );
        })}
      </ul>
      <div className="row">
        <button className="btn ghost" disabled={list.length >= MAX_DEPARTMENTS} onClick={add}>
          부서 추가
        </button>
        <button className="btn ghost" onClick={() => setList(list.map((d) => ({ ...d, name: DEFAULT_DEPARTMENTS.find((x) => x.id === d.id)?.name ?? d.name })))}>
          기본 이름으로
        </button>
        <span className="grow" />
        <button className="btn primary" disabled={!dirty || list.some((d) => !d.name.trim())} onClick={() => void save()}>
          저장
        </button>
      </div>
    </section>
  );
}
