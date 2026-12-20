// Pictures put into a document: read from a file (chosen, pasted or dropped) into what the document
// editor keeps, a "data:" address with the picture's own size.
//
// Word takes PNG, JPEG, GIF and BMP pictures; anything else a browser can show (WebP, SVG, AVIF…) is
// redrawn as a PNG on the way in, so the Word file is always one Word can open.
const KEEP = /^image\/(png|jpeg|gif|bmp)$/;
// the width of the writing on the page (16 cm): a picture is placed no wider than this
export const TEXT_WIDTH = 605;

const asDataUrl = (blob) =>
  new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = () => fail(r.error);
    r.readAsDataURL(blob);
  });
const loaded = (src) =>
  new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => fail(new Error('not a picture'));
    img.src = src;
  });

export const isPicture = (file) => /^image\//.test(file?.type || '');

// { src, width, height } for a picture file (a File or Blob), placed no wider than the writing.
export async function readPicture(file) {
  let src = await asDataUrl(file);
  const img = await loaded(src);
  let w = img.naturalWidth || 300;
  let h = img.naturalHeight || 200;
  if (!KEEP.test(file.type)) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    src = c.toDataURL('image/png');
  }
  if (w > TEXT_WIDTH) {
    h = Math.round((h * TEXT_WIDTH) / w);
    w = TEXT_WIDTH;
  }
  return { src, width: w, height: h, alt: (file.name || '').replace(/\.[^.]+$/, '') };
}
