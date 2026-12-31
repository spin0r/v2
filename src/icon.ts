// Inject V2 Favicon
const v2FaviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ff6363"/>
      <stop offset="100%" stop-color="#e5484d"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="16" fill="#0b0b0e"/>
  <rect x="2" y="2" width="60" height="60" rx="14" stroke="url(#g)" stroke-width="2.5" stroke-opacity="0.7"/>
  <text x="12" y="43" font-family="Inter, system-ui, sans-serif" font-size="30" font-weight="800" font-style="italic" fill="#ffffff" letter-spacing="-1.5">V2</text>
  <circle cx="51" cy="40" r="3.5" fill="url(#g)"/>
</svg>`;

const existing = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
const link: HTMLLinkElement = existing || document.createElement('link');
link.rel = 'icon';
link.type = 'image/svg+xml';
link.href = `data:image/svg+xml,${encodeURIComponent(v2FaviconSvg)}`;
if (!existing) document.head.appendChild(link);
