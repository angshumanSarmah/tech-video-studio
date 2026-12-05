import { INSTANCE_PIN_MESSAGE, primitivePinHost } from './pin-hosts.ts';
import {
  toJsonPath,
  type BeatScene,
  type SceneEvent,
  type SpecError,
} from '@explainer-studio/shared';
import { EventPartsSchema } from '../primitives/parts.ts';
import type { ElementRef } from '../primitives/types.ts';
import type { Registries } from './registries.ts';
import type { Scope, ScopeEntry } from './scope.ts';

/**
 * Registry checks that relate ids to each other: events that name parts (`params.parts`) and
 * props that point to other elements (`elementRefs`). Both read the beat's scope, so an element
 * inherited through `continuesPrevious` counts.
 */

type Path = (string | number)[];

/** Errors for one event's `params.parts`; `undefined` when the event names no parts. */
export function partErrors(event: SceneEvent, path: Path, scope: Scope): SpecError[] | undefined {
  if (event.params?.parts === undefined) return undefined;
  const partsPath = [...path, 'params', 'parts'];
  const parsed = EventPartsSchema.safeParse(event.params.parts);
  if (!parsed.success) {
    return parsed.error.issues.map((issue) => ({
      path: toJsonPath([...partsPath, ...issue.path]),
      code: issue.code,
      message: issue.message,
    }));
  }
  const [target, ...others] = event.targets;
  if (target === undefined || others.length > 0) {
    return [
      error(
        partsPath,
        'parts_need_one_target',
        'An event that names parts has exactly one target.',
      ),
    ];
  }
  const entry = scope.get(target);
  if (!entry?.actions) return [];
  return partsOf(entry, target, parsed.data, event, path);
}

function partsOf(
  entry: ScopeEntry,
  target: string,
  parts: readonly string[],
  event: SceneEvent,
  path: Path,
): SpecError[] {
  const partsPath = [...path, 'params', 'parts'];
  if (!entry.parts) {
    return [
      error(partsPath, 'unknown_part', `"${target}" (${entry.label}) has no parts to address.`),
    ];
  }
  const { ids, actions } = entry.parts;
  const unknown = parts.flatMap((id, k) =>
    ids.includes(id)
      ? []
      : [
          error(
            [...partsPath, k],
            'unknown_part',
            `"${target}" has no part "${id}". Its parts: ${ids.join(', ')}.`,
          ),
        ],
  );
  if (actions.includes(event.action)) return unknown;
  const message =
    `Parts of "${target}" (${entry.label}) do not support "${event.action}". ` +
    `Supported: ${actions.join(', ')}.`;
  return [...unknown, error([...path, 'action'], 'unsupported_action', message)];
}

/**
 * Element refs in an element's props that are missing from the scope, point to itself or to the
 * wrong kind, name parts the target lacks, or contain what cannot be contained (an overlay, or an
 * element another container in this beat already holds).
 */
export function elementRefErrors(
  scene: BeatScene,
  i: number,
  scope: Scope,
  registries: Registries,
): SpecError[] {
  const holders = new Map<string, string>();
  return scene.elements.flatMap((element, j) => {
    const definition = registries.primitives.get(element.primitive);
    if (!definition?.elementRefs) return [];
    const props = definition.propsSchema.safeParse(element.props);
    if (!props.success) return [];
    const propsPath = ['scenes', i, 'elements', j, 'props'];
    return definition.elementRefs(props.data).flatMap((ref) => {
      const path = [...propsPath, ...ref.path];
      const base = refError(element.id, ref, path, scope, registries);
      if (base) return [base];
      const entry = scope.get(ref.id);
      return [
        ...refPartErrors(ref, entry, propsPath),
        ...containErrors(element.id, ref, entry, path, holders, registries),
      ];
    });
  });
}

function refError(
  owner: string,
  ref: ElementRef,
  path: Path,
  scope: Scope,
  registries: Registries,
): SpecError | undefined {
  if (ref.id === owner) {
    return error(path, 'invalid_element_ref', `"${owner}" cannot point to itself.`);
  }
  const entry = scope.get(ref.id);
  const inner = ref.id.includes('/');
  if (ref.pin !== undefined && (inner || (entry && registries.patterns.has(entry.label)))) {
    const hosts = pinHosts(scope, owner, ref.pin === 'middle' ? 'middle' : 'sides', registries);
    const what = inner
      ? `inside the pattern instance "${ref.id.split('/')[0] ?? ''}"`
      : 'a pattern instance';
    return error(
      path,
      'invalid_element_ref',
      `"${ref.id}" is ${what}: ${INSTANCE_PIN_MESSAGE}. Pin to one of this board's own elements` +
        `${hosts.length > 0 ? ` (${hosts.join(', ')})` : ''}, or give it a zone instead.`,
    );
  }
  if (!entry) {
    const known = [...scope.keys()].filter((id) => id !== owner && !id.includes('/')).join(', ');
    return error(
      path,
      'unknown_element',
      `No element "${ref.id}" in this beat. In scope: ${known}.`,
    );
  }
  if (ref.primitives && !ref.primitives.includes(entry.label)) {
    const message = `"${ref.id}" is a ${entry.label}; expected ${ref.primitives.join(' or ')}.`;
    return error(path, 'invalid_element_ref', message);
  }
  return undefined;
}

/** The ids in scope that can take this kind of pin (never the owner or a pattern's elements). */
function pinHosts(
  scope: Scope,
  owner: string,
  side: 'sides' | 'middle',
  registries: Registries,
): string[] {
  return [...scope.entries()]
    .filter(([id]) => id !== owner && !id.includes('/'))
    .filter(([, entry]) => primitivePinHost(registries.primitives.get(entry.label)) === side)
    .map(([id]) => id);
}

/** A ref limited to parts (`bracket.parts`): each must be a part of the target. */
function refPartErrors(
  ref: ElementRef,
  entry: ScopeEntry | undefined,
  propsPath: Path,
): SpecError[] {
  if (!ref.parts || !entry?.actions) return [];
  const partsPath = [...propsPath, 'parts'];
  if (!entry.parts) {
    return [error(partsPath, 'unknown_part', `"${ref.id}" (${entry.label}) has no parts.`)];
  }
  const ids = entry.parts.ids;
  return ref.parts.flatMap((id, k) =>
    ids.includes(id)
      ? []
      : [
          error(
            [...partsPath, k],
            'unknown_part',
            `"${ref.id}" has no part "${id}". Its parts: ${ids.join(', ')}.`,
          ),
        ],
  );
}

/** A contained element is never an overlay and sits in one container per beat. */
function containErrors(
  owner: string,
  ref: ElementRef,
  entry: ScopeEntry | undefined,
  path: Path,
  holders: Map<string, string>,
  { primitives }: Registries,
): SpecError[] {
  if (!ref.contains || !entry) return [];
  if (primitives.get(entry.label)?.layer === 'overlay') {
    const message = `"${ref.id}" is an overlay (${entry.label}); overlays cannot be put inside "${owner}".`;
    return [error(path, 'invalid_element_ref', message)];
  }
  const holder = holders.get(ref.id);
  if (holder !== undefined && holder !== owner) {
    const message = `"${ref.id}" is already inside "${holder}"; an element sits in one container.`;
    return [error(path, 'invalid_element_ref', message)];
  }
  holders.set(ref.id, owner);
  return [];
}

function error(path: Path, code: string, message: string): SpecError {
  return { path: toJsonPath(path), code, message };
}

/** The code for a pin to an element whose primitive hosts none (`hostsPins: false`). */
export const PIN_HOST_REFUSED = 'pin_host_refused';

/**
 * Pins to an element whose primitive hosts none (a stat card): pinned there, the label reads as
 * a property of that element (reliability-2 run 6: "one read waits" on the 90% card). A warning
 * (the layout places such a pin on its own, so the spec still renders), repaired and blocking.
 */
export function pinHostWarnings(
  scenes: readonly BeatScene[],
  scopes: readonly Scope[],
  registries: Registries,
): SpecError[] {
  return scenes.flatMap((scene, i) => {
    const scope: Scope = scopes[i] ?? new Map<string, ScopeEntry>();
    return scene.elements.flatMap((element, j) => {
      const definition = registries.primitives.get(element.primitive);
      const props = definition?.propsSchema.safeParse(element.props);
      if (!definition?.elementRefs || !props?.success) return [];
      return definition.elementRefs(props.data).flatMap((ref) => {
        const entry = scope.get(ref.id);
        if (ref.pin === undefined || !entry) return [];
        if (registries.primitives.get(entry.label)?.hostsPins !== false) return [];
        const path = ['scenes', i, 'elements', j, 'props', ...ref.path];
        const message = noPinHostMessage(element.id, ref, entry, scope, registries);
        return [error(path, PIN_HOST_REFUSED, message)];
      });
    });
  });
}

/**
 * A pin to a primitive that hosts none (a stat card): pinned there, the label reads as a
 * property of that element. Points at the elements that can take the pin, and asks for the one
 * the label describes, never one picked because it has room.
 */
function noPinHostMessage(
  owner: string,
  ref: ElementRef,
  entry: ScopeEntry,
  scope: Scope,
  registries: Registries,
): string {
  const hosts = pinHosts(scope, owner, ref.pin === 'middle' ? 'middle' : 'sides', registries);
  const choose = hosts.length > 0 ? ` (on this board: ${hosts.join(', ')})` : '';
  return (
    `"${ref.id}" is a ${entry.label}, which hosts no pins: "${owner}" would read as a property ` +
    `of it. Pin "${owner}" to the element its words describe${choose}, or give it a zone instead.`
  );
}
