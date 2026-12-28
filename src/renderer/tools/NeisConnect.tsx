import { useCallback, useEffect, useState } from 'react';
import type { NeisWorkStatus } from '@core/neis-work';
import { errMsg } from '@core/util';
import { Badge } from '../components/common';
import { actions, api, toast } from '../store';

/** 나이스 연결 상태. 화면을 열 때와 [다시 확인]을 눌렀을 때만 확인한다 (계속 확인하지 않는다) */
export function useNeisWork() {
  const [st, setSt] = useState<NeisWorkStatus | null>(null);
  const refresh = useCallback(async () => {
    try {
      const f = api().neisWorkStatus;
      setSt(f ? await f() : { available: false, connected: false, message: '나이스 입력은 Windows용 데스크톱 앱에서만 쓸 수 있어요. 여기서는 화면만 둘러볼 수 있어요.', leave: { stage: 'none', token: null, input: null, view: [], lines: [], message: '' } });
    } catch (e) {
      toast('err', errMsg(e));
    }
  }, []);
  useEffect(() => {
    void refresh();
    // 크롬에서 로그인하고 돌아오면 다시 확인한다
    const on = () => void refresh();
    window.addEventListener('focus', on);
    return () => window.removeEventListener('focus', on);
  }, [refresh]);
  return { st, refresh };
}

export function NeisConnect({ st, refresh }: { st: NeisWorkStatus | null; refresh(): Promise<void> }) {
  if (!st) return null;
  return (
    <div className={`callout${st.connected ? '' : ' warn'}`} role="status">
      <div className="row">
        <Badge kind={st.connected ? 'ok' : 'warn'}>{st.connected ? '나이스 연결됨' : '나이스 연결 안 됨'}</Badge>
        <span className="grow">{st.connected ? '업무용 크롬에 로그인된 나이스에서 입력해요. 입력하는 동안 나이스 창을 만지지 마세요.' : st.message}</span>
        {st.available && !st.connected && (
          <button className="btn small" onClick={() => actions.setView('school')}>
            나이스 열러 가기
          </button>
        )}
        {st.available && (
          <button className="btn ghost small" onClick={() => void refresh()}>
            다시 확인
          </button>
        )}
      </div>
    </div>
  );
}

export const today = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const weekday = (day: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(day) ? `(${'일월화수목금토'[new Date(`${day}T00:00:00`).getDay()]})` : '');
/** 화면에서 먼저 검사해 이유를 바로 보여 준다 */
export const firstIssue = (r: { success: boolean; error?: { issues: { message: string }[] } }): string => (r.success ? '' : (r.error?.issues.find((i) => /[가-힣]/.test(i.message))?.message ?? '빠진 칸이 있어요.'));
