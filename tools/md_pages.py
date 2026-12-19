#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
Chuyển bản Markdown của tài liệu (mỗi trang PDF kết thúc bằng dòng "Licensed To: ...")
thành clean_pages.jsonl: mỗi dòng {"n": trang, "label": số trang in, "blocks": [...]}.

Dùng cho các tài liệu PDF đã OCR nhưng có bản Markdown sạch cùng số trang:
    python tools/md_pages.py "PMBOK 8th_no_watermark.md" data/docs/pmbok8/clean_pages.jsonl

Sau đó gọi rebuild (POST /api/docs/pmbok8/rebuild) — build-doc.js sẽ tự dùng
clean_pages.jsonl để thay chữ OCR bằng chữ sạch (giữ nguyên ảnh trang & mục lục).
Sau khi đổi build-doc.js lần đầu, cần rebuild lại tài liệu.
"""
import json
import re
import sys
import html as htmllib
from html.parser import HTMLParser
from pathlib import Path

FOOTER_MARK = "Licensed To:"
CAPTION_RE = re.compile(r"^(Figure|Table|Exhibit|Box)\s+[A-Z]?\d+(?:[-–.]\d+)?[.:]?\s+\S", re.I)
PREFIX_MAP = {
    "flow_chart": "Sơ đồ: ",
    "image": "Hình ảnh: ",
    "logo": "Logo: ",
    "icon": "Biểu tượng: ",
}
DESC_RE = re.compile(r"^([a-z][a-z_ ]{2,20}):\s+(.+)$")


def clean_inline(s: str) -> str:
    s = s.replace("\u00a0", " ").replace("\u200b", "").replace("\ufeff", "")
    s = re.sub(r"<br\s*/?>", " ", s, flags=re.I)
    s = re.sub(r"</?(?:sup|sub|span|b|i|em|strong|small|mark|u)\b[^>]*>", "", s, flags=re.I)
    s = re.sub(r"!\[([^\]]*)\]\([^)]*\)", r"\1", s)
    s = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r"\1", s)
    s = htmllib.unescape(s)
    # bỏ dấu nhấn mạnh markdown & ký tự thoát
    s = s.replace("\\*", "\x00STAR\x00").replace("\\_", "\x00UND\x00").replace("\\#", "#")
    s = s.replace("***", "").replace("**", "").replace("__", "")
    s = s.replace("*", "")
    s = s.replace("\x00STAR\x00", "*").replace("\x00UND\x00", "_")
    s = s.replace("`", "")
    s = re.sub(r"\\([\\`*_{}\[\]()#+\-.!>])", r"\1", s)
    return re.sub(r"\s+", " ", s).strip()


class TableParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows = []
        self.row = None
        self.cell = None
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if tag in ("script", "style"):
            self.skip += 1
        if tag == "tr":
            self.flush_row()
            self.row = []
        elif tag in ("td", "th"):
            if self.row is None:
                self.row = []
            self.flush_cell()
            self.cell = {"text": [], "colspan": 1, "header": tag == "th"}
            for k, v in attrs:
                if k == "colspan":
                    try:
                        self.cell["colspan"] = max(1, min(12, int(v)))
                    except Exception:
                        pass
        elif tag == "br" and self.cell is not None:
            self.cell["text"].append(" ")

    def handle_endtag(self, tag):
        tag = tag.lower()
        if tag in ("script", "style"):
            self.skip = max(0, self.skip - 1)
        elif tag in ("td", "th"):
            self.flush_cell()
        elif tag == "tr":
            self.flush_cell()
            self.flush_row()

    def handle_data(self, data):
        if self.skip or self.cell is None or not data:
            return
        self.cell["text"].append(data)

    def flush_cell(self):
        if self.cell is None:
            return
        if self.row is None:
            self.row = []
        txt = clean_inline(" ".join(self.cell["text"]))
        self.row.append((txt, self.cell["colspan"]))
        self.cell = None

    def flush_row(self):
        self.flush_cell()
        if self.row is None:
            return
        cells = []
        for txt, span in self.row:
            cells.append(txt)
            for _ in range(span - 1):
                cells.append("")
        if any(c.strip() for c in cells):
            self.rows.append(cells)
        self.row = None


def parse_table(html_text: str):
    p = TableParser()
    try:
        p.feed(html_text)
        p.close()
    except Exception:
        pass
    p.flush_row()
    return p.rows


def table_to_block(rows, header_rows=1):
    rows = [[c.strip() for c in r] for r in rows if any((c or "").strip() for c in r)]
    if not rows:
        return None
    width = max(len(r) for r in rows)
    norm = [r + [""] * (width - len(r)) for r in rows]
    # Cắt bớt ô quá dài để tránh phình dữ liệu (VD trang bìa)
    norm = [[re.sub(r"\s+", " ", c)[:1200] for c in r] for r in norm]
    tsv = "\n".join("\t".join(r) for r in norm)
    return {"k": "table", "t": tsv, "rows": header_rows}


def extract_label(footer_line: str):
    s = footer_line.replace("**", " ").replace("`", " ")
    parts = [p.strip() for p in s.split("|")]
    parts = [p for p in parts if p and FOOTER_MARK.lower() not in p.lower()]
    for p in parts:
        m = re.match(r"^([0-9]{1,3}|[ivxlcdm]{1,8})$", p, re.I)
        if m:
            v = m.group(1)
            return v.lower() if re.match(r"^[ivxlcdm]+$", v, re.I) else v
    return None


def page_to_blocks(page_lines):
    """page_lines: các dòng của 1 trang, bao gồm dòng footer Licensed To."""
    text = "\n".join(page_lines)
    label = None
    lines = []
    for ln in page_lines:
        if FOOTER_MARK.lower() in ln.lower():
            if label is None:
                label = extract_label(ln)
            continue
        lines.append(ln)

    blocks = []
    para = []

    def flush_para():
        nonlocal para
        if para:
            t = clean_inline(" ".join(para))
            para = []
            if not t:
                return
            if CAPTION_RE.match(t):
                blocks.append({"k": "cap", "t": t})
            else:
                blocks.append({"k": "p", "t": t})

    i = 0
    in_fence = False
    fence_char = ""
    n = len(lines)
    while i < n:
        raw = lines[i]
        line = raw.rstrip("\r\n")
        stripped = line.strip()
        # code fence ``` hoặc ~~~
        if re.match(r"^(`{3,}|~{3,})", stripped):
            flush_para()
            mark = stripped[:3]
            if not in_fence:
                in_fence = True
                fence_char = mark
            elif stripped.startswith(fence_char):
                in_fence = False
            i += 1
            continue
        if in_fence:
            i += 1
            continue
        if not stripped:
            flush_para()
            i += 1
            continue
        # bảng HTML (có thể trải nhiều dòng)
        if "<table" in stripped.lower():
            flush_para()
            buf = [line]
            while "</table>" not in buf[-1].lower() and i + 1 < n:
                i += 1
                buf.append(lines[i])
            html_text = "\n".join(buf)
            # nếu sau </table> cùng dòng còn chữ thì tách phần đuôi
            m = re.search(r"</table>", html_text, re.I)
            tail = html_text[m.end():].strip() if m else ""
            if m:
                html_text = html_text[: m.end()]
            rows = parse_table(html_text)
            # Bảng TOC 2 cột (mục lục / danh sách hình bảng) vẫn giữ dạng bảng.
            blk = table_to_block(rows)
            if blk:
                blocks.append(blk)
            if tail:
                para.append(tail)
            i += 1
            continue
        # tiêu đề markdown
        m = re.match(r"^(#{1,6})\s+(.*?)\s*#*\s*$", line)
        if m:
            flush_para()
            lv = max(1, min(4, len(m.group(1)) - 1)) if len(m.group(1)) > 1 else 1
            t = clean_inline(m.group(2))
            if t:
                blocks.append({"k": "h", "lv": lv, "t": t})
            i += 1
            continue
        # gạch đầu dòng markdown
        m = re.match(r"^(\s*)[-*+]\s+(.*)$", line)
        if m and len(m.group(1)) <= 8:
            flush_para()
            t = clean_inline(m.group(2))
            if t:
                blocks.append({"k": "li", "t": t})
            i += 1
            continue
        # dòng mô tả hình / sơ đồ / logo / icon
        stripped_clean = clean_inline(line)
        m = DESC_RE.match(stripped_clean)
        if m and m.group(1) in PREFIX_MAP and len(stripped_clean) <= 400:
            flush_para()
            blocks.append({"k": "cap", "t": PREFIX_MAP[m.group(1)] + m.group(2).strip()})
            i += 1
            continue
        # dòng mà sau khi bỏ markdown chỉ còn ký tự trang trí
        if re.match(r"^[\s\W_]*$", stripped_clean):
            i += 1
            continue
        para.append(line)
        i += 1
    flush_para()

    # gộp các block text trùng lặp liền kề (do OCR/markdown lặp dòng tiêu đề trang)
    out = []
    for b in blocks:
        t = b["t"]
        if not t:
            continue
        if out and out[-1]["k"] == b["k"] == "h" and out[-1]["t"] == t and out[-1].get("lv") == b.get("lv"):
            continue
        if out and out[-1]["k"] == "p" and b["k"] == "p" and out[-1]["t"] == t:
            continue
        out.append(b)
    return label, out


def parse_md(md_text: str):
    lines = md_text.splitlines()
    foot = [i for i, l in enumerate(lines) if FOOTER_MARK.lower() in l.lower()]
    pages = []
    prev = -1
    for end in foot:
        seg = lines[prev + 1: end + 1]
        pages.append(seg)
        prev = end
    tail = [l for l in lines[prev + 1:] if l.strip()]
    return pages, tail


def main():
    if len(sys.argv) < 3:
        print("Cách dùng: python tools/md_pages.py <source.md> <out_clean_pages.jsonl>", file=sys.stderr)
        sys.exit(2)
    src = Path(sys.argv[1])
    out = Path(sys.argv[2])
    md_text = src.read_text(encoding="utf-8", errors="ignore")
    pages, tail = parse_md(md_text)
    if not pages:
        print("Không tìm thấy dòng footer 'Licensed To:' để tách trang.", file=sys.stderr)
        sys.exit(1)
    out.parent.mkdir(parents=True, exist_ok=True)
    total_blocks = 0
    total_words = 0
    kinds = {}
    labels = 0
    with out.open("w", encoding="utf-8", newline="\n") as fh:
        for idx, seg in enumerate(pages):
            n = idx + 1
            label, blocks = page_to_blocks(seg)
            if label:
                labels += 1
            for b in blocks:
                total_blocks += 1
                kinds[b["k"]] = kinds.get(b["k"], 0) + 1
                total_words += len(b["t"].split())
            fh.write(json.dumps({"n": n, "label": label, "blocks": blocks}, ensure_ascii=False) + "\n")
    print(
        json.dumps(
            {
                "source": str(src),
                "out": str(out),
                "pages": len(pages),
                "unassignedTailLines": len(tail),
                "blocks": total_blocks,
                "words": total_words,
                "labels": labels,
                "kinds": kinds,
                "bytes": out.stat().st_size,
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
