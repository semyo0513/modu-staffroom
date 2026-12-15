import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../src/renderer/markdown';

describe('renderMarkdown (안전성)', () => {
  it('스크립트·이벤트 핸들러·원시 HTML은 이스케이프된다', () => {
    const html = renderMarkdown('# 제목 <script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n**굵게** `<b>`\n\n```\n<svg onload=alert(1)>\n```');
    expect(html).not.toMatch(/<(script|img|svg)\b/i);
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&lt;img');
    expect(html).toContain('<strong>굵게</strong>');
  });

  it('링크·이미지 문법은 링크로 만들지 않는다', () => {
    const html = renderMarkdown('[클릭](javascript:alert(1)) ![x](http://evil/x.png)');
    expect(html).not.toMatch(/<a\b|<img\b|href=|src=/i);
  });

  it('표·목록·인용·코드 블록을 만든다', () => {
    const html = renderMarkdown('| 항목 | 배점 |\n|---|---|\n| 내용 | 30 |\n\n- 하나\n- 둘\n\n1. 가\n2. 나\n\n> ⚠ **주의**');
    expect(html).toContain('<table>');
    expect(html).toContain('<td>30</td>');
    expect(html).toContain('<ul><li>하나</li><li>둘</li></ul>');
    expect(html).toContain('<ol><li>가</li><li>나</li></ol>');
    expect(html).toContain('<blockquote>⚠ <strong>주의</strong></blockquote>');
  });

  it('표 셀 안의 HTML도 이스케이프된다', () => {
    const html = renderMarkdown('| a |\n|---|\n| <b onclick=x>y</b> |');
    expect(html).not.toMatch(/<b\b/);
  });
});
