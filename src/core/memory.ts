/**
 * 에이전트 메모리 — 일반 마크다운 파일. (시맨틱 검색은 후순위, 현재는 글자 2-gram 겹침 점수)
 * 메모리에는 비식별 처리된 내용만 기록한다. 저장 직전에 개인정보 가드를 한 번 더 통과시킨다.
 */
import type { Storage } from './storage';
import { ID_GUARD } from './memory-guard';
import { ymd, type Clock } from './util';

const SHARED_SEED: Record<string, string> = {
  'hive/shared/school-profile.md': `# 학교 개요 (모든 에이전트가 참고)

- 이 파일에 학교 이름, 학년·학급 수, 교육과정 특색, 문서 작성 시 주의사항을 적어 두세요.
- 학생 개인정보(이름·학번·연락처)는 절대 적지 마세요.
`,
  'hive/shared/glossary.md': `# 용어집

- 수행평가: 교과 담당 교사가 학기 중 과정 중심으로 실시하는 평가
- 세특: 교과 세부능력 및 특기사항
- 비식별 토큰: [학생001] 같은 대괄호 표시. 실제 이름으로 바꾸지 않는다.
`,
};

const bigrams = (s: string): Set<string> => {
  const t = s.toLowerCase().replace(/\s+/g, '');
  const out = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
};

export class MemoryService {
  constructor(
    private storage: Storage,
    private clock: Clock,
    /** 저장 직전 개인정보 제거 함수 (PiiVault.deidentify 연결) */
    private guard: (text: string) => string = ID_GUARD,
  ) {}

  async seed(): Promise<void> {
    for (const [path, content] of Object.entries(SHARED_SEED)) {
      if ((await this.storage.read(path)) === null) await this.storage.write(path, content);
    }
  }

  private file(agentId: string, topic: string) {
    const t = topic.replace(/[^a-zA-Z0-9가-힣_-]/g, '').slice(0, 30) || 'notes';
    return `hive/agents/${agentId}/memory/${t}.md`;
  }

  async append(agentId: string, topic: string, text: string): Promise<void> {
    const path = this.file(agentId, topic);
    const d = ymd(this.clock.now());
    const line = `- [${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}] ${this.guard(text).replace(/\s+/g, ' ').slice(0, 300)}\n`;
    const head = (await this.storage.read(path)) === null ? `# ${topic}\n\n` : '';
    await this.storage.append(path, head + line);
  }

  /** 에이전트 + 공용 메모리의 모든 항목(줄)을 읽는다 */
  private async entries(agentId: string): Promise<string[]> {
    const files = [
      ...(await this.storage.list(`hive/agents/${agentId}/memory`)),
      ...(await this.storage.list('hive/shared')),
    ].filter((f) => f.endsWith('.md'));
    const out: string[] = [];
    for (const f of files) {
      const raw = await this.storage.read(f);
      if (!raw) continue;
      for (const l of raw.split('\n')) if (l.startsWith('- ')) out.push(l.slice(2).trim());
    }
    return out;
  }

  async search(agentId: string, query: string, limit = 5): Promise<string[]> {
    const q = bigrams(query);
    if (q.size === 0) return [];
    const scored = (await this.entries(agentId))
      .map((e) => {
        const b = bigrams(e);
        let hit = 0;
        for (const g of q) if (b.has(g)) hit++;
        return { e, hit };
      })
      .filter((x) => x.hit >= 2)
      .sort((a, b) => b.hit - a.hit)
      .slice(0, limit);
    return scored.map((x) => x.e);
  }

  async contextFor(agentId: string, query: string, maxChars = 1200): Promise<string> {
    const hits = await this.search(agentId, query);
    let out = '';
    for (const h of hits) {
      if (out.length + h.length > maxChars) break;
      out += `- ${h}\n`;
    }
    return out.trim();
  }
}
