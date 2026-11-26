import { TestBed } from '@angular/core/testing';
import { FaqPreview } from './faq-preview';

async function render(question: string, answer: string): Promise<HTMLElement> {
  await TestBed.configureTestingModule({ imports: [FaqPreview] }).compileComponents();
  const fixture = TestBed.createComponent(FaqPreview);
  fixture.componentRef.setInput('question', question);
  fixture.componentRef.setInput('answer', answer);
  await fixture.whenStable();

  return fixture.nativeElement as HTMLElement;
}

describe('FaqPreview', () => {
  it('linkifies http urls only', async () => {
    const el = await render(
      'Q?',
      'See https://example.com/a and javascript:alert(1) or http://b.test now',
    );

    const links = Array.from(el.querySelectorAll('a'));
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      'https://example.com/a',
      'http://b.test',
    ]);
    for (const link of links) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(el.textContent).toContain('javascript:alert(1)');
  });

  it('renders markup in the answer as text', async () => {
    const el = await render('Q', '<img src=x onerror=alert(1)>');

    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});
