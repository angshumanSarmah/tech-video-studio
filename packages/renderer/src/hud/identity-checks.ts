import { MAX_PARTS_LIMIT } from '@explainer-studio/shared';
import { describeRoom, roomInChars, textWidth } from '../fonts/measure-text.ts';
import type { Theme } from '../theme/index.ts';
import { hudLayout } from './hud-layout.ts';
import { subjectText, titleCellWidth } from './hud-slots.ts';
import {
  partLabel,
  REVISION_LABEL,
  sheetLabel,
  titleBlockLayout,
  type TitleBlockVariant,
} from './title-block.ts';

/**
 * Checks for the HUD text that comes from the channel and series rows, not from a spec: the
 * series label and the channel handle (Phase 1D U7, checked when Settings saves them). A spec's
 * own HUD text is `hudTextWarnings`'s; these two are the same in every video, so they are checked
 * once, at their widest company, and refused when they could ever be cut off. Pure.
 */

/** The series label and channel handle as a video's HUD draws them. */
export type HudIdentity = { seriesLabel: string; channelHandle: string | null };

export type HudIdentityField = keyof HudIdentity;

export type HudIdentityProblem = {
  code: 'text_truncated';
  /** The texts whose width the problem depends on: a save of either may cause or fix it. */
  involves: HudIdentityField[];
  message: string;
};

/**
 * Characters of a video title the subject line ("SERIES · TITLE") must still hold after the
 * series label. The Director is told the real room per series (`titleRoomChars`); this floor
 * keeps a label from leaving it no room to write a title in.
 */
export const MIN_TITLE_ROOM_CHARS = 30;

/** The SHEET cell is measured at its widest for up to this many chapters ("SHEET 9/9"). */
export const MAX_SHEET_CHAPTERS = 9;

/** Every problem the label and handle cause in `theme`, in both HUD styles' rows it draws. */
export function hudIdentityProblems(theme: Theme, identity: HudIdentity): HudIdentityProblem[] {
  const problems = [bottomRowProblem(theme, 'header', identity)];
  if (theme.hud.style === 'title-block') {
    problems.push(bottomRowProblem(theme, 'strip', identity), stripTitleProblem(theme, identity));
  } else {
    problems.push(barTitleProblem(theme, identity));
  }
  return problems.filter((p): p is HudIdentityProblem => p !== null);
}

type Cell = { what: string; width: number };

/**
 * The title block's bottom row: the series label (header only; the first cell, which grows and
 * is cut), the SHEET cell, the revision cell (REV A or PART n/N) and the handle, each at its
 * widest. Every cell but the first is drawn whole, so they must all fit the row together.
 */
function bottomRowProblem(
  theme: Theme,
  variant: TitleBlockVariant,
  identity: HudIdentity,
): HudIdentityProblem | null {
  const { space, stroke } = theme;
  const cells: Cell[] = [
    ...(variant === 'header' ? [labelCell(theme, identity.seriesLabel)] : []),
    widestCell(theme, 'the SHEET cell', sheetLabels()),
    widestCell(theme, 'the revision cell', revisionLabels()),
    ...(identity.channelHandle ? [handleCell(theme, identity.channelHandle)] : []),
  ];
  const chrome = (i: number) => 2 * space.sm + (i === 0 ? 0 : stroke.hairline);
  const row = titleBlockLayout(theme, variant).block.width - 2 * stroke.thin;
  const needed = cells.reduce((sum, cell, i) => sum + cell.width + chrome(i), 0);
  if (needed <= row) return null;
  const involves = involved(variant === 'header', identity.channelHandle !== null);
  const where = variant === 'header' ? "card header's" : "title strip's";
  const parts = cells.map((c) => `${c.what} (${Math.round(c.width)} px)`).join(', ');
  return {
    code: 'text_truncated',
    involves,
    message:
      `Theme "${theme.id}": the ${where} bottom row holds ${Math.round(row)} px, but ${parts} ` +
      `need ${Math.round(needed)} px with their padding: ${Math.ceil(needed - row)} px too many. ` +
      `Shorten ${involves.map(fieldName).join(' or ')}.`,
  };
}

/** The strip's top cell: "LABEL · " then the title, which must keep `MIN_TITLE_ROOM_CHARS`. */
function stripTitleProblem(theme: Theme, identity: HudIdentity): HudIdentityProblem | null {
  const room = titleCellWidth(theme, 'strip') - prefixWidth(theme, identity.seriesLabel);
  return titleRoomProblem(theme, identity, room, "title strip's subject line", ['seriesLabel']);
}

/** The bar's top bar: "LABEL · " then the title, beside the handle. */
function barTitleProblem(theme: Theme, identity: HudIdentity): HudIdentityProblem | null {
  const handle = identity.channelHandle
    ? handleCell(theme, identity.channelHandle).width + theme.space.md
    : 0;
  const room = hudLayout(theme).topBar.width - handle - prefixWidth(theme, identity.seriesLabel);
  return titleRoomProblem(
    theme,
    identity,
    room,
    'top bar',
    involved(true, identity.channelHandle !== null),
  );
}

function titleRoomProblem(
  theme: Theme,
  identity: HudIdentity,
  room: number,
  where: string,
  involves: HudIdentityField[],
): HudIdentityProblem | null {
  const chars = roomInChars(theme, 'hud', room);
  if (chars >= MIN_TITLE_ROOM_CHARS) return null;
  return {
    code: 'text_truncated',
    involves,
    message:
      `Theme "${theme.id}": after "${subjectText(identity.seriesLabel, '')}" the ${where} ` +
      `leaves ${describeRoom(theme, 'hud', Math.max(0, room))} for the video title; ` +
      `it must leave at least ${MIN_TITLE_ROOM_CHARS}. ` +
      `Shorten ${involves.map(fieldName).join(' or ')} by about ` +
      `${MIN_TITLE_ROOM_CHARS - chars} characters.`,
  };
}

function involved(label: boolean, handle: boolean): HudIdentityField[] {
  return [
    ...(label ? (['seriesLabel'] as const) : []),
    ...(handle ? (['channelHandle'] as const) : []),
  ];
}

function fieldName(field: HudIdentityField): string {
  return field === 'seriesLabel' ? 'the series label' : 'the channel handle';
}

function prefixWidth(theme: Theme, label: string): number {
  return textWidth(theme, 'hud', subjectText(label, ''));
}

function labelCell(theme: Theme, label: string): Cell {
  return { what: `the series label "${label}"`, width: textWidth(theme, 'hud', label) };
}

/** The handle is drawn as typed (no case transform). */
function handleCell(theme: Theme, handle: string): Cell {
  return {
    what: `the channel handle "${handle}"`,
    width: textWidth(theme, 'hud', handle, { uppercase: false }),
  };
}

function widestCell(theme: Theme, what: string, labels: readonly string[]): Cell {
  const widths = labels.map((text) => ({ text, width: textWidth(theme, 'hud', text) }));
  const widest = widths.reduce((a, b) => (b.width >= a.width ? b : a));
  return { what: `${what} at its widest ("${widest.text}")`, width: widest.width };
}

function sheetLabels(): string[] {
  return countLabels(MAX_SHEET_CHAPTERS, (i, n) => sheetLabel(i, n));
}

function revisionLabels(): string[] {
  return [
    REVISION_LABEL,
    ...countLabels(MAX_PARTS_LIMIT, (i, n) => partLabel({ index: i + 1, count: n })),
  ];
}

/** Every "n/N" label for N up to `max`. */
function countLabels(max: number, label: (index: number, count: number) => string): string[] {
  return Array.from({ length: max }, (_, n) =>
    Array.from({ length: n + 1 }, (_, i) => label(i, n + 1)),
  ).flat();
}
