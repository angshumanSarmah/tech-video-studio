import {
  boardFallbackCode,
  boardFallbackMessage,
  type GateBadge,
  type VideoSpec,
} from '@explainer-studio/shared';

/**
 * Gate 3 and 4's badges for boards a layout fallback kept (reliability-1 fixes 3 and 4): one per
 * beat whose board carries `fallback`, read live from the gate's spec, so a board drawn again
 * (or repaired by the Curator) loses its badge. Advisory: an unreadable board already blocks
 * through the Curator's `text_too_small_on_screen`. Pure.
 */
export function boardFallbackBadges(spec: VideoSpec): GateBadge[] {
  return (spec.scenes ?? []).flatMap((scene) =>
    scene.fallback
      ? [
          {
            beatId: scene.beatId,
            source: 'code' as const,
            code: boardFallbackCode(scene.fallback.kind),
            severity: 'advisory' as const,
            owner: 'generator' as const,
            message: boardFallbackMessage(scene.beatId, scene.fallback.kind, scene.fallback.codes),
            needsPlanChange: false,
          },
        ]
      : [],
  );
}
