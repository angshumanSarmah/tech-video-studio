import { specAssetUses } from '@explainer-studio/renderer/catalog';
import type {
  LogoChangeResponse,
  LogoSlot,
  LogoSlotDto,
  RunLogosResponse,
  VideoSpec,
} from '@explainer-studio/shared';
import { readFileSync, rmSync } from 'node:fs';
import {
  checkLogoFile,
  LOGO_EXTENSIONS,
  logoExtensionOf,
  logoFilePath,
  logoFilesOf,
  type LogoExtension,
} from '../assets/logo-file.ts';
import { resolveDataPath, writeDataFileAtomically } from '../data-files.ts';
import type { Db, Executor } from '../db/client.ts';
import { appendEvent } from '../db/repositories/events.ts';
import type { Run } from '../db/repositories/runs.ts';
import { ConflictError, InvalidEditError, NotFoundError } from '../errors.ts';
import { requireRun } from '../orchestrator/snapshot.ts';
import { runSpec, waitingSpecGate } from './missing-assets.ts';
import { rerunRunIn } from './run-control.ts';

/**
 * A run's logo slots (P1D.6, Phase 1D U9): the `logo_<slug>` slots its spec declares (read from
 * the gate it waits at, else its latest spec), each filled by the user's own file at
 * `runs/<id>/logos/<slot>.svg|png` (`checkLogoFile`: SVG or PNG, at most 300 KB and 1024 px, no
 * scripts or external references; one file a slot). Never fetched, never drawn by an agent. A
 * run waiting at gate 3 or 4 whose boards draw the slot renders its stills (or draft) again; the
 * render caches hash the logo, so only the beats drawing it change. A done or cancelled run keeps
 * the files its video was made with.
 */

export interface LogoUpload {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export function runLogos(db: Executor, dataDir: string, runId: number): RunLogosResponse {
  const run = requireRun(db, runId);
  const { specVersionId, spec } = runSpec(db, dataDir, run);
  return {
    runId,
    specVersionId,
    slots: spec ? declaredSlots(spec).map((slot) => slotDto(dataDir, run.id, spec, slot)) : [],
    editable: isEditable(run),
  };
}

/** Fills a slot with the user's file, replacing the one it had (of either type). */
export function uploadLogo(
  db: Db,
  dataDir: string,
  runId: number,
  slotId: string,
  file: LogoUpload,
): LogoChangeResponse {
  const ext = logoExtensionOf(file.name);
  if (!ext) {
    const types = Object.keys(LOGO_EXTENSIONS).join(' or ');
    throw new InvalidEditError(`A logo is an ${types} file.`, [
      { path: '$.file', message: `${file.name}: send an ${types} file.` },
    ]);
  }
  const check = checkLogoFile(file.bytes, ext);
  if (!check.ok) {
    throw new InvalidEditError(`The logo cannot be used: ${check.problem}`, [
      { path: '$.file', message: check.problem },
    ]);
  }
  return changeSlot(db, dataDir, runId, slotId, `Logo ${slotId} filled with your file.`, () => {
    writeDataFileAtomically(dataDir, logoFilePath(runId, slotId, ext), file.bytes);
    removeOthers(dataDir, runId, slotId, ext);
  });
}

/** Empties a slot: the draft draws its placeholder again, and the final render refuses it. */
export function removeLogo(
  db: Db,
  dataDir: string,
  runId: number,
  slotId: string,
): LogoChangeResponse {
  return changeSlot(db, dataDir, runId, slotId, `Logo ${slotId} removed.`, () =>
    removeOthers(dataDir, runId, slotId, null),
  );
}

function changeSlot(
  db: Db,
  dataDir: string,
  runId: number,
  slotId: string,
  message: string,
  write: () => void,
): LogoChangeResponse {
  return db.transaction((tx) => {
    const run = requireRun(tx, runId);
    if (!isEditable(run)) {
      throw new ConflictError(
        `Run ${runId} is ${run.status}: its logos are what it was made with.`,
      );
    }
    const { spec } = runSpec(tx, dataDir, run);
    const slot = spec ? declaredSlots(spec).find((s) => s.id === slotId) : undefined;
    if (!spec || !slot) throw new NotFoundError(`Logo slot of run ${runId}`, slotId);
    write();
    appendEvent(tx, { runId, type: 'log', payload: { level: 'info', message } });
    const dto = slotDto(dataDir, runId, spec, slot);
    return { slot: dto, refreshed: refreshRun(tx, dataDir, run, dto) };
  });
}

/** A run waiting at gate 3 or 4 whose boards draw the slot renders again from its stills/draft. */
function refreshRun(tx: Executor, dataDir: string, run: Run, slot: LogoSlotDto): boolean {
  const gate = waitingSpecGate(run);
  if (!gate || slot.beatIds.length === 0) return false;
  rerunRunIn(tx, dataDir, run.id, { from: gate === 'scenes' ? 'stills' : 'draft', only: false });
  return true;
}

function declaredSlots(spec: VideoSpec): readonly LogoSlot[] {
  return spec.logos ?? [];
}

function slotDto(dataDir: string, runId: number, spec: VideoSpec, slot: LogoSlot): LogoSlotDto {
  const files = logoFilesOf(dataDir, runId, slot.id);
  const beatIds = [
    ...new Set(specAssetUses(spec).flatMap((u) => (u.id === slot.id ? [u.beatId] : []))),
  ];
  const [file] = files;
  const base = { id: slot.id, label: slot.label, beatIds };
  if (!file) return { ...base, path: null, mime: null, problem: null };
  if (files.length > 1) {
    return { ...base, path: null, mime: null, problem: 'Both an SVG and a PNG: upload one again.' };
  }
  const check = checkLogoFile(readFileSync(resolveDataPath(dataDir, file.path)), file.ext);
  return {
    ...base,
    path: file.path,
    mime: LOGO_EXTENSIONS[file.ext],
    problem: check.ok ? null : check.problem,
  };
}

function removeOthers(
  dataDir: string,
  runId: number,
  slotId: string,
  keep: LogoExtension | null,
): void {
  for (const file of logoFilesOf(dataDir, runId, slotId)) {
    if (file.ext !== keep) rmSync(resolveDataPath(dataDir, file.path));
  }
}

function isEditable(run: Run): boolean {
  return run.status !== 'done' && run.status !== 'cancelled';
}
