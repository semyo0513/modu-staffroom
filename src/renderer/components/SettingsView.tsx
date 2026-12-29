import { useEffect, useState } from 'react';
import type { EngineId, SettingsPatch } from '@core/types';
import { DEFAULT_GEMINI_MODEL, GEMINI_MODEL_EXAMPLES, GEMINI_MODEL_RULE, isGeminiModelName, normalizeGeminiModel } from '@core/gemini-model';
import { errMsg } from '@core/util';
import { api, actions, toast, useStore } from '../store';
import { Badge, ENGINE_NAME } from './common';
import { ClaudeAccountCard } from './ClaudeAccountCard';
import { SkillsPanel } from './SkillsPanel';
import { HwpCard } from './HwpCard';
import { ChecksCard } from './ChecksCard';
import { DepartmentsPanel } from './DepartmentsPanel';
import { TelegramCard, TriggersPanel } from './TriggersPanel';

export function SettingsView() {
  const snap = useStore((s) => s.snap);
  const theme = useStore((s) => s.theme);
  const [claudeBin, setClaudeBin] = useState('');
  const [ollamaUrl, setOllamaUrl] = useState('');
  const [geminiModel, setGeminiModel] = useState('');
  const [key, setKey] = useState('');
  const [hasKey, setHasKey] = useState(false);

  const settings = snap?.settings;
  useEffect(() => {
    if (settings) {
      setClaudeBin(settings.claudeBin);
      setOllamaUrl(settings.ollamaUrl);
    }
  }, [settings?.claudeBin, settings?.ollamaUrl]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (settings) setGeminiModel(settings.geminiModel);
  }, [settings?.geminiModel]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    void api().hasSecret?.('gemini').then(setHasKey, () => undefined);
  }, []);

  if (!snap || !settings) return null;
  const web = snap.platform === 'web';
  const patch = async (p: SettingsPatch) => {
    try {
      await api().updateSettings(p);
    } catch (e) {
      toast('err', errMsg(e));
    }
  };
  const model = normalizeGeminiModel(geminiModel);
  const modelOk = isGeminiModelName(model);
  const saveModel = async (name: string) => {
    try {
      const s = await api().updateSettings({ geminiModel: name });
      setGeminiModel(s.geminiModel);
      toast('ok', s.geminiModel === name ? `Gemini 모델을 ${name}(으)로 저장했어요.` : `${name}은(는) 종료된 모델이라 ${s.geminiModel}(으)로 저장했어요.`);
    } catch (e) {
      toast('err', errMsg(e));
    }
  };
  const refresh = async () => {
    try {
      const engines = await api().refreshEngines();
      actions.replaceSnapshot({ ...snap, engines });
    } catch (e) {
      toast('err', errMsg(e));
    }
  };

  return (
    <div className="settings">
      {!web && <ChecksCard />}
      <section className="panel">
        <h2>실행 방식</h2>
        <label className="switch-row">
          <input type="checkbox" checked={settings.demoMode} disabled={web} onChange={(e) => void patch({ demoMode: e.target.checked })} />
          <span>
            <strong>데모 모드</strong>
            <small>{web ? '웹 데모에서는 항상 켜져 있어요. 실제 AI는 데스크톱 앱에서 연결할 수 있어요.' : '켜면 실제 AI를 쓰지 않고 모의 응답으로 동작해요. 외부로 아무것도 전송되지 않아요.'}</small>
          </span>
        </label>
        <label className="switch-row">
          <input type="checkbox" checked={settings.offlineMode} onChange={(e) => void patch({ offlineMode: e.target.checked })} />
          <span>
            <strong>외부 전송 차단 모드</strong>
            <small>켜면 학생 개인정보 업무는 이 컴퓨터 안의 로컬 엔진(Ollama)으로만 처리해요. 로컬 엔진이 없으면 해당 업무는 막혀요.</small>
          </span>
        </label>
        <label className="field">
          <span>기본 AI 엔진</span>
          <select className="input" value={settings.defaultEngine} disabled={settings.demoMode} onChange={(e) => void patch({ defaultEngine: e.target.value as EngineId })}>
            {(['claude-cli', 'codex', 'gemini', 'ollama'] as const).map((id) => (
              <option key={id} value={id}>
                {ENGINE_NAME[id]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>검수 반려 시 다시 쓰는 횟수</span>
          <select className="input" value={settings.reviewRounds} onChange={(e) => void patch({ reviewRounds: Number(e.target.value) })}>
            {[0, 1, 2, 3].map((n) => (
              <option key={n} value={n}>
                {n}회
              </option>
            ))}
          </select>
        </label>
        <label className="switch-row">
          <input type="checkbox" checked={settings.aiReview} onChange={(e) => void patch({ aiReview: e.target.checked })} />
          <span>
            <strong>AI 검수</strong>
            <small>규칙 점검을 통과한 초안을 검수 에이전트가 AI로 한 번 더 읽어요(빠진 내용·근거 없는 단정·계산 오류). 실제 엔진에서만 동작하고 토큰을 더 써요.</small>
          </span>
        </label>
        {!web && (
          <label className="switch-row">
            <input type="checkbox" checked={settings.keepInTray} onChange={(e) => void patch({ keepInTray: e.target.checked })} />
            <span>
              <strong>창을 닫아도 알림 영역에서 계속 실행</strong>
              <small>예약 작업(아침 브리핑 등)이 정해진 시각에 돌아가요. 완전히 끄려면 알림 영역 아이콘에서 [끝내기]를 누르세요.</small>
            </span>
          </label>
        )}
      </section>

      <DepartmentsPanel />
      <SkillsPanel />
      <TriggersPanel />
      {!web && <TelegramCard />}
      {!web && <HwpCard />}

      <section className="panel">
        <h2>엔진 연결 상태</h2>
        <table className="table">
          <thead>
            <tr>
              <th>엔진</th>
              <th>상태</th>
              <th>데이터 전송</th>
            </tr>
          </thead>
          <tbody>
            {(['claude-cli', 'codex', 'gemini', 'ollama', 'mock'] as const).map((id) => {
              const e = snap.engines[id];
              return (
                <tr key={id}>
                  <td>{ENGINE_NAME[id]}</td>
                  <td>
                    {e?.ok ? <Badge kind="ok">사용 가능</Badge> : <Badge kind="err">사용 불가</Badge>}
                    {!e?.ok && e?.reason && <small className="muted"> {e.reason}</small>}
                  </td>
                  <td>{e?.external ? '외부로 전송' : '이 컴퓨터 안'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <button className="btn ghost" onClick={() => void refresh()}>
          다시 확인
        </button>
      </section>

      {!web && <ClaudeAccountCard />}

      {!web && (
        <section className="panel">
          <h2>연결 설정 (데스크톱)</h2>
          <label className="field">
            <span>Claude Code 실행 파일 (claude 또는 claude.cmd 경로)</span>
            <div className="row">
              <input className="input grow" value={claudeBin} onChange={(e) => setClaudeBin(e.target.value)} />
              <button className="btn" onClick={() => void patch({ claudeBin })}>
                저장
              </button>
            </div>
          </label>
          <label className="field">
            <span>Ollama 주소 (이 컴퓨터가 아니면 외부 엔진으로 취급해요)</span>
            <div className="row">
              <input className="input grow" value={ollamaUrl} onChange={(e) => setOllamaUrl(e.target.value)} />
              <button className="btn" onClick={() => void patch({ ollamaUrl })}>
                저장
              </button>
            </div>
          </label>
          {api().setSecret && (
            <label className="field">
              <span>Gemini API 키 {hasKey && <Badge kind="ok">저장됨</Badge>}</span>
              <div className="row">
                <input className="input grow" type="password" autoComplete="off" value={key} placeholder={hasKey ? '새 키로 바꾸려면 입력' : 'API 키 입력'} onChange={(e) => setKey(e.target.value)} />
                <button
                  className="btn"
                  disabled={!key.trim()}
                  onClick={() =>
                    void api()
                      .setSecret?.('gemini', key.trim())
                      .then(() => {
                        setKey('');
                        setHasKey(true);
                        toast('ok', '안전하게 저장했어요. 화면에는 다시 표시되지 않아요.');
                      })
                      .catch((e) => toast('err', errMsg(e)))
                  }
                >
                  저장
                </button>
              </div>
              <small className="muted">운영체제 보안 저장소로 암호화해 보관해요. 화면으로 되돌려 보내지 않아요.</small>
            </label>
          )}
          <div className="field">
            <label htmlFor="gemini-model">Gemini 모델 이름</label>
            <div className="row">
              <input
                id="gemini-model"
                className="input grow"
                list="gemini-models"
                maxLength={80}
                autoComplete="off"
                spellCheck={false}
                value={geminiModel}
                placeholder={DEFAULT_GEMINI_MODEL}
                aria-invalid={!modelOk}
                aria-describedby="gemini-model-help"
                onChange={(e) => setGeminiModel(e.target.value)}
              />
              <datalist id="gemini-models">
                {GEMINI_MODEL_EXAMPLES.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
              <button className="btn" disabled={!modelOk || model === settings.geminiModel} onClick={() => void saveModel(model)}>
                저장
              </button>
              {settings.geminiModel !== DEFAULT_GEMINI_MODEL && (
                <button className="btn ghost" onClick={() => void saveModel(DEFAULT_GEMINI_MODEL)}>
                  기본값으로
                </button>
              )}
            </div>
            <small id="gemini-model-help" className={modelOk ? 'muted' : 'field-err'} role={modelOk ? undefined : 'alert'}>
              {modelOk ? '모델마다 요금과 답변 품질이 달라요. 이름의 형식만 확인하니, 실제로 있는 모델인지는 구글 안내에서 확인해 주세요.' : GEMINI_MODEL_RULE}
            </small>
          </div>
          {api().pickWorkspace && (
            <div className="field">
              <span>작업 폴더</span>
              <div className="row">
                <code className="grow">{settings.workspaceDir || '(기본 위치)'}</code>
                <button className="btn" onClick={() => void api().pickWorkspace?.().then((p) => p && toast('ok', '작업 폴더를 바꿨어요. 앱을 다시 시작하면 적용돼요.'))}>
                  폴더 선택
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      <section className="panel">
        <h2>토큰 사용량</h2>
        <p className="small">
          오늘 {snap.usage.total.toLocaleString('ko-KR')}토큰 사용 · 하루 한도 {settings.dailyTokenBudget > 0 ? `${settings.dailyTokenBudget.toLocaleString('ko-KR')}토큰` : '없음'}
        </p>
        <div className="row">
          <button className="btn" onClick={() => actions.setOverlay('usage')}>
            사용량 자세히 보기·한도 바꾸기
          </button>
        </div>
      </section>

      <section className="panel">
        <h2>학교·업무 시스템</h2>
        <p className="small muted">학교 선택(나이스 코드 자동 입력), 급식·시간표·학사일정, 에듀파인·나이스·교데통 자동 로그인은 ‘학교’ 화면에 있어요.</p>
        <div className="row">
          <button className="btn" onClick={() => actions.openSchool('meal')}>
            학교 화면 열기
          </button>
        </div>
      </section>

      <section className="panel">
        <h2>화면</h2>
        <div className="row">
          <button className={`btn${theme === 'light' ? ' primary' : ' ghost'}`} onClick={() => actions.setTheme('light')}>
            라이트
          </button>
          <button className={`btn${theme === 'dark' ? ' primary' : ' ghost'}`} onClick={() => actions.setTheme('dark')}>
            다크
          </button>
        </div>
      </section>

      <section className="panel">
        <h2>안전 원칙</h2>
        <ul className="plain">
          <li>모든 결과물은 <strong>초안</strong>이에요. 최종 확정과 책임은 교사에게 있어요.</li>
          <li>학생 이름·학번·연락처는 AI에게 보내기 전에 <strong>[학생001]</strong> 같은 표시로 바뀌고, 최종본에서만 이 컴퓨터에서 복원돼요. 규칙 기반이라 완벽하지 않아요 — 자유 서술 속 정보는 검수와 교사 확인이 필요해요.</li>
          <li>발송·상신·나이스 입력·캘린더 등록은 에이전트가 직접 하지 못해요. 항상 미리보기를 보고 <strong>교사가 승인</strong>해야 실행돼요.</li>
          <li>비밀번호·API 키·인증서 정보가 보이면 업무를 접수하지 않아요.</li>
          <li>에듀파인·나이스에는 <strong>로그인까지만</strong> 도와요. 에이전트가 결재·입력·발송을 직접 하지 못하고, 이 버전은 승인해도 실제 발송이 일어나지 않아요(모의 실행).</li>
        </ul>
        <p className="small muted">모두의 교무실 v{snap.version} · {web ? '웹 데모' : '데스크톱'}</p>
      </section>
    </div>
  );
}
