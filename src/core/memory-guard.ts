/**
 * 메모리 기록 전 최소 가드 — PiiVault 없이도 정형 패턴(주민번호·전화·메일)은 지운다.
 * 오케스트레이터는 PiiVault.deidentify 로 이 가드를 대체해 명부 이름까지 지운다.
 */
import { emailRe, phoneRe, rrnRe } from './pii';

export const ID_GUARD = (text: string): string =>
  text
    .replace(rrnRe(), '[주민번호 제거]')
    .replace(phoneRe(), '[전화 제거]')
    .replace(emailRe(), '[메일 제거]');
