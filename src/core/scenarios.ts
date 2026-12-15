/**
 * 데모 시나리오 — 웹 데모와 Electron 데모 모드에서 "예시 업무" 버튼으로 제공한다.
 * 모든 이름·점수는 가상의 값이며 실제 학생·교사와 무관하다.
 */
import type { AttachmentKind } from './types';

export interface DemoScenario {
  id: string;
  label: string;
  description: string;
  text: string;
  attachments: { name: string; kind: AttachmentKind; content: string }[];
}

const GRADES_CSV = `학번,이름,국어,수학,영어,과학
10301,김가나,88,76,91,82
10302,이다라,92,85,78,90
10303,박마바,67,71,80,65
10304,최사아,95,98,93,96
10305,정자차,74,62,70,68
10306,강카타,81,79,85,77
10307,조파하,58,66,61,70
10308,윤고노,89,90,87,92
10309,장도로,76,83,72,79
10310,임모보,84,74,90,81
`;

const TIMETABLE_CSV = `교사,요일,교시
한나나,월,1
한나나,월,2
한나나,월,3
한나나,화,4
한나나,수,5
한나나,목,1
한나나,금,6
오다다,월,1
오다다,화,2
오다다,화,4
오다다,수,5
오다다,수,6
오다다,목,3
오다다,금,2
서라라,월,2
서라라,월,5
서라라,화,1
서라라,수,2
서라라,목,4
서라라,목,5
서라라,금,1
서라라,금,6
`;

export const DEMO_SCENARIOS: DemoScenario[] = [
  {
    id: 'rubric',
    label: '수행평가 채점 기준표',
    description: '보람이 작성 → 한결이 배점 합계를 검산해 반려 → 재작성 후 통과',
    text: '2학기 말하기 수행평가 채점 기준표를 만들어줘. 만점은 100점이야.',
    attachments: [],
  },
  {
    id: 'grades',
    label: '성적 분석 (비식별)',
    description: '학생 이름·학번을 토큰으로 바꿔 분석하고, 최종본에서만 실명 복원',
    text: '1학년 3반 중간고사 성적을 분석해줘. 과목별 평균과 상위 학생도 보여줘.',
    attachments: [{ name: '1-3반_중간고사_가상데이터.csv', kind: 'csv', content: GRADES_CSV }],
  },
  {
    id: 'official',
    label: '공문 작성 + 발송 승인',
    description: '나래가 초안 → 한결 검수 → 발송 전 교사 승인(미리보기)',
    text: '2학기 교과협의회 개최 안내 공문 초안을 써서 교직원에게 발송해줘.',
    attachments: [],
  },
  {
    id: 'schedule',
    label: '공동 공강 찾기 + 캘린더 등록',
    description: '가람이 시간표에서 공강을 계산 → 캘린더 등록은 교사 승인 후',
    text: '세 선생님이 함께 협의회를 할 수 있는 공강을 찾아서 캘린더에 등록해줘.',
    attachments: [{ name: '교사_시간표_가상데이터.csv', kind: 'csv', content: TIMETABLE_CSV }],
  },
];
