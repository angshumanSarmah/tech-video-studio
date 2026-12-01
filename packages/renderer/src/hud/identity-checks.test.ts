import { describe, expect, it } from 'vitest';
import { getTheme, listThemes } from '../theme/index.ts';
import { hudIdentityProblems, MIN_TITLE_ROOM_CHARS } from './identity-checks.ts';

const problems = (seriesLabel: string, channelHandle: string | null, themeId?: string) =>
  hudIdentityProblems(getTheme(themeId), { seriesLabel, channelHandle });

describe('hudIdentityProblems', () => {
  it('passes the seeded series with a handle in the default video theme', () => {
    for (const label of ['SYSTEM DESIGN', 'AI']) {
      expect(problems(label, '@explainer_studio')).toEqual([]);
    }
  });

  it('refuses a label that leaves no room for a title, saying how much it leaves', () => {
    const found = problems('DISTRIBUTED SYSTEMS AND DATABASE INTERNALS', null);
    const title = found.find((p) => p.message.includes('subject line'));
    expect(title).toMatchObject({ code: 'text_truncated', involves: ['seriesLabel'] });
    expect(title!.message).toMatch(/leaves \d+ px \(about \d+ characters\) for the video title/);
    expect(title!.message).toContain(`at least ${MIN_TITLE_ROOM_CHARS}`);
  });

  it('refuses a label too wide for the card header’s series cell, naming what shares the row', () => {
    const label = 'W'.repeat(40);
    const header = problems(label, '@h').find((p) => p.message.includes("card header's"));
    expect(header?.involves).toEqual(['seriesLabel', 'channelHandle']);
    expect(header!.message).toContain('"SHEET 9/9"');
    expect(header!.message).toContain('"PART 6/6"');
  });

  it('refuses a handle too wide for the strip’s bottom row, blaming only the handle', () => {
    const handle = `@${'w'.repeat(60)}`;
    const strip = problems('AI', handle).find((p) => p.message.includes("title strip's bottom"));
    expect(strip?.involves).toEqual(['channelHandle']);
    expect(strip!.message).toContain(handle);
  });

  it('checks the bar style’s top bar in bar themes', () => {
    const bar = listThemes().find((t) => t.hud.style === 'bar')!;
    const found = problems('A VERY LONG SERIES LABEL HERE', `@${'w'.repeat(25)}`, bar.id);
    expect(found.some((p) => p.message.includes('top bar'))).toBe(true);
  });
});
