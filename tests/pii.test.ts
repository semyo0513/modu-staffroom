import { describe, expect, it } from 'vitest';
import { NoCipher, PiiVault, deidentifyCsv, parseCsv, toCsv } from '../src/core/pii';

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
});
