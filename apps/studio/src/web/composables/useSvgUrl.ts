import { onScopeDispose, ref, watch, type Ref, type WatchSource } from 'vue';

/**
 * An object URL for SVG text, for an `<img>` preview of what has not been saved (an image never
 * runs scripts or fetches; the text is never inlined). The previous URL is revoked as the text
 * changes and when the scope ends.
 */
export function useSvgUrl(text: WatchSource<string | null>): Ref<string | null> {
  const url = ref<string | null>(null);
  const revoke = () => {
    if (url.value) URL.revokeObjectURL(url.value);
    url.value = null;
  };
  watch(
    text,
    (svg) => {
      revoke();
      if (svg) url.value = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    },
    { immediate: true },
  );
  onScopeDispose(revoke);
  return url;
}
