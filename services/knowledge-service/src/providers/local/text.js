// Shared tokenisation for the local (non-Azure) providers.
const STOP = new Set('a an and are as at be by can do does for from has have how i if in is it its my of on or our plan plans policy policies the this to under what when which who will with you your me we any all there their about is are was were be been not no insurance insurer securelife ltd company please tell know get'.split(' '));

export function stem(w) {
  if (w.length > 5 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('es') && !w.endsWith('ses')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function terms(text) {
  return (String(text).toLowerCase().match(/[a-z0-9]+/g) || []).filter((w) => !STOP.has(w) && w.length > 1).map(stem);
}
