/**
 * 부서 — 교무실을 실제 학교 부서로 나눈다. 이름은 학교마다 다르므로 설정에서 바꿀 수 있다.
 */
import { z } from 'zod';

export const DepartmentSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{2,24}$/),
    name: z.string().trim().min(1, '부서 이름을 입력해 주세요.').max(12, '부서 이름은 12자 이하로 입력해 주세요.'),
  })
  .strict();
export type Department = z.infer<typeof DepartmentSchema>;

export const MAX_DEPARTMENTS = 9;
export const DepartmentListSchema = z.array(DepartmentSchema).min(1, '부서는 하나 이상 있어야 해요.').max(MAX_DEPARTMENTS, `부서는 ${MAX_DEPARTMENTS}개까지 만들 수 있어요.`);

export const DEFAULT_DEPARTMENTS: Department[] = [
  { id: 'affairs', name: '교무기획부' },
  { id: 'assess', name: '과정평가부' },
  { id: 'research', name: '교육연구부' },
  { id: 'student', name: '학생생활부' },
  { id: 'career', name: '진로진학부' },
  { id: 'office', name: '행정실' },
];

/** 기본 에이전트의 처음 소속 */
const DEFAULT_DEPT_OF: Record<string, string> = {
  haedeun: 'affairs',
  garam: 'affairs',
  daon: 'assess',
  hangyeol: 'assess',
  boram: 'research',
  narae: 'office',
};

/** 에이전트의 소속 부서. 정해지지 않았거나 없어진 부서면 기본 소속, 그것도 없으면 첫 부서 */
export function departmentOf(agent: { id: string; deptId?: string }, departments: readonly Department[]): string {
  const has = (id: string | undefined): id is string => !!id && departments.some((d) => d.id === id);
  if (has(agent.deptId)) return agent.deptId;
  const def = DEFAULT_DEPT_OF[agent.id];
  return has(def) ? def : departments[0]!.id;
}
