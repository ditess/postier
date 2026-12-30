'use strict';
/* La matière de Postier : une forme liquide faite de doigts arrondis, séparés par des fentes fines, qui respire sur le noir.
   Chaque fente est un rayon courbé ; la couleur suit la pente de la surface, du cyan (à gauche) au cramoisi (à droite).
   Usage : <canvas data-matiere></canvas>, puis canvas.matiere.ouvrir(0 à 1) pour écarter les doigts. */
(() => {
  const N = 8;
  const SOMMET = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
  const FRAGMENT = `
precision highp float;
uniform vec2 uTaille; uniform float uT, uGrain; uniform vec2 uLum;
uniform vec4 uFente[${N}]; uniform float uAngle[${N}], uLong[${N}];
const float TAU = 6.2831853, DOUX = 9., NET = 30.;
vec2 plie(vec2 p){
  float v = .75 * sin(uT * .23) * (length(p) - .35), c = cos(v), n = sin(v); p = mat2(c, n, -n, c) * p;
  p += .20 * vec2(sin(p.y * 2.2 + uT * .47), sin(p.x * 2. - uT * .39));
  p += .06 * vec2(sin(p.y * 4.6 - uT * .61 + 1.), sin(p.x * 4.1 + uT * .53 + 2.));
  return p;
}
/* x : distance au bord, nette, pour la silhouette ; y : la même très adoucie, pour la couleur. */
vec2 champ(vec2 q){
  vec2 p = plie(q);
  float a = atan(p.y, p.x), r = length(p), douce = 0., nette = 0., poids = 1e-5, bout = 0.;
  for (int k = 0; k < ${N}; k++) {
    vec4 f = uFente[k];                                   // direction, racine, largeur
    float long_ = dot(p, f.xy), cote = abs(p.x * f.y - p.y * f.x), au = long_ - f.z;
    float d = au > 0. ? cote : length(vec2(cote, au));    // bout de fente arrondi
    d -= .011 + f.w * smoothstep(0., .75, au);
    douce += exp(-DOUX * d); nette += exp(-NET * d);
    float ecart = mod(a - uAngle[k] + TAU * .5, TAU) - TAU * .5, w = exp(-16. * ecart * ecart) + 1e-5; // longueur fondue d'un doigt à l'autre
    bout += w * uLong[k]; poids += w;
  }
  bout /= poids;
  float fentes = -log(nette) / NET, tour = exp(-DOUX * (bout - r));
  return vec2(-log(exp(-DOUX * fentes) + tour), -log(douce + tour)) / DOUX;
}
/* s : pente vers la lumière ; f : force de la pente. À plat, la matière s'éteint ; sur les bords, elle passe du bleu au cramoisi par le violet. */
vec3 iris(float s, float f){
  vec3 c = vec3(.60, .13, .74);
  c = mix(c, vec3(.52, .02, .36), smoothstep(-1.0, -.66, s));
  c = mix(c, vec3(.46, .00, .24), smoothstep(-.70, -.38, s));
  c = mix(c, vec3(.42, .06, .66), smoothstep(-.40, -.06, s));
  c = mix(c, vec3(.31, .22, .97), smoothstep(-.08, .30, s));
  c = mix(c, vec3(.20, .40, 1.0), smoothstep(.40, .76, s));
  c = mix(c, vec3(.25, .62, .80), smoothstep(.80, 1.02, s));
  vec3 creux = mix(vec3(.17, .01, .09), vec3(.02, .27, .40), smoothstep(-.16, .16, s));
  return mix(creux, c, smoothstep(.06, .46, f));
}
float hasard(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main(){
  float pix = 2.5 / min(uTaille.x, uTaille.y);
  vec2 p = (gl_FragCoord.xy * 2. - uTaille) / min(uTaille.x, uTaille.y) * 1.38;
  float d = champ(p).x;
  float masque = smoothstep(-pix * .5, pix * .9, d);
  if (masque <= 0.) { gl_FragColor = vec4(0.); return; }
  float e = .012;
  vec2 g = vec2(champ(p + vec2(e, 0.)).y - champ(p - vec2(e, 0.)).y, champ(p + vec2(0., e)).y - champ(p - vec2(0., e)).y) / (2. * e);
  g *= 1. - .88 * smoothstep(.02, .42, d);
  vec3 c = iris(clamp(dot(g, uLum) * 1.08, -1., 1.05), length(g));
  c *= 1. + uGrain * (hasard(gl_FragCoord.xy + fract(uT) * 61.) - .5);
  gl_FragColor = vec4(c * masque, masque);
}`;

  function creer(canvas) {
    const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false });
    const vide = { ouvrir() {}, dessiner() {} };
    if (!gl) { canvas.classList.add('sans-webgl'); return vide; }
    const prog = gl.createProgram();
    for (const [type, code] of [[gl.VERTEX_SHADER, SOMMET], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, code); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.error(gl.getShaderInfoLog(s)); canvas.classList.add('sans-webgl'); return vide; }
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog); gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.bindAttribLocation(prog, 0, 'a'); gl.vertexAttribPointer(gl.getAttribLocation(prog, 'a'), 2, gl.FLOAT, false, 0, 0);
    const u = n => gl.getUniformLocation(prog, n);
    const lieu = { taille: u('uTaille'), t: u('uT'), grain: u('uGrain'), lum: u('uLum'), fente: u('uFente'), angle: u('uAngle'), long_: u('uLong') };
    const dir = new Float32Array(N), fente = new Float32Array(N * 4), angle = new Float32Array(N), long_ = new Float32Array(N);
    let ouvre = 0, cible = 0, lx = 0, cibleX = 0;

    function dessiner(t) {
      const dpr = Math.min(devicePixelRatio || 1, 1.5), l = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
      if (!l || !h) return;
      if (canvas.width !== l || canvas.height !== h) { canvas.width = l; canvas.height = h; }
      ouvre += (cible - ouvre) * .09; lx += (cibleX - lx) * .05;
      for (let k = 0; k < N; k++) {
        const a = (k / N) * Math.PI * 2 + .15 * Math.sin(k * 5.1) + .11 * Math.sin(t * .41 + k * 1.9);
        const racine = (k % 2 ? .50 : .19) + (k % 2 ? .15 : .05) * Math.sin(t * .37 + k * 3.3) - .06 * ouvre; // une fente sur deux ne va pas jusqu'au cœur
        const large = .012 + .035 * Math.sin(k * 3.9 + 1) + .04 * Math.sin(t * .31 + k * 2.2) + .06 * ouvre;
        fente.set([Math.cos(a), Math.sin(a), Math.max(.03, racine), Math.max(0, large)], k * 4);
        dir[k] = a;
        long_[k] = .87 + .11 * Math.sin(k * 4.3 + 2) + .09 * Math.sin(t * .45 + k * 2.6) + .10 * ouvre;
      }
      for (let k = 0; k < N; k++) angle[k] = (dir[k] + (k + 1 < N ? dir[k + 1] : dir[0] + Math.PI * 2)) / 2; // milieu de chaque doigt
      gl.viewport(0, 0, l, h);
      gl.uniform2f(lieu.taille, l, h); gl.uniform1f(lieu.t, t); gl.uniform1f(lieu.grain, .2);
      const b = .42 + lx * .5; gl.uniform2f(lieu.lum, Math.cos(b), Math.sin(b));
      gl.uniform4fv(lieu.fente, fente); gl.uniform1fv(lieu.angle, angle); gl.uniform1fv(lieu.long_, long_);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    addEventListener('pointermove', e => { cibleX = (e.clientX / innerWidth - .5) * 2; }, { passive: true });

    const calme = matchMedia('(prefers-reduced-motion: reduce)');
    const depart = +canvas.dataset.depart || 18;
    let vu = true, derniere = 0;
    new IntersectionObserver(l => { vu = l[l.length - 1].isIntersecting; }).observe(canvas);
    (function image(ms) {
      requestAnimationFrame(image);
      if (!vu || document.hidden || ms - derniere < 15) return;
      if (calme.matches && derniere && cible === 0 && canvas.width === Math.round(canvas.clientWidth * Math.min(devicePixelRatio || 1, 1.5))) return;
      derniere = ms;
      dessiner(depart + (calme.matches ? 0 : ms / 1000));
    })(0);
    return { ouvrir(v) { cible = v; }, dessiner };
  }
  for (const c of document.querySelectorAll('canvas[data-matiere]')) c.matiere = creer(c);
})();
