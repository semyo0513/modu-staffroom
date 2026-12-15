/**
 * 검수 규칙 — 에이전트 결과를 별도 컨텍스트에서 점검한다.
 * LLM 검수와 별개로, 항상 실행되는 "결정적 점검"(개인정보 잔존, 배점 합계 등)을 둔다.
 */
import type { PiiVault } from './pii';
import type { Sensitivity, TaskType } from './types';

export interface ReviewIssue {
  code: string;
  message: string;
  severity: 'error' | 'warn';
}

export interface ReviewInput {
  type: TaskType;
  outputText: string;
  vault: PiiVault;
  sensitivity: Sensitivity;
  expectedTotal: number | null;
}

export function runReviewChecks(i: ReviewInput): ReviewIssue[] {
  const issues: ReviewIssue[] = [];
  const text = i.outputText;

  if (text.trim().length < 40) {
    issues.push({ code: 'empty', message: '결과가 비어 있거나 너무 짧습니다.', severity: 'error' });
    return issues;
  }

  if (/\b(TODO|TBD|FIXME)\b|lorem ipsum/i.test(text)) {
    issues.push({ code: 'placeholder', message: '미완성 표시(TODO/TBD 등)가 남아 있습니다.', severity: 'error' });
  }

  // 개인정보 잔존: 등급 2는 명부·패턴 모두 오류, 그 외는 패턴만 경고
  const findings = i.vault.scan(text, { roster: i.sensitivity >= 2 });
  if (findings.length > 0) {
    issues.push({
      code: 'pii-residual',
      message: `개인정보로 보이는 값 ${findings.length}건이 비식별되지 않고 남아 있습니다. (${[...new Set(findings.map((f) => f.kind))].join(', ')})`,
      severity: i.sensitivity >= 2 ? 'error' : 'warn',
    });
  }

  if (i.type === '평가') {
    const row = text.split('\n').find((l) => /\|\s*(합계|총점)\s*\|/.test(l));
    if (!row) {
      issues.push({ code: 'score-total-missing', message: "배점 표에서 '합계' 행을 찾지 못했습니다.", severity: 'warn' });
    } else {
      const nums = row.match(/\d+/g);
      const total = nums ? Number(nums[nums.length - 1]) : NaN;
      if (i.expectedTotal !== null && total !== i.expectedTotal) {
        issues.push({
          code: 'score-total',
          message: `배점 합계가 ${Number.isFinite(total) ? total : '?'}점입니다. 요청한 만점(${i.expectedTotal}점)과 다릅니다.`,
          severity: 'error',
        });
      }
    }
  }

  if (i.type === '공문') {
    if (!/수신/.test(text)) issues.push({ code: 'doc-recipient', message: "공문에 '수신' 항목이 없습니다.", severity: 'warn' });
    if (!/제목/.test(text)) issues.push({ code: 'doc-title', message: "공문에 '제목' 항목이 없습니다.", severity: 'warn' });
  }

  return issues;
}

export function formatIssues(issues: ReviewIssue[]): string {
  return issues.map((i) => `- [${i.severity === 'error' ? '오류' : '주의'}] ${i.message}`).join('\n');
}
