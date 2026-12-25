// Word（.docx）の報告書を、外部のサービスやライブラリを使わずに端末の中で作る
// .docx は「決まった名前のXMLファイルをZIPにまとめたもの」なので、ZIP（無圧縮）とXMLを自前で組み立てる
(function () {
  'use strict';
  const enc = new TextEncoder();

  // ---- ZIP（無圧縮） ----
  const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function zip(files) {
    const parts = [], central = [];
    let off = 0;
    const d = new Date();
    const dt = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const tm = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    for (const f of files) {
      const name = enc.encode(f.name), data = enc.encode(f.text), crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, tm, true); h.setUint16(12, dt, true); h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, tm, true); c.setUint16(14, dt, true); c.setUint32(16, crc, true);
      c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
      central.push(new Uint8Array(c.buffer), name);
      off += 30 + name.length + data.length;
    }
    const csize = central.reduce((s, a) => s + a.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, csize, true); e.setUint32(16, off, true);
    return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  }

  // ---- XML ----
  // eslint-disable-next-line no-control-regex
  const esc = (s) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const GOTHIC = '游ゴシック', MINCHO = '游明朝';
  const PAGE_W = 11906, PAGE_H = 16838, MARGIN = 1020, TEXT_W = PAGE_W - MARGIN * 2;

  function runs(text, o) {
    o = o || {};
    const rpr = '<w:rPr>' + (o.gothic ? '<w:rFonts w:ascii="' + GOTHIC + '" w:eastAsia="' + GOTHIC + '" w:hAnsi="' + GOTHIC + '"/>' : '') +
      (o.bold ? '<w:b/><w:bCs/>' : '') + (o.spacing ? '<w:spacing w:val="' + o.spacing + '"/>' : '') +
      (o.size ? '<w:sz w:val="' + o.size + '"/><w:szCs w:val="' + o.size + '"/>' : '') + '</w:rPr>';
    const lines = String(text == null ? '' : text).replace(/\r/g, '').split('\n');
    return '<w:r>' + rpr + lines.map((l, i) => (i ? '<w:br/>' : '') + '<w:t xml:space="preserve">' + esc(l) + '</w:t>').join('') + '</w:r>';
  }
  function para(text, o) {
    o = o || {};
    const ppr = '<w:pPr>' + (o.keepNext ? '<w:keepNext/>' : '') +
      (o.border ? '<w:pBdr><w:left w:val="single" w:sz="24" w:space="4" w:color="444444"/></w:pBdr>' : '') +
      (o.underline ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="111111"/></w:pBdr>' : '') +
      '<w:spacing w:before="' + (o.before || 0) + '" w:after="' + (o.after == null ? 60 : o.after) + '"/>' +
      (o.indent ? '<w:ind w:left="' + o.indent + '"/>' : '') +
      (o.align ? '<w:jc w:val="' + ({ right: 'right', center: 'center' }[o.align] || 'left') + '"/>' : '') + '</w:pPr>';
    return '<w:p>' + ppr + runs(text, o) + '</w:p>';
  }
  function cell(text, w, o) {
    o = o || {};
    return '<w:tc><w:tcPr><w:tcW w:w="' + w + '" w:type="dxa"/>' + (o.shade ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : '') + '</w:tcPr>' +
      para(text, { bold: o.bold, gothic: o.bold, after: 0, size: o.size, align: o.align }) + '</w:tc>';
  }
  function table(rows, widths, o) {
    o = o || {};
    const border = (n) => '<w:' + n + ' w:val="single" w:sz="4" w:space="0" w:color="444444"/>';
    return '<w:tbl><w:tblPr><w:tblW w:w="' + TEXT_W + '" w:type="dxa"/><w:tblBorders>' +
      ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('') +
      '</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="20" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="20" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>' +
      '<w:tblGrid>' + widths.map((w) => '<w:gridCol w:w="' + w + '"/>').join('') + '</w:tblGrid>' +
      rows.map((r, ri) => '<w:tr><w:trPr><w:cantSplit/>' + (o.head && ri === 0 ? '<w:tblHeader/>' : '') + '</w:trPr>' +
        r.map((t, ci) => cell(t, widths[ci], { shade: (o.head && ri === 0) || (o.kv && ci === 0), bold: (o.head && ri === 0) || (o.kv && ci === 0), size: o.size })).join('') + '</w:tr>').join('') +
      '</w:tbl>' + para('', { after: 0, size: 8 });
  }

  // blocks：{t:'right'|'left'|'to'|'title'|'label'|'body', text} / {t:'kv', rows} / {t:'grid', rows, widths}
  function bodyXml(blocks) {
    return blocks.map((b) => {
      switch (b.t) {
        case 'title': return para(b.text, { align: 'center', gothic: true, bold: true, size: 34, spacing: 60, before: 120, after: 160 });
        case 'right': return para(b.text, { align: 'right', after: 0 });
        case 'left': return para(b.text, { after: 0 });
        case 'to': return para(b.text, { size: 24, underline: true, after: 80, before: 80 });
        case 'label': return para(b.text, { gothic: true, bold: true, border: true, keepNext: true, before: 120, after: 40 });
        case 'body': return para(b.text, { indent: 120, after: 40 });
        case 'kv': return table(b.rows, [2300, TEXT_W - 2300], { kv: true });
        case 'grid': {
          const total = b.widths.reduce((s, x) => s + x, 0);
          const ws = b.widths.map((x) => Math.round(x * TEXT_W / total));
          return table(b.rows, ws, { head: true, size: 19 });
        }
        default: return '';
      }
    }).join('');
  }

  function build(blocks, meta) {
    meta = meta || {};
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    const doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ' + W + '><w:body>' + bodyXml(blocks) +
      '<w:sectPr><w:footerReference w:type="default" r:id="rIdFooter"/><w:pgSz w:w="' + PAGE_W + '" w:h="' + PAGE_H + '"/>' +
      '<w:pgMar w:top="' + MARGIN + '" w:right="' + MARGIN + '" w:bottom="' + MARGIN + '" w:left="' + MARGIN + '" w:header="500" w:footer="500" w:gutter="0"/></w:sectPr></w:body></w:document>';
    const footer = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr ' + W + '><w:p><w:pPr><w:jc w:val="center"/></w:pPr>' +
      '<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">- </w:t></w:r><w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r>' +
      '<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r>' +
      '<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t>1</w:t></w:r><w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>' +
      '<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve"> -</w:t></w:r></w:p></w:ftr>';
    const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="' + MINCHO + '" w:eastAsia="' + MINCHO + '" w:hAnsi="' + MINCHO + '" w:cs="' + MINCHO + '"/>' +
      '<w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="en-US" w:eastAsia="ja-JP"/></w:rPr></w:rPrDefault>' +
      '<w:pPrDefault><w:pPr><w:spacing w:after="60" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
      '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/>' +
      '<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>';
    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    const files = [
      { name: '[Content_Types].xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
        '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>' },
      { name: '_rels/.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>' },
      { name: 'docProps/core.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
        '<dc:title>' + esc(meta.title || '報告書') + '</dc:title><dc:creator>' + esc(meta.author || '') + '</dc:creator>' +
        '<dcterms:created xsi:type="dcterms:W3CDTF">' + now + '</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">' + now + '</dcterms:modified></cp:coreProperties>' },
      { name: 'word/_rels/document.xml.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '<Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/></Relationships>' },
      { name: 'word/document.xml', text: doc },
      { name: 'word/styles.xml', text: styles },
      { name: 'word/footer1.xml', text: footer },
    ];
    return zip(files);
  }

  // 画面のA4報告書（書き直した内容も含む）から、Wordの中身を作る
  const txt = (n) => (n ? (n.innerText != null && n.isConnected ? n.innerText : n.textContent) : '').replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  function fromA4(page) {
    const out = [];
    for (const n of page.children) {
      if (n.classList.contains('a4-head')) {
        const to = txt(n.querySelector('.a4-to'));
        const right = [...n.children[1].children].map(txt).filter(Boolean);
        if (right[0]) out.push({ t: 'right', text: right[0] });
        out.push({ t: 'to', text: to && to !== '様' ? to : '　　　　　　　　　　　　様' });   // 宛先が空でも、手書きできる余白を残す
        for (const r of right.slice(1)) out.push({ t: 'right', text: r });
      } else if (n.tagName === 'H1') {
        out.push({ t: 'title', text: txt(n) });
      } else if (n.tagName === 'TABLE') {
        out.push(tableBlock(n));
      } else if (n.classList.contains('a4-block')) {
        out.push({ t: 'label', text: txt(n.querySelector('.a4-label')) });
        const tb = n.querySelector('table');
        if (tb) out.push(tableBlock(tb));
        const body = n.querySelector(':scope > .a4-edit');
        if (body) out.push({ t: 'body', text: txt(body) || '　' });
      }
    }
    return out;
  }
  function tableBlock(tb) {
    const rows = [...tb.querySelectorAll('tr')].map((tr) => [...tr.children].map(txt));
    if (tb.classList.contains('a4-grid')) {
      const widths = (tb.dataset.widths || '').split(',').map(Number).filter(Boolean);
      return { t: 'grid', rows, widths: widths.length === rows[0].length ? widths : rows[0].map(() => 1) };
    }
    return { t: 'kv', rows };
  }

  // 端末に保存（iPhoneは共有メニュー、パソコンはダウンロード）
  async function save(blob, filename) {
    const file = typeof File === 'function' ? new File([blob], filename, { type: blob.type }) : null;
    const touch = navigator.maxTouchPoints > 0 && /iPhone|iPad|Macintosh/.test(navigator.userAgent);
    if (touch && file && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: filename }); return 'share'; }
      catch (e) { if (e && e.name === 'AbortError') return 'cancel'; }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return 'download';
  }

  window.Docx = { build, fromA4, save, _zip: zip, _crc32: crc32 };
})();
