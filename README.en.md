# Modu Staffroom (모두의 교무실)

[한국어](README.md) · [Contributing](CONTRIBUTING.md) · [MIT License](LICENSE)

An open-source desktop app that helps Korean school teachers with administrative work. A teacher describes a task, and a team of character agents in a virtual staffroom drafts it, reviews it and hands it back.

Two rules shape the design:

- **Every result is a draft.** The teacher makes the final decision.
- **Agents cannot act on the outside world by themselves.** Sending official documents, submitting approvals, writing to school systems and adding calendar events all stop at a preview that the teacher must approve.

**Try it:** [web demo](https://semyo0513.github.io/modu-staffroom/) (mock responses, sample data, nothing is sent anywhere) · [Windows installers](https://github.com/semyo0513/modu-staffroom/releases)

> **Status: test version (v0.6.1).** The Claude Code connection and live NEIS responses have been checked on the developer's PC. The full automatic sign-in flow on Windows, HWP conversion and compliance with individual school security policies have **not** been verified yet. The full list of verified and unverified items is in [docs/보안과_검증.md](docs/보안과_검증.md) (Korean).

![The staffroom with seven agents](docs/screens/office-7agents.png)

## Why this exists

Korean teachers work across several systems that general-purpose AI tools do not know about: NEIS (the national education information system), K-Edufine (school finance and official documents), the HWP document format, and strict rules for student records. Many teachers also cannot paste student data into a cloud AI service. Modu Staffroom puts those constraints first: student data is masked on the teacher's own computer, and a local model can be used instead of a cloud one.

## What it does

| Area | Details |
| --- | --- |
| Agents | Six default agents (coordination, administration, teaching, grading and records, schedule, review). Teachers can add their own, up to 12 in total. Permissions cannot be raised from the UI. |
| Workflow | Intake → classification → draft → review (sent back for rewriting when it fails) → teacher approval → log |
| Student privacy | Names of students and guardians, student IDs, phone numbers, emails, resident and foreigner registration numbers, and birth date and address columns in CSV files are replaced with tokens such as `[학생001]` before text reaches an AI engine, and restored only on the local computer. |
| Engines | Claude Code (headless), Codex (headless), Gemini API, Ollama (local), and a mock engine for the demo. A "block external transfer" mode sends student-related tasks to local engines only. |
| School data | School search, meals with allergen codes, class timetables and the academic calendar through the public NEIS Open API |
| Guides and skills | 15 task guides (pick a situation, fill in the blanks) and 5 built-in writing skills, such as letters to parents and assessment rubrics |
| Export | Word (.docx) without external libraries, HWP on PCs with Hancom Office, calendar files (.ics) |
| Teacher-run tools | Leave requests and homeroom attendance entry in NEIS, sequential paste, and PDF tools. These do not use AI and run only when the teacher presses the button (Windows). |

The interface is in Korean.

### Not available yet

Agents writing to Edufine or NEIS (approval runs a clearly labelled simulation only), business trips and overtime requests, attendance by class period, individual teacher timetables (the public API provides class timetables only), and automatic update installation.

## Safety model

- External actions are created only from what the teacher typed. Text inside attachments or AI output cannot create or remove an approval step, which limits prompt injection.
- Agents have no permission level that allows external writes.
- The Electron renderer runs sandboxed with context isolation, a strict CSP and an allow-listed IPC bridge.
- File access is confined to the workspace folder, with symlink and junction checks.
- API keys and certificate passwords are kept in the operating system's secure storage. If it is unavailable, the app refuses to save them.
- Masking is rule-based and **can miss names or context in free text.** Teachers must still check results before using them.

## Project structure

```
src/core/       Pure TypeScript core shared by the web demo and the desktop app
                (orchestrator, privacy masking, permissions, NEIS client, engines, guides, skills)
src/main/       Electron main process (window security, IPC validation, storage, CLI engines, sign-in)
src/preload/    The window.staffroom bridge
src/renderer/   React UI and the PixiJS staffroom
tests/          Vitest suites for the core, security boundaries, fake CLIs and fake NEIS pages
```

## Getting started

Node.js 22 is required.

```bash
npm ci
npm run dev:web                     # web demo
npm run start                       # desktop app
npm run typecheck && npm test       # checks
```

The app starts in demo mode. To connect a real engine, turn demo mode off in Settings and choose one. The installers are **not code-signed**, so Windows SmartScreen may show a warning.

## Contributing

Contributions from teachers and developers are welcome, including ones that need no code: task guides, writing skills, documentation, and reports of what works in your region or on your PC. Read [CONTRIBUTING.md](CONTRIBUTING.md) (Korean) and start with a [`good first issue`](https://github.com/semyo0513/modu-staffroom/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22). Issues and pull requests in English are fine.

**Never post real student, parent or staff data** in issues, screenshots or tests.

## License

[MIT](LICENSE) © 2026 창순기획 (semyo0513) and contributors.

Modu Staffroom is an independent project. It is not affiliated with or endorsed by the Ministry of Education, any education office, KERIS, Hancom, Anthropic, OpenAI or Google.
