import { useEffect } from 'react';
import { prewarmStream } from './bridge';

/**
 * Details pages: the film / episode the Play button opens has its servers' names looked up as soon as it is known
 * (NexusAndroid.prewarm: DNS only, throttled in the shell, never a connection to the stream), so pressing Play does not
 * wait for them. Nothing in a browser.
 */
export function usePrewarm(item: { id: string; url?: string } | undefined): void {
  const id = item?.id;
  const url = item?.url;
  useEffect(() => { if (id && url) prewarmStream(id, url); }, [id, url]);
}
