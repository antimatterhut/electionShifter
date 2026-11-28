// Copy-link control. The link always points at the live site.

export interface SharePanel {
  /** Show a full live-site link and put its query in the address bar (replaceState, no history entries). */
  set(url: string): void;
}

export function mountShare(host: HTMLElement): SharePanel {
  host.innerHTML = `
    <button type="button" id="copy-link">Copy link</button>
    <input id="share-link" type="text" readonly aria-label="Shareable link">
    <span id="copy-status" role="status"></span>`;
  const input = host.querySelector<HTMLInputElement>('#share-link')!;
  const status = host.querySelector<HTMLElement>('#copy-status')!;
  host.querySelector('#copy-link')!.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(input.value);
      status.textContent = 'Link copied.';
    } catch {
      input.select();
      status.textContent = 'Copy failed; the link is selected, press Ctrl+C.';
    }
  });
  return {
    set(url) {
      input.value = url;
      const query = url.slice(url.indexOf('?'));
      try {
        history.replaceState(null, '', query);
      } catch {
        /* replaceState can be blocked in odd contexts; the link box still works */
      }
    },
  };
}
