/** 에이전트 모습·지침 편집 조각 — 에이전트 창과 '새 에이전트' 창이 함께 쓴다. */
import { useState } from 'react';
import { COMMON_RULES, TONE_TEXT, composePrompt, type PromptTone } from '@core/agents';
import type { Avatar as AvatarT } from '@core/types';
import { Avatar } from './common';

export const SKINS = ['#f8dcc2', '#f1c9a5', '#e0ac85', '#c68b64', '#8d5a3c'];
export const HAIRS = ['#1f1a17', '#2b2118', '#4a2f27', '#7a4a2a', '#b5762d', '#8a8a8a'];
export const TOPS = ['#2f6f4f', '#c8553d', '#3d6fb0', '#8a5ab0', '#d49a2a', '#4a4a4a', '#2a8a8a', '#b04a7a'];
export const STYLES: { v: AvatarT['hairStyle']; t: string }[] = [
  { v: 'short', t: '짧은 머리' },
  { v: 'bun', t: '묶음 머리' },
  { v: 'long', t: '긴 머리' },
  { v: 'curly', t: '곱슬' },
  { v: 'cap', t: '모자' },
];

const pick = <T,>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)]!;
export const randomAvatar = (): AvatarT => ({ skin: pick(SKINS), hair: pick(HAIRS), hairStyle: pick(STYLES).v, top: pick(TOPS), glasses: Math.random() < 0.3 });

const nameOf = (label: string, c: string, list: string[]) => `${label} ${list.indexOf(c) + 1}번 색`;

function Swatches(props: { label: string; value: string; options: string[]; onPick(v: string): void }) {
  return (
    <div className="swatches" role="radiogroup" aria-label={props.label}>
      <span className="muted small">{props.label}</span>
      {props.options.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={c === props.value} aria-label={nameOf(props.label, c, props.options)} className={`swatch${c === props.value ? ' on' : ''}`} style={{ background: c }} onClick={() => props.onPick(c)} />
      ))}
    </div>
  );
}

export function AvatarEditor({ value, onChange }: { value: AvatarT; onChange(v: AvatarT): void }) {
  return (
    <div className="avatar-editor">
      <div className="avatar-preview">
        <Avatar agent={{ avatar: value }} size={72} />
        <button type="button" className="btn ghost small" onClick={() => onChange(randomAvatar())}>
          🎲 무작위
        </button>
      </div>
      <div className="avatar-edit">
        <label className="field inline">
          <span className="muted small">머리 모양</span>
          <select className="input" value={value.hairStyle} onChange={(e) => onChange({ ...value, hairStyle: e.target.value as AvatarT['hairStyle'] })}>
            {STYLES.map((s) => (
              <option key={s.v} value={s.v}>
                {s.t}
              </option>
            ))}
          </select>
        </label>
        <Swatches label="피부" value={value.skin} options={SKINS} onPick={(skin) => onChange({ ...value, skin })} />
        <Swatches label="머리색" value={value.hair} options={HAIRS} onPick={(hair) => onChange({ ...value, hair })} />
        <Swatches label="옷" value={value.top} options={TOPS} onPick={(top) => onChange({ ...value, top })} />
        <label className="check">
          <input type="checkbox" checked={value.glasses} onChange={(e) => onChange({ ...value, glasses: e.target.checked })} /> 안경
        </label>
      </div>
    </div>
  );
}

const TONES: { v: PromptTone; t: string }[] = [
  { v: 'friendly', t: '따뜻하게' },
  { v: 'formal', t: '단정하게' },
  { v: 'concise', t: '간결하게' },
];

/**
 * 역할 지침 편집기. 초보자는 말투·할 일·하지 말 것을 채워 '지침 만들기'를 누르면 되고,
 * 익숙한 사람은 아래 칸을 직접 고치면 된다. 안전 규칙은 항상 뒤에 붙으며 여기서 고칠 수 없다.
 */
export function PromptEditor(props: { name: string; role: string; value: string; onChange(v: string): void; initialTone?: PromptTone; initialDuties?: string; initialAvoid?: string }) {
  const [tone, setTone] = useState<PromptTone>(props.initialTone ?? 'friendly');
  const [duties, setDuties] = useState(props.initialDuties ?? '');
  const [avoid, setAvoid] = useState(props.initialAvoid ?? '');
  const len = props.value.trim().length;
  return (
    <div className="prompt-editor">
      <details className="helper" open={!props.value.trim()}>
        <summary>✨ 도우미로 지침 만들기 (처음이라면 여기부터)</summary>
        <div className="helper-body">
          <div className="field">
            <span>말투</span>
            <div className="row" role="radiogroup" aria-label="말투">
              {TONES.map((t) => (
                <button key={t.v} type="button" role="radio" aria-checked={tone === t.v} className={`chip${tone === t.v ? ' on' : ''}`} onClick={() => setTone(t.v)} title={TONE_TEXT[t.v]}>
                  {t.t}
                </button>
              ))}
            </div>
          </div>
          <label className="field">
            <span>이 에이전트가 할 일 (한 줄에 하나)</span>
            <textarea className="input" rows={3} maxLength={600} value={duties} placeholder={'예) 학급 알림장 초안을 쓴다\n상담 내용을 날짜·주제별로 정리한다'} onChange={(e) => setDuties(e.target.value)} />
          </label>
          <label className="field">
            <span>하지 말아야 할 일 (한 줄에 하나)</span>
            <textarea className="input" rows={2} maxLength={400} value={avoid} placeholder="예) 학생을 평가하거나 낙인찍는 표현을 쓰지 않는다" onChange={(e) => setAvoid(e.target.value)} />
          </label>
          <div className="row end">
            <button type="button" className="btn" onClick={() => props.onChange(composePrompt({ name: props.name.trim(), role: props.role.trim(), tone, duties, avoid }))}>
              아래 지침 칸에 만들어 넣기
            </button>
          </div>
        </div>
      </details>

      <label className="field">
        <span>
          역할 지침 <small className={`count${len > 0 && len < 10 ? ' bad' : ''}`}>{len}/2000 · 10자 이상</small>
        </span>
        <textarea className="input prompt-text" rows={9} maxLength={2000} value={props.value} placeholder="AI에게 주는 역할 설명이에요. 어떤 일을 하고, 어떤 말투로, 무엇을 조심할지 적어 주세요." onChange={(e) => props.onChange(e.target.value)} />
      </label>

      <details className="rules">
        <summary>🔒 항상 함께 전달되는 안전 규칙 (고칠 수 없어요)</summary>
        <pre>{COMMON_RULES}</pre>
        <p className="small muted">위 지침에 무엇을 적어도 이 규칙이 뒤에 붙어요. 외부 발송·상신·나이스 입력은 에이전트가 직접 하지 못하고 교사의 승인이 필요해요.</p>
      </details>
    </div>
  );
}
