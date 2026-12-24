/** 예약 작업 — 아침 브리핑과 정기 업무(매주 금요일 주간 정리 등) */
import { useEffect, useState } from 'react';
import { DAY_NAMES, type TriggerInput, type TriggerView } from '@core/triggers';
import { errMsg } from '@core/util';
import { api, toast, useStore } from '../store';
import { Badge } from './common';

export const when = (t: TriggerView) => `${[1, 2, 3, 4, 5].every((d) => t.days.includes(d)) && t.days.length === 5 ? '평일' : t.days.map((d) => DAY_NAMES[d]).join('·')} ${t.time}`;

function TriggerEditor(props: { initial?: TriggerView; onDone(list?: TriggerView[]): void }) {
  const agents = useStore((s) => s.snap?.agents ?? []);
  const init = props.initial;
  const [name, setName] = useState(init?.name ?? '');
  const [time, setTime] = useState(init?.time ?? '08:00');
  const [days, setDays] = useState<number[]>(init?.days ?? [1, 2, 3, 4, 5]);
  const [text, setText] = useState(init?.text ?? '');
  const [agentId, setAgentId] = useState(init?.agentId ?? '');
  const [busy, setBusy] = useState(false);
  const kind = init?.kind ?? 'task';
  const save = async () => {
    setBusy(true);
    try {
      const input: TriggerInput = { id: init?.id, name, kind, time, days, enabled: init?.enabled ?? true };
      if (kind === 'task') {
        input.text = text;
        if (agentId) input.agentId = agentId;
      }
      props.onDone(await api().saveTrigger(input));
      toast('ok', '예약을 저장했어요.');
    } catch (e) {
      toast('err', errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="trigger-edit stack">
      <label>
        이름
        <input className="input" value={name} maxLength={30} disabled={!!init?.builtin} onChange={(e) => setName(e.target.value)} placeholder="예: 월요일 주간 계획" />
      </label>
      <div className="row">
        <label>
          시각
          <input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
        <fieldset className="days">
          <legend>요일</legend>
          {DAY_NAMES.map((d, i) => (
            <label key={d} className="day-chip">
              <input type="checkbox" checked={days.includes(i)} onChange={(e) => setDays(e.target.checked ? [...days, i] : days.filter((x) => x !== i))} />
              {d}
            </label>
          ))}
        </fieldset>
      </div>
      {kind === 'task' && (
        <>
          <label>
            요청문 (예약 시각에 이대로 접수돼요)
            <textarea className="input" rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} placeholder="예: 이번 주 학급 행사와 제출할 서류를 목록으로 정리해 줘." />
          </label>
          <label>
            담당
            <select className="input" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              <option value="">자동 배정</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.role})
                </option>
              ))}
            </select>
          </label>
          <p className="muted small">학생 실명·인증정보는 넣지 마세요. 예약 업무도 결과물은 초안이고, 외부로 보내는 일은 늘 선생님 승인을 거쳐요.</p>
        </>
      )}
      <div className="row">
        <button className="btn small" disabled={busy} onClick={() => void save()}>
          저장
        </button>
        <button className="btn ghost small" onClick={() => props.onDone()}>
          닫기
        </button>
      </div>
    </div>
  );
}

export function TriggersPanel() {
  const platform = useStore((s) => s.snap?.platform);
  const [list, setList] = useState<TriggerView[]>([]);
  const [edit, setEdit] = useState<string | 'new' | null>(null);
  const reload = () => void api().listTriggers().then(setList).catch(() => undefined);
  useEffect(reload, []);
  const toggle = async (t: TriggerView) => {
    try {
      setList(await api().saveTrigger({ id: t.id, name: t.name, kind: t.kind, time: t.time, days: t.days, text: t.text, agentId: t.agentId, enabled: !t.enabled }));
    } catch (e) {
      toast('err', errMsg(e));
    }
  };
  return (
    <section className="panel">
      <h2>예약 작업</h2>
      <p className="muted small">
        정해진 시각에 브리핑을 만들거나 업무를 접수해요. {platform === 'web' ? '웹 데모에서는 이 탭이 열려 있을 때만 돌아요.' : '창을 닫아도 알림 영역(트레이)에 남아 있으면 계속 돌아요. 컴퓨터가 꺼져 있던 예약은 3시간 안에 켜면 늦게라도 한 번 돌려요.'}
      </p>
      <ul className="trigger-list">
        {list.map((t) => (
          <li key={t.id}>
            <div className="row between">
              <div>
                <strong>{t.name}</strong> <Badge kind={t.kind === 'briefing' ? 'info' : 'ok'}>{t.kind === 'briefing' ? '브리핑' : '업무 접수'}</Badge>
                <div className="muted small">
                  {when(t)}
                  {t.enabled && t.next ? ` · 다음: ${new Date(t.next).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}
                  {t.lastRun ? ` · 마지막: ${new Date(t.lastRun).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}
                </div>
              </div>
              <div className="row">
                <label className="switch small">
                  <input type="checkbox" checked={t.enabled} onChange={() => void toggle(t)} aria-label={`${t.name} 켜기`} /> {t.enabled ? '켜짐' : '꺼짐'}
                </label>
                <button
                  className="link small"
                  onClick={() =>
                    void api()
                      .runTrigger(t.id)
                      .then(() => {
                        toast('ok', `${t.name}: 지금 실행했어요.`);
                        reload();
                      })
                      .catch((e: unknown) => toast('err', errMsg(e)))
                  }
                >
                  지금 실행
                </button>
                <button className="link small" onClick={() => setEdit(edit === t.id ? null : t.id)}>
                  고치기
                </button>
                {!t.builtin && (
                  <button
                    className="link small danger"
                    onClick={() => {
                      if (!confirm(`'${t.name}' 예약을 지울까요?`)) return;
                      void api().deleteTrigger(t.id).then(setList).catch((e: unknown) => toast('err', errMsg(e)));
                    }}
                  >
                    지우기
                  </button>
                )}
              </div>
            </div>
            {t.kind === 'task' && t.text && edit !== t.id && <p className="small muted trigger-text">{t.text}</p>}
            {edit === t.id && (
              <TriggerEditor
                initial={t}
                onDone={(l) => {
                  if (l) setList(l);
                  setEdit(null);
                }}
              />
            )}
          </li>
        ))}
      </ul>
      {edit === 'new' ? (
        <TriggerEditor
          onDone={(l) => {
            if (l) setList(l);
            setEdit(null);
          }}
        />
      ) : (
        <button className="btn ghost small" onClick={() => setEdit('new')}>
          + 예약 업무 추가
        </button>
      )}
    </section>
  );
}

/** 텔레그램 알림 (데스크톱) — 봇 토큰은 암호화 저장, 업무 제목은 비식별 상태로만 보낸다 */
export function TelegramCard() {
  const settings = useStore((s) => s.snap?.settings);
  const [hasToken, setHasToken] = useState<boolean | null>(null);
  const [token, setToken] = useState('');
  const [chat, setChat] = useState(settings?.telegramChatId ?? '');
  useEffect(() => {
    void api().hasSecret?.('telegramToken').then(setHasToken);
  }, []);
  if (!settings || !api().setSecret) return null;
  const saveToken = async () => {
    try {
      await api().setSecret!('telegramToken', token);
      setToken('');
      setHasToken(true);
      toast('ok', '봇 토큰을 이 컴퓨터에 암호화해 저장했어요.');
    } catch (e) {
      toast('err', errMsg(e));
    }
  };
  const patch = (p: Partial<typeof settings>) => void api().updateSettings(p).catch((e: unknown) => toast('err', errMsg(e)));
  return (
    <section className="panel">
      <h2>휴대폰 알림 (텔레그램, 선택)</h2>
      <p className="muted small">
        승인 대기·완료·막힘·아침 브리핑을 텔레그램으로도 받아요. 보내는 글은 <strong>비식별 상태</strong>(학생 실명 없이)이고, 데모 모드에서는 보내지 않아요. 내 텔레그램 봇(@BotFather에서 만든 봇)의 토큰과 나와의 대화방 번호가 필요해요.
      </p>
      <div className="row">
        <input type="password" className="input grow" value={token} maxLength={120} placeholder={hasToken ? '저장됨 — 바꾸려면 새 토큰 입력' : '봇 토큰 (123456:ABC…)'} aria-label="텔레그램 봇 토큰" autoComplete="off" onChange={(e) => setToken(e.target.value)} />
        <button className="btn ghost small" disabled={token.trim().length < 20} onClick={() => void saveToken()}>
          토큰 저장
        </button>
      </div>
      <div className="row">
        <input className="input grow" value={chat} maxLength={21} placeholder="대화방 번호 (예: 123456789)" aria-label="텔레그램 대화방 번호" onChange={(e) => setChat(e.target.value.replace(/[^\d-]/g, ''))} onBlur={() => chat !== settings.telegramChatId && patch({ telegramChatId: chat })} />
        <label className="switch small">
          <input type="checkbox" checked={settings.telegramNotify} disabled={!hasToken || !settings.telegramChatId} onChange={(e) => patch({ telegramNotify: e.target.checked })} /> 알림 보내기
        </label>
        <button
          className="btn ghost small"
          disabled={!hasToken || !settings.telegramChatId}
          onClick={() =>
            void api()
              .testTelegram?.()
              .then(() => toast('ok', '시험 알림을 보냈어요. 텔레그램을 확인해 보세요.'))
              .catch((e: unknown) => toast('err', errMsg(e)))
          }
        >
          시험 알림
        </button>
      </div>
    </section>
  );
}
