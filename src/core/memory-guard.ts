/**
 * 메모리 기록 전 최소 가드 — PiiVault 없이도 정형 패턴(주민번호·전화·메일)은 지운다.
 * 오케스트레이터는 PiiVault.deidentify 로 이 가드를 대체해 명부 이름까지 지운다.
 */
export const ID_GUARD = (text: string): string =>
  text
    .replace(/\b\d{6}[-\s]?[1-4]\d{6}\b/g, '[주민번호 제거]')
    .replace(/\b01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}\b/g, '[전화 제거]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[메일 제거]');
