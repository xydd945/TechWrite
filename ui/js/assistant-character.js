/* Original inline artwork. Only filled or stroked character shapes participate
   in hit testing. The SVG viewport and decorative elements are pass-through. */
(function(SF){
  'use strict';
  SF.createCompanion=function(button){
    const tpl=document.createElement('template');
    tpl.innerHTML=`<svg class="dw-companion" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" viewBox="0 0 120 300">
      <defs>
        <linearGradient id="dw-lock" x2=".22" y2="1">
          <stop stop-color="#c3ffed"/><stop offset=".38" stop-color="#68ecd1"/><stop offset=".76" stop-color="#2fadaf"/><stop offset="1" stop-color="#187584"/>
        </linearGradient>
        <linearGradient id="dw-eye" x2="0" y2="1">
          <stop stop-color="#142b4e"/><stop offset=".58" stop-color="#23697e"/><stop offset="1" stop-color="#5dffcf"/>
        </linearGradient>
        <linearGradient id="dw-shell" x2=".45" y2="1">
          <stop stop-color="white"/><stop offset=".62" stop-color="#edfaff"/><stop offset="1" stop-color="#a0c0d3"/>
        </linearGradient>
        <linearGradient id="dw-coat" x2=".9" y2="1">
          <stop stop-color="#345377"/><stop offset=".6" stop-color="#182e4a"/><stop offset="1" stop-color="#112137"/>
        </linearGradient>
        <linearGradient id="dw-face" x2="0" y2="1">
          <stop stop-color="#ffccb7"/><stop offset=".52" stop-color="#fff1db"/><stop offset="1" stop-color="#ffe2c9"/>
        </linearGradient>
      </defs>
      <g stroke-linecap="round" stroke-linejoin="round" stroke="#13283e" stroke-width="1.7" class="companion-ink">
        <g fill="url(#dw-coat)">
          <path d="M39 190l21 3 2 28-10 49H39l-1-40-5-24z"/>
          <path d="M59 194l25-4 1 24-6 18 4 36-14 2-10-40-2-18"/>
          <path fill="#537596" stroke="none" d="M36 209l6 6 2 46h-3l-2-31zm27 7 6 8 4 35-10-32z"/>
          <path fill="#213956" d="M38 257l17 1-3 24q-8 7-30 2-1-7 11-12zM65 259l18-3 5 14q13 7 10 13-6 4-28 0z"/>
          <path fill="url(#dw-shell)" d="M36 269l11 5 6-4v10l-4 6H23q-5-10 13-17zM84 268l-9 6-6-3 1 12q21 6 29 0 2-7-15-15z"/>
          <path stroke="#66f1da" stroke-width="3" d="M24 283l24 1m25-2 24 0M40 263h11m19 2 11-2"/>
          <path d="M33 275l6 2m-3-5 6 2m40 0 6-2m-2 5 6-2"/>
        </g>
        <g class="companion-body">
          <path fill="#155267" d="M28 75l-8 57 18-9-7 19 41-15 23 7-2-14 12 6-9-55"/>
          <path fill="url(#dw-shell)" d="M78 136q19-4 19 25l5 22-16 12-9-25"/>
          <path fill="#66dfd0" d="M29 127q4-15 33-14 33-1 34 13l-13 22H32z"/>
          <path fill="url(#dw-coat)" d="M39 132l18-3 25 4 7 66-31 7-25-5z"/>
          <path fill="#fafbff" d="M52 125h16l5 15-14 18-12-17z"/>
          <path fill="url(#dw-lock)" d="M56 140l9-1-3 5 2 22-6 7-5-7 6-22z"/>
          <path fill="url(#dw-shell)" d="M43 126l14 16-5 50-5 18-20-4 6-45-8-23zM78 125l-13 17 2 49 7 18 20-6-10-33 6-29z"/>
          <path fill="#80ebd4" d="M44 124l-13 4 8 14 9-3 6 10 2-9zM75 124l11 4-6 12-9-2-5 11-1-8z"/>
          <path fill="none" stroke="#4d8ca4" d="M45 147l-2 9m32-9 1 5m-45 50 14 3 3-9m29 6 12-3"/>
          <path fill="#173450" d="M27 176l14 2-2 13-14-2z"/>
          <path stroke="#55f5da" d="M29 181l8 1"/>
          <g class="companion-arm">
            <path fill="url(#dw-shell)" d="M34 139q-8-5-13 6l-9 20 11 9q10-3 14-21"/>
            <g class="companion-wrist">
              <path fill="#ffe8cf" d="M11 141q-9-6-7-14 1-3 4 0l1-7q1-3 4-1l1 4q1-5 4-3l1 7q6-4 6 0l-5 13z"/>
              <path fill="#142d47" d="M8 137l14-2 2 11-13 3z"/>
              <path fill="url(#dw-shell)" d="M6 145l19-3 3 18q5 15-10 14-11-1-12-29z"/>
              <path stroke="#4ad9c4" stroke-width="3" d="M10 150l12-2"/>
              <path fill="none" d="M14 165l5-5 4 2"/>
            </g>
          </g>
          <g transform="rotate(-11 79 172)">
            <rect x="57" y="151" width="39" height="50" rx="4" fill="#365578"/>
            <rect x="60" y="154" width="33" height="41" rx="2" fill="#09293a"/>
            <path d="M67 157v34m9-34v34m9-34v34m-22-25h27m-27 9h27m-27 9h27" stroke="#7fc7df" stroke-width=".6" opacity=".42"/>
            <path class="companion-wave" d="M62 178h6l3-14 6 21 4-12 3 5h7" stroke="var(--core-color)" fill="none" stroke-width="2"/>
            <circle cx="64" cy="198" r="1.4" stroke="none" fill="var(--core-color)"/>
          </g>
          <path d="M98 173l-8 2-9-3q-5-1-4 4l-4 2q-4 5 5 10l12 2 9-3z" fill="#ffe8cf"/>
          <path fill="url(#dw-shell)" d="M97 163q17 25-3 31l-7-19 8-4"/>
          <path fill="#54ebd4" d="M92 172l7 20-6 3-7-19z"/>
          <g class="companion-head">
            <path class="companion-tuft" fill="url(#dw-lock)" d="M65 44Q56 8 34 19q20-3 25 25m5-3q2-21 15-17-9 1-11 17"/>
            <path fill="url(#dw-lock)" d="M17 89q-8-51 40-53 48-2 48 49l-7 30-63-2z"/>
            <path d="M20 89q-1-47 39-47t42 47" fill="none" stroke-width="6"/>
            <path d="M20 85q1-43 39-43 37 0 42 43" fill="none" stroke-width="2.7" stroke="#e3ffff"/>
            <path fill="#247d90" d="M31 113L20 123q-8-25 1-50l39-19 36 16q15 25 1 54l-7-9-5 15-49-2z"/>
            <path fill="url(#dw-face)" d="M28 89q-1-29 32-29t31 33q1 29-32 34-32-4-31-38z"/>
            <path fill="#fc9f96" opacity=".48" stroke="none" d="M32 107a7 3 0 1 0 14 0 7 3 0 1 0-14 0m41 0a7 3 0 1 0 14 0 7 3 0 1 0-14 0"/>
            <path fill="none" stroke="#994f56" d="M54 113q5 5 10 0"/>
            <g class="companion-eyes">${[44,74].map(x=>`<g transform="translate(${x} 96)">
              <ellipse rx="8.5" ry="9.8" fill="#fff" stroke="none"/>
              <g class="companion-gaze" stroke="none">
                <ellipse rx="6.6" ry="9" fill="url(#dw-eye)"/>
                <ellipse rx="3" ry="5" cy="-1" fill="#122d40"/>
                <circle cx="-3.2" cy="-4.5" r="2.6" fill="#fff"/><circle cx="3" cy="3" r="1.3" fill="#fff"/>
              </g><path d="M-9-6Q-3-13 8-7" fill="none" stroke="#24334e" stroke-width="3"/>
            </g>`).join('')}</g>
            <path fill="url(#dw-lock)" d="M22 110Q9 61 45 50q40-12 53 25l-3 30-7 12-5-32q-14-6-15-15l-1 14Q55 77 54 64L42 83l-1-7q-8 5-8 16l-3 25z"/>
            <path fill="#e7fff3" stroke="none" opacity=".8" d="M29 71l6-10v4l10-6-5 6 1 1zm44-14q13 2 18 16l-6-4v-4z"/>
            <path stroke="#233c56" stroke-width="3" d="M76 65l9 10m-3-12 8 9"/>
            <path fill="url(#dw-shell)" d="M23 81q-12-2-12 13t14 13l2-5-1-19zM97 81q12-2 12 13t-14 13l-2-5 1-19z"/>
            <path fill="#1a3857" d="M13 88h7v14h-7zm87 0h7v14h-7z"/>
            <path stroke="var(--core-color)" stroke-width="3" d="M16 92v6m87-6v6"/>
            <path d="M18 104q1 12 21 12" fill="none" stroke-width="2.5"/>
            <rect x="35" y="113" width="10" height="6" rx="3" fill="var(--core-color)"/>
          </g>
        </g>
      </g>
      <g class="companion-beacon" fill="var(--core-color)">
        <path d="M101 19q0 11-10 11 10 0 10 11 0-11 10-11-10 0-10-11M18 42q0 6-6 6 6 0 6 6 0-6 6-6-6 0-6-6"/>
      </g>
    </svg>`;
    const art=tpl.content.firstElementChild;
    button.append(art);
    // Track only over painted pixels. No per-frame document listener.
    button.addEventListener('pointermove',e=>{
      if(e.buttons||button.dataset.style!=='character'||button.dataset.motion==='0')return;
      const r=art.getBoundingClientRect();
      art.style.setProperty('--look-x',((e.clientX-r.x)/r.width-.5)*3+'px');
      art.style.setProperty('--look-y',Math.max(-1,Math.min(1,((e.clientY-r.y)/r.height-.32)*4))+'px');
    });
    button.addEventListener('pointerleave',()=>{art.style.removeProperty('--look-x');art.style.removeProperty('--look-y')});
    return art;
  };
})(window.SF);
