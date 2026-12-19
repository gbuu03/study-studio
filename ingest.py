#!/usr/bin/env python3
"""
Study Studio - document extractor.

Extracts a document into a page-by-page JSONL cache (and page images) so the
Node server can build a searchable, structured study workspace.

Supports: PDF (text layer, OCR fallback for scanned pages), DOCX, EPUB, TXT, MD.
Progress is printed to stdout as JSON lines.

Usage:
    python ingest.py --file <path> --out <dir> [--workers 4] [--ocr-dpi 200]
                     [--lang eng] [--mode auto|ocr|text] [--start N] [--end N]
"""
import argparse
import json
import os
import re
import sys
import time
import zipfile
from pathlib import Path


def _setup_tesseract():
    cands = []
    if os.environ.get("TESSDATA_PREFIX"):
        cands.append(os.environ["TESSDATA_PREFIX"])
    cands += [
        r"C:\Program Files\Tesseract-OCR\tessdata",
        r"C:\Program Files (x86)\Tesseract-OCR\tessdata",
        "/usr/share/tesseract-ocr/5/tessdata",
        "/usr/share/tesseract-ocr/4.00/tessdata",
        "/usr/share/tessdata",
        "/opt/homebrew/share/tessdata",
        "/usr/local/share/tessdata",
    ]
    for c in cands:
        try:
            if c and os.path.isdir(c) and os.path.exists(os.path.join(c, "eng.traineddata")):
                os.environ["TESSDATA_PREFIX"] = c
                exe_dir = os.path.dirname(c.rstrip("/\\"))
                if os.path.isdir(exe_dir):
                    path = os.environ.get("PATH", "")
                    if exe_dir not in path.split(os.pathsep):
                        os.environ["PATH"] = exe_dir + os.pathsep + path
                return True
        except Exception:
            continue
    return False


TESS_OK = _setup_tesseract()

try:
    import pymupdf  # type: ignore
except Exception:  # pragma: no cover
    try:
        import fitz as pymupdf  # type: ignore
    except Exception:
        pymupdf = None


# ----------------------------------------------------------------------------
# PDF extraction
# ----------------------------------------------------------------------------

_W = {}


def _init_worker(pdf_path, imgs_dir, dpi, lang, mode):
    _W["doc"] = pymupdf.open(pdf_path)
    _W["imgs"] = Path(imgs_dir)
    _W["dpi"] = dpi
    _W["lang"] = lang
    _W["mode"] = mode


def _clean(s):
    return re.sub(r"\s+", " ", s or "").strip()


def _lines_from_dict(d):
    out = []
    for bi, b in enumerate(d.get("blocks", [])):
        if b.get("type", 0) != 0:
            continue
        li = 0
        for l in b.get("lines", []):
            raw_spans = l.get("spans", [])
            spans = [s for s in raw_spans if s.get("text", "").strip()]
            if not spans:
                continue
            text = _clean("".join(s.get("text", "") for s in raw_spans))
            if not text:
                continue
            try:
                sizes = [float(s.get("size", 0)) for s in spans]
                size = max(sizes) if sizes else 0.0
                bold = any(
                    (int(s.get("flags", 0)) & 16) or ("bold" in str(s.get("font", "")).lower())
                    for s in spans
                )
            except Exception:
                size, bold = 0.0, False
            x0, y0, x1, y1 = l.get("bbox", (0, 0, 0, 0))
            out.append(
                {
                    "b": bi,
                    "l": li,
                    "x": round(float(x0), 1),
                    "y": round(float(y0), 1),
                    "w": round(float(x1) - float(x0), 1),
                    "h": round(float(y1) - float(y0), 1),
                    "size": round(float(size), 2),
                    "bold": bool(bold),
                    "text": text,
                }
            )
            li += 1
    # Stable reading order
    out.sort(key=lambda z: (round(z["y"] / 4.0), z["x"]))
    return out


def _merge_rows(lines, max_gap=24.0):
    """Merge same-row fragments (OCR splits footers, table cells, etc.)."""
    if not lines:
        return lines
    rows = []
    for l in sorted(lines, key=lambda z: (z["y"], z["x"])):
        if rows and abs(l["y"] - rows[-1][0]["y"]) <= 3.5:
            rows[-1].append(l)
        else:
            rows.append([l])
    merged = []
    for row in rows:
        row.sort(key=lambda z: z["x"])
        cur = dict(row[0])
        cur_x1 = cur["x"] + cur["w"]
        for nxt in row[1:]:
            gap = nxt["x"] - cur_x1
            if -8 <= gap <= max_gap:
                sep = " " if cur["text"] and nxt["text"] and not cur["text"].endswith(("-", "—", "/")) else ""
                cur["text"] = _clean(cur["text"] + sep + nxt["text"])
                cur_x1 = max(cur_x1, nxt["x"] + nxt["w"])
                cur["w"] = round(cur_x1 - cur["x"], 1)
                cur["h"] = max(cur["h"], nxt["h"])
                cur["size"] = max(cur["size"], nxt["size"])
            else:
                merged.append(cur)
                cur = dict(nxt)
                cur_x1 = cur["x"] + cur["w"]
        merged.append(cur)
    return merged


def _extract_pdf_page(pdf_path, pno, out_dir, dpi, lang, mode, workers_dummy=1):
    """Process one page (0-based pno) -> page record."""
    doc = _W.get("doc")
    if doc is None or _W.get("_path") != pdf_path:
        doc = pymupdf.open(pdf_path)
        _W["doc"] = doc
        _W["_path"] = pdf_path
    imgs_dir = Path(out_dir) / "imgs"
    page = doc[pno]
    ocr = False
    d = None
    if mode in ("auto", "text"):
        try:
            d = page.get_text("dict")
        except Exception:
            d = None
        if d is not None:
            alpha = 0
            for b in d.get("blocks", []):
                for l in b.get("lines", []):
                    for s in l.get("spans", []):
                        alpha += sum(ch.isalpha() for ch in s.get("text", ""))
            if alpha < 25:
                d = None
    if d is None and mode != "text":
        if not TESS_OK:
            raise RuntimeError(
                "Tesseract OCR is not available (tessdata with eng.traineddata not found)."
            )
        tp = page.get_textpage_ocr(language=lang, dpi=dpi, full=True)
        try:
            d = tp.extractDICT()
        except Exception:
            d = tp.get_text("dict")
        ocr = True
    if d is None:
        d = {"blocks": []}
    lines = _lines_from_dict(d)
    if ocr:
        lines = _merge_rows(lines)

    # --- page image (used as the visual page in the reader) ---
    img_name = f"p{pno + 1:04d}.jpg"
    img_path = imgs_dir / img_name
    pw = ph = 0
    if not img_path.exists():
        saved = False
        if ocr:
            try:
                imgs = page.get_images(full=True)
                if len(imgs) == 1:
                    info = doc.extract_image(imgs[0][0])
                    if info and info.get("ext") in ("jpeg", "jpg"):
                        raw = info["image"]
                        # basic sanity: image should cover most of the page
                        if len(raw) > 3000:
                            img_path.write_bytes(raw)
                            pw, ph = int(info.get("width", 0)), int(info.get("height", 0))
                            saved = True
            except Exception:
                saved = False
        if not saved:
            try:
                zoom = 1.6 if ocr else 1.45
                pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
                pix.save(str(img_path), jpg_quality=80)
                pw, ph = pix.width, pix.height
            except Exception:
                img_name = None
    else:
        try:
            pm = pymupdf.Pixmap(str(img_path))
            pw, ph = pm.width, pm.height
        except Exception:
            pw = ph = 0

    rec = {
        "n": pno + 1,
        "ocr": ocr,
        "w": round(float(page.rect.width), 1),
        "h": round(float(page.rect.height), 1),
        "img": img_name,
        "pw": pw,
        "ph": ph,
        "lines": lines,
    }
    return rec


def _pdf_worker(pno, pdf_path, out_dir, dpi, lang, mode):
    return _extract_pdf_page(pdf_path, pno, out_dir, dpi, lang, mode)


# ----------------------------------------------------------------------------
# Virtual pages for non-PDF documents (DOCX / EPUB / TXT / MD)
# ----------------------------------------------------------------------------

def _emit_virtual(pages, out_fh, started, total):
    done = started
    for lines in pages:
        done += 1
        rec = {
            "n": done,
            "ocr": False,
            "w": 0,
            "h": 0,
            "img": None,
            "pw": 0,
            "ph": 0,
            "virtual": True,
            "lines": lines,
        }
        out_fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
        out_fh.flush()
        print(
            json.dumps({"type": "progress", "done": done, "total": total, "page": done}),
            flush=True,
        )


def _paragraphs_to_pages(paras, max_words=340):
    """paras: list of (text, heading_level_or_None, is_bullet)."""
    pages = []
    cur = []
    words = 0
    block = 0
    for text, lvl, bullet in paras:
        text = _clean(text)
        if not text:
            continue
        if bullet and not text.startswith(("•", "-", "*", "–", "—")):
            text = "• " + text
        if lvl:
            lvl = int(lvl)
            if len(cur) > 2 and words > max_words * 0.45:
                pages.append(cur)
                cur, words, block = [], 0, 0
            cur.append({"b": block, "l": 0, "x": 0, "y": 0, "w": 0, "h": 0, "size": 12 + 4 * (4 - min(lvl, 4)), "bold": True, "text": text, "heading": lvl})
            block += 1
            continue
        w = len(text.split())
        if cur and words + w > max_words:
            pages.append(cur)
            cur, words, block = [], 0, 0
        cur.append({"b": block, "l": 0, "x": 0, "y": 0, "w": 0, "h": 0, "size": 10, "bold": False, "text": text})
        block += 1
        words += w
    if cur:
        pages.append(cur)
    if not pages:
        pages = [[{"b": 0, "l": 0, "x": 0, "y": 0, "w": 0, "h": 0, "size": 10, "bold": False, "text": "(Tài liệu trống)"}]]
    return pages


_MD_HEADING = re.compile(r"^(#{1,5})\s+(.+?)\s*#*\s*$")
_MD_BULLET = re.compile(r"^\s*([-*+]|\d+[.)])\s+(.*)$")


def _strip_md_inline(s):
    s = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", s)
    s = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", s)
    s = re.sub(r"(`{1,3})(.+?)\1", r"\2", s)
    s = re.sub(r"\*\*(.+?)\*\*", r"\1", s)
    s = re.sub(r"__(.+?)__", r"\1", s)
    s = re.sub(r"(?<!\w)[*_](.+?)[*_](?!\w)", r"\1", s)
    return s.strip()


def _build_md(text):
    paras = []
    in_code = False
    buf = []
    heading_lv = None
    for raw in text.splitlines():
        line = raw.rstrip()
        if line.strip().startswith("```"):
            in_code = not in_code
            continue
        m = _MD_HEADING.match(line) if not in_code else None
        if m:
            if buf:
                paras.append((" ".join(buf), heading_lv, False))
                buf, heading_lv = [], None
            paras.append((_strip_md_inline(m.group(2)), len(m.group(1)), False))
            continue
        if in_code:
            if line.strip():
                paras.append((line.strip(), None, False))
            continue
        if not line.strip():
            if buf:
                paras.append((" ".join(buf), heading_lv, False))
                buf, heading_lv = [], None
            continue
        mb = _MD_BULLET.match(line)
        if mb:
            if buf:
                paras.append((" ".join(buf), heading_lv, False))
                buf, heading_lv = [], None
            paras.append((_strip_md_inline(mb.group(2)), None, True))
            continue
        if line.startswith((" ", "\t")):
            if buf:
                paras.append((" ".join(buf), heading_lv, False))
                buf, heading_lv = [], None
            paras.append((_strip_md_inline(line.strip()), None, False))
            continue
        buf.append(_strip_md_inline(line))
    if buf:
        paras.append((" ".join(buf), heading_lv, False))
    return _paragraphs_to_pages(paras)


def _build_txt(text):
    paras = []
    buf = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            if buf:
                paras.append((" ".join(buf), None, False))
                buf = []
            continue
        is_heading = (
            len(line) <= 90
            and re.match(r"^(chapter|part|section|appendix|chương|phần|mục)\b", line, re.I) is not None
        ) or (len(line) <= 70 and line.isupper() and sum(c.isalpha() for c in line) > 2)
        if is_heading:
            if buf:
                paras.append((" ".join(buf), None, False))
                buf = []
            paras.append((line, 1, False))
            continue
        buf.append(line)
    if buf:
        paras.append((" ".join(buf), None, False))
    return _paragraphs_to_pages(paras)


def _build_docx(path):
    with zipfile.ZipFile(path) as z:
        xml = z.read("word/document.xml").decode("utf-8", "ignore")
    import xml.etree.ElementTree as ET

    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    try:
        root = ET.fromstring(xml)
    except Exception:
        text = re.sub(r"<[^>]+>", " ", xml)
        return _build_txt(text)
    w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    paras = []
    body = root.find(w + "body")
    if body is None:
        return _build_txt("")
    for p in body.iter(w + "p"):
        texts = [t.text or "" for t in p.iter(w + "t")]
        txt = "".join(texts)
        if not txt.strip():
            continue
        lvl = None
        bullet = False
        ppr = p.find(w + "pPr")
        if ppr is not None:
            pstyle = ppr.find(w + "pStyle")
            if pstyle is not None:
                val = pstyle.get(w + "val") or ""
                m = re.match(r"(?i)heading\s*(\d)", val)
                if m:
                    lvl = min(4, int(m.group(1)))
                elif val.lower() in ("title", "subtitle"):
                    lvl = 1 if val.lower() == "title" else 2
                elif "list" in val.lower():
                    bullet = True
            if ppr.find(w + "numPr") is not None:
                bullet = True
        paras.append((txt, lvl, bullet))
    return _paragraphs_to_pages(paras)


class _HtmlExtractor:
    """Very small HTML -> paragraphs extractor (stdlib only)."""

    def __init__(self):
        from html.parser import HTMLParser

        self._HTMLParser = HTMLParser
        self.paras = []
        self._buf = []
        self._lvl = None
        self._bullet = False
        self._skip = 0

    def _flush(self):
        txt = _clean(" ".join(self._buf))
        if txt:
            self.paras.append((txt, self._lvl, self._bullet))
        self._buf = []
        self._lvl = None
        self._bullet = False

    def feed(self, html):
        self._parser = self._HTMLParser(convert_charrefs=True)
        self._parser.handle_starttag = self._start
        self._parser.handle_endtag = self._end
        self._parser.handle_data = self._data
        self._parser.feed(html)
        self._parser.close()
        self._flush()

    def _start(self, tag, attrs):
        tag = tag.lower()
        if tag in ("script", "style", "nav", "svg", "head"):
            self._skip += 1
            return
        if self._skip:
            return
        if tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self._flush()
            self._lvl = min(4, int(tag[1]))
        elif tag in ("p", "div", "section", "article", "header", "blockquote", "tr", "pre", "dt", "dd"):
            self._flush()
        elif tag == "li":
            self._flush()
            self._bullet = True
        elif tag == "br":
            self._flush()

    def _end(self, tag):
        tag = tag.lower()
        if tag in ("script", "style", "nav", "svg", "head"):
            self._skip = max(0, self._skip - 1)
            return
        if self._skip:
            return
        if tag in ("h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "div", "section", "article", "blockquote", "tr", "dt", "dd", "pre"):
            self._flush()

    def _data(self, data):
        if self._skip:
            return
        if data:
            self._buf.append(data)


def _build_epub(path):
    from html import unescape

    paras = []
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        opf_path = None
        if "META-INF/container.xml" in names:
            cont = z.read("META-INF/container.xml").decode("utf-8", "ignore")
            m = re.search(r'full-path="([^"]+)"', cont)
            if m:
                opf_path = m.group(1)
        if not opf_path:
            for n in names:
                if n.lower().endswith(".opf"):
                    opf_path = n
                    break
        if not opf_path:
            return _paragraphs_to_pages([])
        opf_dir = os.path.dirname(opf_path)
        opf = z.read(opf_path).decode("utf-8", "ignore")
        manifest = {}
        for m in re.finditer(r"<item\b[^>]*>", opf):
            tag = m.group(0)
            mid = re.search(r'\bid="([^"]+)"', tag)
            href = re.search(r'\bhref="([^"]+)"', tag)
            if mid and href:
                manifest[mid.group(1)] = href.group(1)
        spine = []
        for m in re.finditer(r"<itemref\b[^>]*>", opf):
            tag = m.group(0)
            idref = re.search(r'\bidref="([^"]+)"', tag)
            if idref and idref.group(1) in manifest:
                spine.append(manifest[idref.group(1)])
        if not spine:
            spine = [n for n in names if n.lower().endswith((".xhtml", ".html", ".htm"))]
        for href in spine:
            href = unescape(href).split("#")[0]
            full = os.path.normpath(os.path.join(opf_dir, href)).replace("\\", "/")
            if full not in names:
                # try loose match
                cand = [n for n in names if n.endswith(os.path.basename(href))]
                if not cand:
                    continue
                full = cand[0]
            try:
                html = z.read(full).decode("utf-8", "ignore")
            except Exception:
                continue
            ex = _HtmlExtractor()
            ex.feed(html)
            paras.extend(ex.paras)
    return _paragraphs_to_pages(paras)


# ----------------------------------------------------------------------------
# main
# ----------------------------------------------------------------------------

def _load_done(pages_file):
    done = {}
    if not pages_file.exists():
        return done
    good_lines = []
    dirty = False
    with pages_file.open("r", encoding="utf-8", errors="ignore") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
                if "n" in rec:
                    done[int(rec["n"])] = rec
                    good_lines.append(line)
                else:
                    dirty = True
            except Exception:
                dirty = True
    if dirty:
        # rewrite only valid lines (repair truncated tail)
        with pages_file.open("w", encoding="utf-8") as fh:
            for l in good_lines:
                fh.write(l + "\n")
    return done


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--ocr-dpi", type=int, default=200)
    ap.add_argument("--lang", default="eng")
    ap.add_argument("--mode", default="auto", choices=["auto", "ocr", "text"])
    ap.add_argument("--start", type=int, default=1)
    ap.add_argument("--end", type=int, default=0)
    args = ap.parse_args()

    src = Path(args.file)
    out = Path(args.out)
    imgs = out / "imgs"
    out.mkdir(parents=True, exist_ok=True)
    imgs.mkdir(parents=True, exist_ok=True)
    pages_file = out / "pages.jsonl"
    meta_file = out / "meta.json"
    ext = src.suffix.lower()

    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

    if ext == ".pdf":
        if pymupdf is None:
            print(json.dumps({"type": "error", "error": "PyMuPDF is not installed"}))
            sys.exit(2)
        doc = pymupdf.open(str(src))
        total = doc.page_count
        start = max(1, args.start)
        end = min(total, args.end if args.end else total)
        toc = []
        try:
            toc = [[int(l), str(t), int(p)] for l, t, p in doc.get_toc(simple=True)]
        except Exception:
            toc = []
        done = _load_done(pages_file)
        todo = [p - 1 for p in range(start, end + 1) if p not in done]
        print(
            json.dumps(
                {
                    "type": "start",
                    "total": end - start + 1,
                    "doc_pages": total,
                    "resume": len(done),
                    "todo": len(todo),
                    "tesseract": bool(TESS_OK),
                }
            ),
            flush=True,
        )
        ocr_count = sum(1 for r in done.values() if r.get("ocr"))
        t0 = time.time()
        processed = 0
        errors = 0
        partial = (start > 1 or end < total)
        if todo:
            workers = max(1, min(args.workers, len(todo)))
            with pages_file.open("a", encoding="utf-8") as fh:
                if workers == 1:
                    for pno in todo:
                        try:
                            rec = _extract_pdf_page(str(src), pno, str(out), args.ocr_dpi, args.lang, args.mode)
                        except Exception as e:
                            errors += 1
                            print(json.dumps({"type": "page_error", "page": pno + 1, "error": str(e)}), flush=True)
                            continue
                        fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
                        fh.flush()
                        processed += 1
                        done[rec["n"]] = rec
                        if rec.get("ocr"):
                            ocr_count += 1
                        el = time.time() - t0
                        print(
                            json.dumps(
                                {
                                    "type": "progress",
                                    "done": len(done),
                                    "total": end - start + 1,
                                    "page": rec["n"],
                                    "ocr": bool(rec.get("ocr")),
                                    "lines": len(rec.get("lines", [])),
                                    "elapsed": round(el, 1),
                                    "sec_per_page": round(el / processed, 2),
                                }
                            ),
                            flush=True,
                        )
                else:
                    from concurrent.futures import ProcessPoolExecutor, as_completed

                    with ProcessPoolExecutor(
                        max_workers=workers,
                        initializer=_init_worker,
                        initargs=(str(src), str(imgs), args.ocr_dpi, args.lang, args.mode),
                    ) as ex:
                        futs = {ex.submit(_pdf_worker, pno, str(src), str(out), args.ocr_dpi, args.lang, args.mode): pno for pno in todo}
                        for fut in as_completed(futs):
                            pno = futs[fut]
                            try:
                                rec = fut.result()
                            except Exception as e:
                                errors += 1
                                print(json.dumps({"type": "page_error", "page": pno + 1, "error": str(e)}), flush=True)
                                continue
                            fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
                            fh.flush()
                            processed += 1
                            done[rec["n"]] = rec
                            if rec.get("ocr"):
                                ocr_count += 1
                            el = time.time() - t0
                            print(
                                json.dumps(
                                    {
                                        "type": "progress",
                                        "done": len(done),
                                        "total": end - start + 1,
                                        "page": rec["n"],
                                        "ocr": bool(rec.get("ocr")),
                                        "lines": len(rec.get("lines", [])),
                                        "elapsed": round(el, 1),
                                        "sec_per_page": round(el / max(1, processed), 2),
                                    }
                                ),
                                flush=True,
                            )
        if not partial:
            meta = {
                "kind": "pdf",
                "pages": total,
                "ocr_pages": ocr_count,
                "toc": toc,
                "finished_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
                "ocr_dpi": args.ocr_dpi,
                "lang": args.lang,
                "errors": errors,
            }
            if errors == 0 and len([k for k in done if start <= k <= end]) == (end - start + 1):
                meta_file.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
            print(json.dumps({"type": "done", "pages": total, "ocr_pages": ocr_count, "errors": errors, "meta": meta}), flush=True)
        else:
            print(json.dumps({"type": "done_partial", "done": len(done), "errors": errors}), flush=True)
        sys.exit(0 if errors == 0 else 1)

    # ---------------- non-PDF kinds ----------------
    done = _load_done(pages_file)
    print(json.dumps({"type": "start", "total": 0, "resume": len(done), "tesseract": bool(TESS_OK)}), flush=True)
    t0 = time.time()
    if ext == ".md":
        pages = _build_md(src.read_text(encoding="utf-8", errors="ignore"))
        kind = "md"
    elif ext == ".txt":
        pages = _build_txt(src.read_text(encoding="utf-8", errors="ignore"))
        kind = "txt"
    elif ext == ".docx":
        pages = _build_docx(str(src))
        kind = "docx"
    elif ext == ".epub":
        pages = _build_epub(str(src))
        kind = "epub"
    else:
        print(json.dumps({"type": "error", "error": f"Unsupported file type: {ext}"}), flush=True)
        sys.exit(2)
    total = len(pages)
    print(json.dumps({"type": "start", "total": total, "resume": len(done), "tesseract": bool(TESS_OK)}), flush=True)
    with pages_file.open("w", encoding="utf-8") as fh:
        for i, lines in enumerate(pages):
            n = i + 1
            rec = {"n": n, "ocr": False, "w": 0, "h": 0, "img": None, "pw": 0, "ph": 0, "virtual": True, "lines": lines}
            fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
            print(json.dumps({"type": "progress", "done": n, "total": total, "page": n}), flush=True)
    meta = {"kind": kind, "pages": total, "ocr_pages": 0, "toc": [], "finished_at": time.strftime("%Y-%m-%dT%H:%M:%S"), "errors": 0}
    meta_file.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"type": "done", "pages": total, "ocr_pages": 0, "errors": 0, "meta": meta}), flush=True)


if __name__ == "__main__":
    main()
