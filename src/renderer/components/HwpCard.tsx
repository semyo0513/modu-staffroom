/** 한글(hwp) 저장 준비 상태 — 한컴오피스 설치 여부와 보안 승인 모듈 등록 */
import { useEffect, useState } from 'react';
import type { HwpStatus } from '@core/api';
import { errMsg } from '@core/util';
import { api, toast } from '../store';
import { Badge } from './common';

export function HwpCard() {
  const [st, setSt] = useState<HwpStatus | null>(null);
  useEffect(() => {
    void api().getHwpStatus?.().then(setSt).catch(() => setSt({ available: false, moduleRegistered: false }));
  }, []);
  if (!api().getHwpStatus) return null;
  return (
    <section className="panel">
      <h2>한글(hwp) 파일로 저장</h2>
      {!st ? (
        <p className="muted small">확인하는 중…</p>
      ) : !st.available ? (
        <p className="small">
          <Badge kind="err">한글 없음</Badge> 이 컴퓨터에서 한컴오피스 한글을 찾지 못했어요. 결과물은 <strong>Word로 저장</strong>한 뒤 한글에서 열어 주세요.
        </p>
      ) : (
        <>
          <p className="small">
            <Badge kind="ok">한글 있음</Badge> 업무 창의 <strong>한글로 저장</strong>으로 결과물을 .hwp 파일로 바꿀 수 있어요.
          </p>
          {st.moduleRegistered ? (
            <p className="small">
              <Badge kind="ok">승인 모듈 등록됨</Badge> "접근 허용" 창 없이 바로 바뀌어요.
            </p>
          ) : (
            <>
              <p className="small muted">보안 승인 모듈이 등록되어 있지 않아, 바꿀 때마다 한글이 "접근 허용" 창을 띄워요. 한컴에서 받은 FilePathCheckerModule.dll이 있으면 등록해 창 없이 바꿀 수 있어요.</p>
              <div className="row">
                <button
                  className="btn small"
                  onClick={() =>
                    void api()
                      .setupHwpModule?.()
                      .then((s) => {
                        setSt(s);
                        if (s.moduleRegistered) toast('ok', '승인 모듈을 등록했어요.');
                      })
                      .catch((e: unknown) => toast('err', errMsg(e)))
                  }
                >
                  승인 모듈 파일 골라 등록…
                </button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
