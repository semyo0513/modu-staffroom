# 모두의 교무실

교사가 **업무만 입력**하면 캐릭터 에이전트 팀이 사무실에서 나눠 처리하는 학교 업무용 앱입니다. 결과물은 항상 **초안**이고, 외부로 나가는 작업(공문 발송·결재·나이스 입력·일정 등록)은 **교사가 미리보기를 보고 승인해야** 실행됩니다.

- 웹 데모(설치 없이 체험): https://semyo0513.github.io/modu-staffroom/ — 모의 응답만 나오며 외부 전송이 없습니다.
- 윈도우 설치 파일: [Releases](https://github.com/semyo0513/modu-staffroom/releases)
- 설계 전체: [`docs/계획.md`](docs/계획.md) · 보안과 검증 상태: [`docs/보안과_검증.md`](docs/보안과_검증.md)

> ⚠ 이 버전(v0.1.0)은 **첫 동작 버전**입니다. 실제 Claude Code 연결·윈도우 설치 파일·학교 보안 정책 적합성은 아직 **직접 확인하지 못한 항목**이 있습니다. 반드시 [`docs/보안과_검증.md`](docs/보안과_검증.md)의 "검증하지 못한 것"을 먼저 읽어 주세요.

---

## 1. 기능

| 영역 | 내용 |
| --- | --- |
| 사무실 | 에이전트 6명이 책상·복도·탕비실을 오가며 일합니다(작성 중·승인 대기·막힘·완료 표정). 확대/이동/핀치 지원, WebGL을 못 쓰면 목록 화면으로 대체 |
| 에이전트 | 해든(총괄) · 나래(행정·공문) · 보람(수업·평가) · 다온(성적·생기부) · 가람(일정·소통) · 한결(검수). 이름·외형·엔진 변경 가능, **권한은 변경 불가** |
| 업무 흐름 | 접수 → 분류 → 작성 → **검수(반려 시 재작성, 최대 설정 횟수)** → 승인 → 실행 기록 |
| 승인 | 외부 작업은 항상 미리보기 + 교사 승인. 에이전트는 L3(외부 쓰기) 권한을 가질 수 없음 |
| 개인정보 | 학생 이름·학번·전화·메일·주민번호를 `[학생001]` 같은 표지로 바꿔 AI에 전달, 최종본에서만 이 컴퓨터에서 복원 |
| 보드·기록 | 6열 업무 보드, 활동 기록, 에이전트 간 쪽지 |
| 엔진 | Claude Code(헤드리스) · Gemini API · Ollama(로컬) · 모의 엔진(데모). 외부 전송 차단 모드에서는 학생 정보 업무를 로컬 엔진만 처리 |
| 화면 | 초록·베이지 라이트/다크(기기 설정 우선, 선택 저장), 모바일 대응, 한국어 |

**아직 없는 것**: 에듀파인·나이스 실제 연동(승인해도 *모의 실행*만 하며 화면에 그렇게 표시), 모델 기반 검수(지금은 규칙 기반 점검), 한글(hwp)·docx 파일 생성.

## 2. 데이터 구조

데스크톱 앱의 **작업 폴더**(기본 `문서/ModuStaffroom`, 설정에서 변경)

```
작업 폴더/
├ tasks/<업무ID>/task.json        # 업무와 단계 (실명 없이 표지만)
├ tasks/<업무ID>/inputs/          # 비식별된 첨부
├ outputs/<업무ID>/draft-vN.md    # 초안 (표지 상태)
├ outputs/<업무ID>/final/         # 최종본 (실명 복원, 이 컴퓨터에만 보관)
├ approvals/<ID>.json             # 승인 요청
├ hive/agents/<id>/memory/*.md    # 에이전트 기억 (개인정보·인증정보 저장 차단)
├ hive/shared/                    # 학교 공통 정보
├ logs/activity.jsonl             # 활동 기록 (추가만)
└ config/vault.enc                # 비식별 대응표 (운영체제 보안 저장소로 암호화, 불가하면 저장 안 함)
```

설정(작업 폴더 위치·Claude 실행 경로)과 API 키는 **작업 폴더 밖**(앱 데이터)에 저장합니다. 웹 데모는 메모리에만 저장되어 새로고침하면 사라집니다.

## 3. 코드 구성

```
src/core/       # 순수 TypeScript 코어 — 웹 데모와 데스크톱 앱이 똑같이 사용
  orchestrator.ts  업무 흐름·승인·복구      pii.ts  비식별/복원      safety.ts  권한·예산·승인 게이트
  engines/         Claude 출력 파서 · Gemini · Ollama · 모의 엔진 · 엔진 선택
src/main/       # Electron 메인: 창 보안, IPC 검증(ipc.ts), 파일 저장소(fs-storage.ts),
                #   Claude Code 실행(claude-cli-engine.ts), 키 보관(secrets.ts)
src/preload/    # window.staffroom 브리지 (허용 메서드만)
src/renderer/   # React 화면 + Pixi 사무실(office/)
tests/          # 103개 테스트 (코어·보안 경계·가짜 CLI)
scripts/        # build-electron · screenshot · electron-smoke
```

## 4. 실행과 배포

**직접 실행** (Node 22)

```bash
npm ci
npm run dev:web        # 웹 데모 개발 서버
npm run start          # 데스크톱 앱 (빌드 후 실행)
npm test && npm run typecheck
```

**실제 AI 연결(데스크톱 앱)**: 설정 → "데모 모드" 끄기 → 기본 엔진 선택.
- Claude Code: 이 컴퓨터에 설치·로그인되어 있어야 합니다. 앱은 읽기 전용 도구(`Read,Glob,Grep`)만 허용해 실행합니다.
- Gemini: 설정에서 키 입력 → 운영체제 보안 저장소로 암호화 보관(암호화를 쓸 수 없으면 저장 거부).
- Ollama: 로컬 서버 주소 확인. 외부 전송 차단 모드와 함께 쓰는 것을 권장합니다.

**배포 (GitHub Actions)**
- `main`에 푸시 → `ci.yml`(타입·테스트·빌드), `pages.yml`(웹 데모를 GitHub Pages로 배포)
- `git tag v0.1.0 && git push origin v0.1.0` → `release.yml`이 윈도우 설치 파일(`*-setup.exe`)과 포터블 exe를 Releases에 올림
- 설치 파일은 **코드 서명이 없어** SmartScreen 경고가 뜰 수 있습니다.

---

ⓒ 2026. 창순기획 Co. All rights reserved. 별도 라이선스를 정하기 전까지 모든 권리를 보유합니다(오픈소스 라이선스 없음).
