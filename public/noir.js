(() => {
  const $ = (s) => document.querySelector(s);

  const spot = $('.spot');
  if (spot && !matchMedia('(pointer:coarse)').matches) {
    addEventListener('pointermove', (e) => {
      spot.classList.add('on');
      spot.style.transform = `translate(${e.clientX}px,${e.clientY}px)`;
    }, { passive: true });
  }

  window.noirAuth = {
    getKey: () => localStorage.getItem('dx_noir_key') || '',
    setKey: (k) => localStorage.setItem('dx_noir_key', k),
    clearKey: () => localStorage.removeItem('dx_noir_key'),
    api: async (path, method = 'GET', body = null) => {
      const key = localStorage.getItem('dx_noir_key') || '';
      const res = await fetch('/api/' + path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-access-key': key
        },
        body: body ? JSON.stringify(body) : undefined
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      return json;
    }
  };
})();
