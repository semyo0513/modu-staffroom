import { LoginPanel } from './LoginPanel';
import { NeisPanel } from './NeisPanel';
import { SchoolCardPanel } from './SchoolCard';

/** 학교 탭 — 왼쪽: 학교 선택·정보, 업무 시스템 로그인 / 오른쪽: 급식·시간표·학사일정 */
export function SchoolPanel() {
  return (
    <div className="school-grid">
      <div className="school-col">
        <SchoolCardPanel />
        <LoginPanel />
      </div>
      <div className="school-col wide">
        <NeisPanel />
      </div>
    </div>
  );
}
