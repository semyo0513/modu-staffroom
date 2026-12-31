import { describe, expect, it } from 'vitest';
import { NoCipher, PiiVault, csvHasPersonalColumns, deidentifyCsv, hasPersonalInfo, parseCsv, toCsv } from '../src/core/pii';

describe('PiiVault', () => {
  it('정형 패턴(주민·전화·메일)을 토큰으로 바꾸고 복원한다', () => {
    const v = new PiiVault();
    const src = '연락처 010-1234-5678, 메일 a.b@school.kr, 주민 010101-3123456';
    const { text } = v.deidentify(src);
    expect(text).not.toMatch(/010-1234|a\.b@|3123456/);
    expect(text).toMatch(/\[전화001\]/);
    expect(v.reidentify(text)).toContain('5678');
  });

  it('명부에 등록된 이름·학번을 모두 바꾼다', () => {
    const v = new PiiVault();
    v.registerRoster([{ name: '김가나', studentId: '10301' }]);
    const { text } = v.deidentify('김가나(10301)는 발표를 했고 김가나의 점수는 90점.');
    expect(text).not.toContain('김가나');
    expect(text).not.toContain('10301');
    expect(v.reidentify(text)).toBe('김가나(10301)는 발표를 했고 김가나의 점수는 90점.');
  });

  it('호칭·라벨에서 이름을 찾아낸다', () => {
    const v = new PiiVault();
    const { text } = v.deidentify('이다라 학생은 성실하다. 이름: 박마바');
    expect(text).not.toMatch(/이다라|박마바/);
  });

  it('조사가 붙어도 이름을 찾는다 (은/는/이/가/을/를/의/께)', () => {
    for (const sentence of ['이다라 학생은 성실하다', '김가나 학생이 발표했다', '박마바 학생을 칭찬했다', '최사아 학생의 어머니', '정자차 학부모님께 연락', '이름: 강카타는 결석']) {
      const v = new PiiVault();
      const { text } = v.deidentify(sentence);
      expect(text, sentence).not.toMatch(/이다라|김가나|박마바|최사아|정자차|강카타/);
      expect(v.reidentify(text), sentence).toBe(sentence);
    }
  });

  it('학생회·학생부 같은 복합어는 이름으로 보지 않는다', () => {
    const v = new PiiVault();
    expect(v.deidentify('고등 학생회와 학생부 종합전형, 한국 학생증').text).toBe('고등 학생회와 학생부 종합전형, 한국 학생증');
  });

  it('일반 단어는 이름으로 오인하지 않는다', () => {
    const v = new PiiVault();
    const { text } = v.deidentify('우리 학생들은 모든 학생에게 해당한다.');
    expect(text).toBe('우리 학생들은 모든 학생에게 해당한다.');
  });

  it('scan은 값 전체를 노출하지 않는다', () => {
    const v = new PiiVault();
    v.addName('최사아');
    const f = v.scan('최사아와 010-2222-3333');
    expect(f.length).toBe(2);
    expect(JSON.stringify(f)).not.toContain('최사아');
    expect(JSON.stringify(f)).not.toContain('2222');
  });

  it('직렬화·복구 후에도 복원된다', () => {
    const v = new PiiVault();
    v.registerRoster([{ name: '정자차' }]);
    const { text } = v.deidentify('정자차');
    const v2 = PiiVault.fromJSON(v.toJSON());
    expect(v2.reidentify(text)).toBe('정자차');
    // 이어서 새 토큰을 만들어도 번호가 겹치지 않는다
    v2.addName('강카타');
    expect(v2.deidentify('강카타').text).toBe('[학생002]');
  });

  it('외국인등록번호(뒷자리 5~8)도 가린다', () => {
    for (const no of ['120305-5123456', '120305-6123456', '120305-7123456', '120305-8123456', '1203055123456', '120305 6123456']) {
      const v = new PiiVault();
      const src = `외국인등록번호 ${no} 확인`;
      const { text } = v.deidentify(src);
      expect(text, no).toBe('외국인등록번호 [주민001] 확인');
      expect(v.reidentify(text), no).toBe(src);
      expect(v.scan(src)).toHaveLength(1);
    }
  });

  it('ISBN처럼 앞 여섯 자리가 날짜가 아닌 숫자는 외국인등록번호로 보지 않는다', () => {
    const src = 'ISBN 9788936434267, 관리번호 1234565678901';
    expect(new PiiVault().deidentify(src).text).toBe(src);
  });

  it('복원하면 원래 적힌 모양으로 돌아온다 (저장했다가 다시 읽어도)', () => {
    const v = new PiiVault();
    const src = '연락처 010-1234-5678, 메일 A.b@School.kr, 주민 120305-3123456';
    const { text } = v.deidentify(src);
    expect(v.reidentify(text)).toBe(src);
    expect(PiiVault.fromJSON(v.toJSON()).reidentify(text)).toBe(src);
  });

  it('0.6.0에서 저장한 대응표도 읽는다', () => {
    const old = JSON.stringify({ v: 1, map: [['학생:김가나', '[학생001]'], ['전화:01012345678', '[전화001]']], names: ['김가나'], ids: ['10301'], counters: { 학생: 1, 학번: 0, 전화: 1, 메일: 0, 주민: 0 } });
    const v = PiiVault.fromJSON(old);
    expect(v.reidentify('[학생001] [전화001]')).toBe('김가나 01012345678');
    expect(v.deidentify('김가나와 보호자 이다라').text).toBe('[학생001]와 보호자 [보호자001]');
  });

  it('보호자는 학생과 다른 표지로 바꾼다', () => {
    const v = new PiiVault();
    const src = '김가나 학생의 보호자 이다라 님과 통화함';
    const { text } = v.deidentify(src);
    expect(text).toBe('[학생001] 학생의 보호자 [보호자001] 님과 통화함');
    expect(v.reidentify(text)).toBe(src);
    const again = PiiVault.fromJSON(v.toJSON());
    expect(again.deidentify('이다라').text).toBe('[보호자001]');
  });

  it('NoCipher는 저장 불가(available=false)이다', () => {
    expect(new NoCipher().available).toBe(false);
  });
});

describe('CSV', () => {
  it('따옴표·쉼표·줄바꿈을 왕복한다', () => {
    const rows = [['a', 'b,c', 'd"e'], ['1', '2\n3', '']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it('이름·학번 열을 토큰화하고 점수는 유지한다', () => {
    const v = new PiiVault();
    const r = deidentifyCsv(v, '학번,이름,국어,비고\n10301,김가나,88,김가나 학생 우수\n10302,이다라,92,\n');
    expect(r.csv).not.toMatch(/김가나|이다라|10301|10302/);
    expect(r.csv).toContain('88');
    expect(r.masked.학생).toBeGreaterThanOrEqual(2);
    expect(v.reidentify(r.csv)).toContain('김가나 학생 우수');
  });

  it('띄어쓴 이름 열과 보호자·주소 열을 가리고 복원한다', () => {
    for (const src of [
      '학생 이름,학부모 성명\n김가나,이다라\n',
      '성 명,번호\n김가나,1\n',
      '이름,보호자명,주소\n김가나,이다라,진주시 가상로 1\n',
      '학생,보호자,관계\n김가나,이다라,모\n',
    ]) {
      const v = new PiiVault();
      const r = deidentifyCsv(v, src);
      expect(r.csv, src).not.toMatch(/김가나|이다라|가상로/);
      expect(v.reidentify(r.csv), src).toBe(src);
    }
  });

  it('생년월일은 적는 모양이 달라도 가리고, 원래 모양으로 복원한다', () => {
    for (const d of ['20120305', '2012-03-05', '2012.03.05', '2012. 3. 5.', '12년 3월 5일']) {
      const v = new PiiVault();
      const src = `번호,생년월일\n1,${d}\n`;
      const r = deidentifyCsv(v, src);
      expect(r.csv, d).toBe('번호,생년월일\n1,[주민001]\n');
      expect(v.reidentify(r.csv), d).toBe(src);
    }
  });

  it('개인정보가 아닌 열은 그대로 둔다', () => {
    const src = '과목 이름,학교명,학교 주소,학생,점수\n국어,가상중학교,진주시 가상로 2,30,88.5\n';
    expect(deidentifyCsv(new PiiVault(), src).csv).toBe(src);
  });
});

describe('학생 정보가 들어 있는지 판정', () => {
  it('CSV 머리글', () => {
    for (const h of ['성 명,번호', '보호자명,관계', '생년월일,반', '번호,주소', '이메일,반']) expect(csvHasPersonalColumns(`${h}\n1,2\n`), h).toBe(true);
    for (const h of ['번호,점수', '교사,요일,교시', '과목 이름,평균', '학교명,학교 주소']) expect(csvHasPersonalColumns(`${h}\n1,2\n`), h).toBe(false);
  });

  it('글', () => {
    expect(hasPersonalInfo('김가나 학생에게 줄 칭찬 문구')).toBe(true);
    expect(hasPersonalInfo('정서 지원 학생 안내')).toBe(false);
  });
});
