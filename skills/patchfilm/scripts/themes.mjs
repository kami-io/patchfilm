// Palettes are shared by the static SVG, animated SVG and raster exporter.
export const palettes = {
  ember: {
    bg: '#180f16', wash: '#943322', sun: '#ff592e', sky: '#ffb68a', ink: '#ffe9d6',
    panel: '#19171b', rim: '#594141', text: '#faf0e8', muted: '#b8a7a5',
    add: '#7eedba', del: '#ff998b', addBg: '#18342e', delBg: '#442429',
    keyword: '#e8a3ff', string: '#b6e89b', number: '#ffbc80', fn: '#91d6ff',
  },
  lagoon: {
    bg: '#081621', wash: '#135375', sun: '#5be2ce', sky: '#d1fff6', ink: '#edfafa',
    panel: '#0c1a28', rim: '#30536a', text: '#ecf7ff', muted: '#9eb6cc',
    add: '#78efc5', del: '#ff9eac', addBg: '#0e3c3b', delBg: '#43283a',
    keyword: '#c6a9ff', string: '#9fe5d4', number: '#ffcd79', fn: '#85caff',
  },
  paper: {
    bg: '#efe8d6', wash: '#e3b584', sun: '#d2351c', sky: '#933a20', ink: '#31241e',
    panel: '#fffaf0', rim: '#c9ae8d', text: '#29221e', muted: '#756458',
    add: '#056339', del: '#a82e23', addBg: '#daf1dd', delBg: '#ffe1d9',
    keyword: '#8f2f81', string: '#32613a', number: '#883e10', fn: '#165dae',
  },
  mono: {
    bg: '#0d0e10', wash: '#232529', sun: '#cbced4', sky: '#a2aab5', ink: '#f0f0ef',
    panel: '#191b1e', rim: '#414449', text: '#f8f8f8', muted: '#a6a9af',
    add: '#adf2bc', del: '#ffada9', addBg: '#1f3929', delBg: '#402326',
    keyword: '#bcbfc7', string: '#f4f3d9', number: '#c7dcf8', fn: '#fefefe',
  },
}

// A woodblock landscape built only from SVG primitives. No linked fonts,
// filters, images or JavaScript are needed to open an exported film.
export function landscape(theme) {
  const p = palettes[theme]
  if (theme === 'mono') return `<rect width="1280" height="720" fill="${p.bg}"/>`
  const lines = Array.from({ length: 10 }, (_, i) =>
    `<path d="M-20 ${642 + i * 11} C190 ${598 + i * 12} 215 ${768 + i * 6} 542 ${704 + i * 7} S1050 ${660 + i * 13} 1320 ${587 + i * 9}"/>`,
  ).join('')
  return `<defs>
<radialGradient id="glow" cx="82%" cy="17%" r="80%" gradientTransform="translate(0 -.064) scale(1 1.38)">
  <stop stop-color="${p.wash}"/><stop offset="1" stop-color="${p.bg}"/>
</radialGradient>
<linearGradient id="sun" x2="0" y2="1">
  <stop stop-color="${p.sun}"/><stop offset="1" stop-color="${p.sky}"/>
</linearGradient>
</defs>
<rect width="1280" height="720" fill="url(#glow)"/>
<circle cx="1056" cy="145" r="112" fill="url(#sun)"/>
<g fill="none" stroke="${p.sky}" stroke-width="1" opacity=".27">
  <circle cx="1056" cy="145" r="125"/><circle cx="1056" cy="145" r="134"/>
  <path d="M885 95h98q11 0 11 -7t-11 -7h-37q-8 0 -8 -5t8 -5h131M1090 113h65q7 0 7 -6t-7 -6h-37M1138 94h170"/>
  <g class="pfTide">${lines}</g>
</g>
<g fill="${p.bg}">
  <path opacity=".36" d="M530 249L672 170 732 185 798 153 815 159 878 127 907 134 930 126 1003 153 1022 144 1042 149 1132 105 1153 111 1204 71 1235 90 1280 65V230Z"/>
  <path opacity=".67" d="M609 202L695 183 722 185 804 163 837 151 949 178 972 162 986 166 1008 146 1061 164 1122 140 1144 143 1221 97 1231 105 1280 80V232Z"/>
  <path d="M753 224L850 196 915 207 995 167 1035 190 1091 165 1110 171 1194 140 1217 145 1280 122V248Z"/>
  <path class="pfBirds" d="M984 100q14 -3 25 6 8 -11 21 -10 -12 3 -19 15l-4 1q-9 -10 -23 -12M1048 70q12 -1 20 5 5 -7 15 -7 -8 3 -14 11l-3 1q-7 -8 -18 -10M1084 94q7 -1 15 3 6 -4 13 -4 -7 2 -12 8h-2q-6 -5 -14 -7"/>
</g>`
}
