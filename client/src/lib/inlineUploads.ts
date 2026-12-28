// Puts the uploaded images of a document INTO it, as data: URLs, before it is
// drawn on a canvas. html2canvas asks for images without cookies, and since
// 2026-12-29 a file under /uploads opens only for a signed-in browser: left to it,
// the clinic's logo would be missing from the picture of the printed sheet that is
// filed in the patient's record.

import { API_URL } from "./api";

export async function inlineUploads(doc: Document): Promise<void> {
  const from = `${new URL(API_URL, window.location.href).origin}/uploads/`;
  await Promise.all(Array.from(doc.images).filter((img) => img.src.startsWith(from)).map(async (img) => {
    try {
      // no-store: a copy cached by an <img> tag may lack the CORS header.
      const res = await fetch(img.src, { mode: "cors", credentials: "include", cache: "no-store" });
      if (!res.ok) return;
      const blob = await res.blob();
      const data = await new Promise<string>((done, fail) => {
        const r = new FileReader();
        r.onload = () => done(String(r.result));
        r.onerror = () => fail(r.error);
        r.readAsDataURL(blob);
      });
      const drawn = new Promise((done) => { img.onload = img.onerror = () => done(null); });
      img.src = data;
      await drawn;
    } catch { /* the image stays as it was: the sheet is still filed */ }
  }));
}
