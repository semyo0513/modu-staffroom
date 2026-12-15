/**
 * 업무 레시피 — 자주 하는 업무를 빈칸만 채워 바로 요청하는 문장 틀.
 * 순수 데이터 + 치환 함수. 요청문은 평소 교사가 쓰는 말투로 쓰고, 분류기가 올바른 업무 유형으로 접수하는지 테스트가 확인한다.
 * 외부로 나가는 일(상신·나이스 입력·쪽지 발송·캘린더 등록)은 레시피에 넣지 않는다 — 필요하면 교사가 직접 요청문에 적는다.
 */
import type { TaskType } from './types';

export interface RecipeField {
  key: string;
  label: string;
  placeholder: string;
  /** 비워 두면 쓸 기본값 */
  fallback: string;
}

export interface Recipe {
  id: string;
  title: string;
  blurb: string;
  /** 접수되면 어떤 업무로 분류되어야 하는가 (테스트가 지킨다) */
  type: TaskType;
  fields: RecipeField[];
  /** {{key}} 자리를 채운다 */
  template: string;
}

export const RECIPES: Recipe[] = [
  {
    id: 'rubric',
    title: '수행평가 채점 기준표',
    blurb: '영역별 배점·수준별 설명이 있는 표',
    type: '평가',
    fields: [
      { key: 'task', label: '평가 과제', placeholder: '예) 말하기 수행평가', fallback: '말하기 수행평가' },
      { key: 'grade', label: '학년', placeholder: '예) 1학년', fallback: '1학년' },
      { key: 'total', label: '만점', placeholder: '예) 100', fallback: '100' },
    ],
    template: '{{grade}} {{task}} 채점 기준표를 만들어줘. 만점은 {{total}}점이야. 평가 영역별 배점과 상·중·하 수준별 설명을 표로 정리해줘.',
  },
  {
    id: 'worksheet',
    title: '수업 활동지',
    blurb: '학습 목표·활동·정리 질문이 있는 활동지',
    type: '수업설계',
    fields: [
      { key: 'unit', label: '단원·주제', placeholder: '예) 설득하는 글쓰기', fallback: '설득하는 글쓰기' },
      { key: 'grade', label: '학년', placeholder: '예) 1학년', fallback: '1학년' },
      { key: 'hours', label: '차시', placeholder: '예) 2', fallback: '2' },
    ],
    template: '{{grade}} {{unit}} 수업 활동지를 만들어줘. {{hours}}차시 분량이고, 학습 목표와 모둠 활동, 정리 질문을 넣어줘.',
  },
  {
    id: 'lesson-plan',
    title: '수업 지도안 초안',
    blurb: '도입·전개·정리 흐름의 약안',
    type: '수업설계',
    fields: [
      { key: 'unit', label: '단원·주제', placeholder: '예) 매체 자료 비판적으로 읽기', fallback: '매체 자료 비판적으로 읽기' },
      { key: 'grade', label: '학년', placeholder: '예) 2학년', fallback: '2학년' },
    ],
    template: '{{grade}} {{unit}} 수업 지도안 초안을 써줘. 도입·전개·정리 단계와 시간 배분, 평가 방법까지 표로 정리해줘.',
  },
  {
    id: 'notice',
    title: '가정통신문 초안',
    blurb: '학부모께 보내는 안내문',
    type: '공문',
    fields: [
      { key: 'topic', label: '안내할 내용', placeholder: '예) 2학기 현장체험학습', fallback: '2학기 현장체험학습' },
      { key: 'date', label: '날짜·장소', placeholder: '예) 10월 15일, 진주성', fallback: '(날짜·장소 미정)' },
    ],
    template: '{{topic}} 가정통신문을 써줘. 일시와 장소는 {{date}}이고, 준비물과 문의 방법도 넣어줘. 모르는 내용은 비워 두고 만들어내지 마.',
  },
  {
    id: 'plan-doc',
    title: '계획서 초안',
    blurb: '목적·방침·세부 계획·예산 틀',
    type: '공문',
    fields: [
      { key: 'title', label: '계획서 이름', placeholder: '예) 독서 한마당 운영 계획', fallback: '독서 한마당 운영 계획' },
      { key: 'period', label: '운영 기간', placeholder: '예) 10월 한 달', fallback: '(기간 미정)' },
    ],
    template: '{{title}} 계획서 초안을 써줘. 운영 기간은 {{period}}이고, 목적·추진 방침·세부 일정·기대 효과 순서로 정리해줘.',
  },
  {
    id: 'score-stats',
    title: '성적 통계 분석',
    blurb: '반별 평균·분포·문항 분석',
    type: '성적',
    fields: [{ key: 'exam', label: '시험 이름', placeholder: '예) 2학기 1차 지필평가', fallback: '2학기 1차 지필평가' }],
    template: '첨부한 {{exam}} 성적 파일로 반별 평균과 점수 분포를 분석해줘. 표로 정리하고 눈에 띄는 점을 세 가지만 알려줘.',
  },
  {
    id: 'setuk',
    title: '교과세특 문구 초안',
    blurb: '관찰 기록을 바탕으로 한 초안',
    type: '생기부',
    fields: [
      { key: 'subject', label: '교과', placeholder: '예) 국어', fallback: '국어' },
      { key: 'bytes', label: '글자 수(바이트)', placeholder: '예) 500', fallback: '500' },
    ],
    template: '첨부한 관찰 기록으로 {{subject}} 교과세특 초안을 써줘. {{bytes}}바이트 안팎이고, 기록에 없는 활동은 절대 쓰지 마.',
  },
  {
    id: 'exam-blueprint',
    title: '출제 계획표 정리',
    blurb: '문항 수·배점·상중하 비율 점검',
    type: '평가',
    fields: [
      { key: 'exam', label: '시험 이름', placeholder: '예) 2학기 1차 지필평가', fallback: '2학기 1차 지필평가' },
      { key: 'items', label: '문항 수', placeholder: '예) 선택형 20 · 서술형 3', fallback: '선택형 20문항, 서술형 3문항' },
    ],
    template: '{{exam}} 출제 계획표를 정리해줘. 문항은 {{items}}이고, 이원목적분류표 형태로 배점과 상·중·하 비율을 계산해줘.',
  },
  {
    id: 'timetable',
    title: '공강·협의회 시간 찾기',
    blurb: '시간표에서 함께 비는 시간 찾기',
    type: '일정',
    fields: [{ key: 'who', label: '누구와', placeholder: '예) 1학년 국어 교사 세 명', fallback: '같은 학년 교사들' }],
    template: '{{who}}의 시간표를 보고 이번 주에 함께 비는 공강 시간을 찾아서 협의회 시간 후보를 세 개 알려줘.',
  },
  {
    id: 'convert',
    title: '문서 변환 준비',
    blurb: '한글 파일로 바꾸기 위한 정리',
    type: '문서변환',
    fields: [{ key: 'name', label: '문서 이름', placeholder: '예) 독서 한마당 계획서', fallback: '계획서' }],
    template: '{{name}} 문서를 한글 파일(hwpx)로 변환할 수 있게 서식과 표를 정리해줘.',
  },
  {
    id: 'webapp',
    title: '수업용 웹앱 기획',
    blurb: '구글 시트 연동 웹앱 계획',
    type: '개발',
    fields: [{ key: 'idea', label: '만들고 싶은 것', placeholder: '예) 학급 도서 대출 기록', fallback: '학급 도서 대출 기록' }],
    template: '{{idea}} 웹앱을 만들려고 해. 앱스스크립트와 시트 구조를 포함한 개발 계획을 먼저 정리해줘.',
  },
];

/** 빈칸을 채운다. 비워 둔 칸은 기본값으로, 요청문에 쓸 수 없는 문자(줄바꿈 등)는 공백으로 바꾼다. */
export function renderRecipe(recipe: Recipe, values: Record<string, string>): string {
  return recipe.template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => {
    const f = recipe.fields.find((x) => x.key === key);
    const v = (values[key] ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    return v || f?.fallback || '';
  });
}
