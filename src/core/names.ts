/**
 * 글 속에서 사람 이름을 찾는다 — "학생 정보 업무인가"를 판정하는 분류기(classify.ts)와
 * 실제로 가리는 비식별 서비스(pii.ts)가 같은 규칙을 쓰도록 한곳에 모았다.
 *
 * 방법: 사전 없이 "성씨 + 호칭·라벨"로 추정한다.
 *  - 이름: 변가람 / 성명 도하늘        (라벨)
 *  - 변가람 학생이 / 김가나 학부모님께  (학생·학부모)
 *  - 김가나 군이 / 김가나 양은         (군·양)
 *  - 김가나 어머님께 / 보호자 이다라    (보호자)
 *
 * 한계: 호칭 없이 이름만 나오거나("가람이가 울었다") 성을 뺀 이름은 대부분 찾지 못한다.
 *       명렬표(CSV)를 함께 첨부하면 명부의 이름은 호칭이 없어도 모두 가린다.
 */

export type PersonKind = '학생' | '보호자';

export interface FoundName {
  name: string;
  kind: PersonKind;
  /**
   * 이름이 거의 확실한가. false면 보통 낱말일 수도 있다("지원 학생").
   * 가릴 때는 모두 가리고, 학생 정보 업무인지 판정할 때는 확실한 것만 쓴다.
   */
  sure: boolean;
}

/* ───────── 성씨 ───────── */

/** 흔한 성씨 — 두 글자 이름(성 1 + 이름 1)도 인정한다 */
const COMMON = new Set('김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노하곽성차주우구민나진지엄채원천방공현');
/** 드문 성씨 — 보통 낱말의 첫 글자와 자주 겹쳐서 세 글자 이름(성 1 + 이름 2)일 때만 인정한다 */
const RARE = new Set('변염여추도소석선설마길연위표명기반왕금옥육인맹제모탁국어은편용예경봉사부함가복태목형계피두감음빈동온호범좌팽승간상시갈단');
/** 두 글자 성씨 — 이름까지 세~네 글자 */
const COMPOUND = ['남궁', '황보', '제갈', '사공', '선우', '서문', '독고'];

/* ───────── 이름이 아닌 낱말 ───────── */

const words = (s: string) => new Set(s.trim().split(/\s+/));

/** 성씨로 시작하지만 이름이 아닌 두 글자 낱말 (학교 문서에서 "학생·학부모·보호자" 앞에 오는 말 위주) */
const NOT_NAMES_2 = words(`
  우리 모든 해당 담당 다른 어떤 전체 같은 신입 재학 졸업 일부 각각 본교 이번 다음 지난 새로 한국 문제
  고등 중등 초등 대학 전학 유학 일반 장애 하위 상위 우수 신규 외국 국내 남학 여학 학급
  지각 지금 지도 지명 지목 지방 지역 지적 지정 지체 지침 진급 진단 진로 진료 진술 진학 진행 진짜
  정규 정기 정보 정상 정시 정식 정신 정지 정책 정치 정확 정말 정도 조금 조기 조리 조별 조사 조손 조장 조치 조퇴 조회 조건
  주간 주관 주말 주민 주번 주변 주소 주요 주의 주인 주장 주제 주중 주최 차기 차년 차례 차별 차상 차이 차후 채용 채점 채택
  천재 최근 최다 최대 최상 최소 최신 최우 최저 최종 최초 최하 최고 하교 하급 하나 하는 하단 하던 하루 하지 하려
  한글 한때 한명 한문 한번 한부 한편 한계 현장 현재 현행 현황 현실 홍보 황금 허락 허가 허위 허용
  강당 강사 강의 강제 강조 강화 고교 고급 고민 고발 고사 고졸 고학 고충 고액 고객 공감 공개 공결 공고 공공 공동 공로 공립 공모
  공문 공부 공석 공식 공연 공익 공인 공정 공지 공통 공학 공헌 공격 공간 구강 구내 구두 구별 구분 구성 구역 구입 구체 권역 권장 권한 권리 권고
  나머 나쁜 나온 나이 나중 남녀 남매 남부 남성 남은 남자 노동 노래 노력 노출 노트 문과 문서 문의 문자 문학 문항 문화 문장 문구
  민간 민감 민원 민주 민사 박사 방과 방금 방문 방송 방역 방치 방학 방해 방향 방법 배구 배려 배부 배우 배정 배치 배포 배경 백신 백일
  서로 서류 서면 서명 서부 서술 서식 서울 성격 성공 성과 성별 성실 성인 성장 성적 성취 성폭 성함 성명 성희 손해 송금
  신고 신문 신변 신분 신설 신속 신장 신청 신체 신뢰 심각 심리 심사 심의 심한 심화 심층
  안경 안내 안보 안심 안전 안정 안녕 안과 양성 양식 양육 양쪽 양호 양측 엄격 엄마
  오늘 오래 오랜 오류 오른 오전 오해 오후 우대 우등 우려 우선 우열 우울 우천 우측 우편 원격 원래 원본 원생 원인 원칙 원하 원문 원만
  유급 유능 유독 유명 유발 유사 유아 유의 유일 유증 유지 유치 유해 유형 유료 윤리
  이과 이날 이러 이런 이름 이미 이상 이외 이웃 이유 이의 이전 이제 이주 이중 이탈 이하 이혼 이후 이메 이동 이용 이달
  서툰 서툴 유예 이른 이후 문항 공감 심한 성취
  임시 임신 임원 임의 임무 장기 장난 장내 장래 장려 장소 장점 장차 장학 장관 장거
  전공 전과 전교 전국 전기 전날 전년 전달 전담 전문 전반 전부 전세 전액 전염 전용 전원 전일 전임 전입 전자 전출 전통 전형 전화 전후 전혀 전략
`);

/** 이름이 아닌 세 글자 낱말 */
const NOT_NAMES_3 = words(`
  신입생 전학생 유학생 장학생 우등생 남학생 연수생 연습생 여학생 고학년 우수생 지망생 원어민 장애인 외국인 내국인 성인용 유공자 신청자 지원자 이용자 참가자
  지각자 조퇴자 담당자 관리자 대상자 우승자 전입자 전출자 유급자 임원진 이수자 이탈자 신고자 공부방 방과후 조부모 한부모 하위권 상위권 중위권
  여러분 여러명 동아리 동의서 동창회 동호회 도우미 도서관 도서부 선도부 선배들 기숙사 사회과 위원회 연구회 연락처 음악회 기초반
  서명란 서약서 신청서 안내문 안내장 안내서 의견서 조사서 조사표 확인서 상담일 상담용 상담지 제출용 배포용 보관용 이메일 유의점 주의점 한마디
  공개수 연수회 설명회 간담회 봉사단 봉사자 지원단 지원금 지도법 지도안 운영위 명렬표 기재란 표시란 기타란 전화번 주소지 사용자 소유권 고위험 신제품
  이러한 이만한 이정도 성실한 우수한 조용한 유능한 심각한 정직한 유사한 신속한 안전한 고유한 우울한 양호한 유명한 심심한 성숙한 원만한 엄격한 공정한 공평한 정확한
  신청한 지각한 조퇴한 전입한 전출한 전학한 신고한 노력한 공부한 방문한 지정한 배정한 제출한 제외한 사용한 상담한 부족한 부진한 명확한 상당한 조리한 구입한 배식한 주문한 어려운 가까운
  이루어 정해진 주어진 남겨진 차려진 구워진 지나친 하반기 상반기 전반기 최우수 최하위 최상위 이공계 전문계 인문계 상업계 원격지 방송국 경기도 경상도 강원도 제주도
  어린이 어머니 어머님 여동생 남동생 여고생 여중생 여대생 전교생 고교생 동급생 선후배 한국인 이주민 이민자 유치원 피해자 가해자 인정결 공모전 장학금 전문가 인솔자 연구원
  두려운 가벼운 사나운 부러운 고마운 서투른 남다른 배고픈 반가운 어설픈 어두운 사라진 태어난
  모범생 모둠별 모둠장 기숙생 연주회 선생님 부적응 부적합 소수자 시간표 도서실 음식물
`);

/** 보통 낱말이지만 이름으로도 쓰는 말 — 학생 정보 업무에서는 가리되, 이것만으로 학생 정보 업무라고 보지는 않는다 */
const AMBIGUOUS = words('지원 이수 정서 정원 진주 연수 이동한 이용한 유지한 이주한 이해한 이전한 우주 서연 고양 하동 남해 강릉 안양 안산 원주 양산 공주 전주 전남 전북 강남 강북 강동 강서');

/** 세 글자 이름의 끝 글자로 쓰지 않는 글자 (조사·어미·조직 이름) */
const BAD_LAST = new Set('는를에와면고며게된될할던팀반부과적년들');
/** 네 글자 낱말에 들어 있으면 이름이 아니다 ("공부하는", "이주배경", "우리학교") */
const BAD_IN_4 = /하는|되는|하던|했던|있는|없는|받은|받는|같은|하지|학교|학년|학급|학력|교육|수업|활동|배경|가정|신청|참여|대상|지원|관리|안전|상담|평가|성적|생활|지도|보호|위험|문화|에서$|에게$|으로$|까지$|부터$|에도$|에는$/;
/** 이름 뒤에 붙는 조사 한 글자 */
const PARTICLES = new Set('은는이가을를의도와과에께');

/** "보호자 ○○○" 에서 ○○○ 자리에 자주 오는 말 + 조사 ("보호자 서명을") */
const AFTER_GUARDIAN = words('서명 안내 지원 연락 문의 방문 전원 주소 성명 이름 성함 전화 지도 공지 신청 안전 의견 이용 전체 신분 현황 하단 유의 조치 전달 장소 심리 원본 동의 확인 상담');

/** 보통 낱말과 모양이 같지만 이름의 앞 두 글자로 흔한 것 ('최고은', '이주은', '이상이') */
const NAME_STEMS = words('최고 이주 이유 이상 이하 이제 정도 정시 유일 유아 유지 지도');

type Match = 'sure' | 'maybe' | null;

/** 이 낱말이 사람 이름처럼 보이는가 */
export function looksLikeName(s: string): Match {
  if (!/^[가-힣]{2,4}$/.test(s)) return null;
  if (s.length === 2) {
    if (!COMMON.has(s[0]!) || NOT_NAMES_2.has(s)) return null;
    return AMBIGUOUS.has(s) ? 'maybe' : 'sure';
  }
  if (NOT_NAMES_3.has(s)) return null;
  if (COMPOUND.some((c) => s.startsWith(c))) return BAD_LAST.has(s.at(-1)!) ? null : 'sure';
  if (s.length === 3) {
    if (BAD_LAST.has(s[2]!)) return null;
    if (!COMMON.has(s[0]!) && !RARE.has(s[0]!)) return null;
    if (AMBIGUOUS.has(s)) return 'maybe';
    // '문항을', '성적이'처럼 낱말에 조사가 붙은 모양
    const stem = s.slice(0, 2);
    if (NOT_NAMES_2.has(stem) && !NAME_STEMS.has(stem)) {
      if ('을의'.includes(s[2]!)) return null;
      if ('은이가'.includes(s[2]!)) return 'maybe';
    }
    return 'sure';
  }
  // 네 글자: 성 1 + 이름 3 (드물다)
  if (!COMMON.has(s[0]!) || BAD_IN_4.test(s) || BAD_LAST.has(s[3]!) || NOT_NAMES_2.has(s.slice(0, 2))) return null;
  return 'maybe';
}

/** 조사가 한 덩어리로 붙은 후보에서 이름만 떼어 낸다: '박마바는' → '박마바', '이솔과' → '이솔' */
function pick(cand: string): { name: string; match: Match } {
  const last = cand.at(-1)!;
  const stem = cand.slice(0, -1);
  if (cand.length === 4 && BAD_IN_4.test(cand)) return { name: cand, match: null }; // '공부하는'
  if (cand.length === 4 && PARTICLES.has(last) && !COMPOUND.some((c) => cand.startsWith(c))) {
    const m = looksLikeName(stem);
    if (m) return { name: stem, match: m };
  }
  const whole = looksLikeName(cand);
  if (whole) return { name: cand, match: whole };
  // '이솔과 학생들' — 세 글자 이름일 수 없는 끝 글자가 조사일 때만 앞 두 글자를 본다
  if (cand.length === 3 && PARTICLES.has(last) && BAD_LAST.has(last) && looksLikeName(stem)) return { name: stem, match: 'maybe' };
  return { name: cand, match: null };
}

/* ───────── 찾는 자리 ───────── */

interface Rule {
  re: RegExp;
  kind: PersonKind;
  /** 추가 조건 (통과하지 못하면 버린다) */
  ok?: (cand: string) => boolean;
}

const RULES: Rule[] = [
  // 이름: ○○○ / 학생 이름 ○○○ / 성 명: ○○○
  { re: /(?:이름|성명|학생명|학생\s*이름)\s*[:：]?\s*([가-힣]{2,4})(?![가-힣])/g, kind: '학생' },
  { re: /성\s명\s*[:：]\s*([가-힣]{2,4})(?![가-힣])/g, kind: '학생' },
  // ○○○ 학생은 / ○○○ 학부모님께 (학생회·학생부·학생증 등 복합어는 제외)
  { re: /([가-힣]{2,4})\s?(?:학생|학부모님?)(?!회|부|증|처|복|지도)/g, kind: '학생' },
  // ○○○ 군이 / ○○○ 양은 — 세 글자 이상만 ("공부 양이 많다"를 피한다)
  { re: /(?<![가-힣])([가-힣]{3,4})\s?(?:군|양)(?=[은는이가을를의도와과에께한만]|[^가-힣]|$)/g, kind: '학생', ok: (c) => c.length === 3 || COMPOUND.some((x) => c.startsWith(x)) },
  // ○○○ 어머님께 / ○○○ 보호자
  { re: /([가-힣]{2,4})\s?(?:어머님|어머니|아버님|아버지|부모님|엄마|아빠|(?:외|친)?할머니|(?:외|친)?할아버지|보호자)(?!회)/g, kind: '학생' },
  // 보호자: ○○○ / 학부모 성명: ○○○
  { re: /(?:보호자|학부모|부모님?)\s*(?:이름|성명|명)?\s*[:：]\s*([가-힣]{2,4})(?![가-힣])/g, kind: '보호자' },
  { re: /(?:보호자|학부모)\s*(?:이름|성명|명)\s*([가-힣]{2,4})(?![가-힣])/g, kind: '보호자' },
  // 보호자 ○○○ — 뒤에 보통 낱말이 오는 일이 많아 흔한 성씨의 세 글자 이름만
  { re: /보호자\s([가-힣]{3})(?![가-힣])/g, kind: '보호자', ok: (c) => COMMON.has(c[0]!) && !(PARTICLES.has(c[2]!) && AFTER_GUARDIAN.has(c.slice(0, 2))) },
];

/** 글에서 이름을 찾는다. 보호자 자리에서 찾은 이름은 보호자로 표시한다. */
export function findNames(text: string): FoundName[] {
  const found = new Map<string, FoundName>();
  for (const { re, kind, ok } of RULES) {
    for (const m of text.matchAll(re)) {
      const { name, match } = pick(m[1]!);
      if (!match || (ok && !ok(m[1]!))) continue;
      const prev = found.get(name);
      const sure = match === 'sure' || !!prev?.sure;
      // 보호자라고 적힌 자리가 가장 분명하므로 보호자 표시를 우선한다
      found.set(name, { name, kind: prev?.kind === '보호자' ? '보호자' : kind, sure });
    }
  }
  return [...found.values()];
}

/* ───────── CSV 머리글 ───────── */

/** 머리글을 비교하기 쉽게: 띄어쓰기·별표·괄호 설명을 없애고 소문자로 ('성 명 (한글)*' → '성명') */
export const normalizeHeader = (h: string): string =>
  h
    .replace(/^\uFEFF/, '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
    .replace(/[\s*·_.:：-]/g, '')
    .toLowerCase();

const WHO = '학생|신청자|참가자|참여자|수상자|응시자|작성자|발표자|자녀|본인';
/** '학생 이름' · '한글 성명' · 'name' 처럼 이름으로 끝나는 머리글. 사람이 아닌 것과 교직원 이름은 뺀다 */
const STUDENT_COL = new RegExp(`(?:이름|성명|성함)\\d?$|^(?:${WHO})명\\d?$|^(?:student|full|first|last)?name$`);
const NOT_STUDENT_COL = /(?:과목|교과|학교|파일|동아리|도서|책|프로그램|기관|업체|회사|상품|제품|행사|단원|작품|모둠|조|팀|부서|대회|자격증|활동|장소|강좌|품목|학급|반|교사|담임|강사|담당자?|교직원|위원|직원|선생님)(?:의)?(?:이름|성명|성함)\d?$/;
const GUARDIAN_COL = /^(?:보호자|학부모|부모님?|부|모|부친|모친|아버지|어머니)\d?(?:이름|성명|성함|명)\d?$/;
/** 머리글만으로는 이름인지 숫자·표시인지 알 수 없어, 칸의 값이 이름처럼 보일 때만 가린다 */
const STUDENT_COL_MAYBE = new RegExp(`^(?:${WHO})\\d?$`);
const GUARDIAN_COL_MAYBE = /^(?:보호자|학부모|부|모|부친|모친|아버지|어머니)\d?$/;

export interface NameColumn {
  kind: PersonKind;
  /** true면 값이 이름처럼 보일 때만 이름으로 본다 */
  checkValue: boolean;
}

export function nameColumn(header: string): NameColumn | null {
  const h = normalizeHeader(header);
  if (GUARDIAN_COL.test(h)) return { kind: '보호자', checkValue: false };
  if (STUDENT_COL.test(h) && !NOT_STUDENT_COL.test(h)) return { kind: '학생', checkValue: false };
  if (STUDENT_COL_MAYBE.test(h)) return { kind: '학생', checkValue: true };
  if (GUARDIAN_COL_MAYBE.test(h)) return { kind: '보호자', checkValue: true };
  return null;
}
