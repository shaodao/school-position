/* xlsxwrite.js —— 自带的“带样式 xlsx 写出器”。
   为什么不用 SheetJS 社区版导出：它丢弃全部样式（无底色、无边框、无合并）。老师要打印/发家长，
   底色和边框是刚需。这里手写一个最小 OOXML + 存储式 zip（无压缩、无第三方依赖，Excel/WPS 都能开）。
   读取 Excel 仍然用 vendor 里的 SheetJS。 */
(function (global) {
  'use strict';
  const App = global.App;

  /* ------------------------------ CRC32 / ZIP ------------------------------ */
  const CRC_TABLE = (function () {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function buildZip(files) {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;

    files.forEach(function (f) {
      const nameBytes = enc.encode(f.name);
      const data = f.data;
      const crc = crc32(data);

      const local = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, 0, true);
      lv.setUint16(12, 0x0021, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      local.set(nameBytes, 30);

      parts.push(local, data);

      const cen = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(cen.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x0021, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      cen.set(nameBytes, 46);
      central.push(cen);

      offset += local.length + data.length;
    });

    const cdSize = central.reduce(function (n, c) { return n + c.length; }, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);

    const all = parts.concat(central, [eocd]);
    const total = all.reduce(function (n, p) { return n + p.length; }, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    all.forEach(function (p) { out.set(p, pos); pos += p.length; });
    return out;
  }

  /* ------------------------------ XML 片段 ------------------------------ */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/\r?\n/g, '&#10;');
  }

  function colName(n) { // 1 -> A
    let s = '';
    let v = n;
    while (v > 0) {
      const m = (v - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      v = Math.floor((v - 1) / 26);
    }
    return s;
  }

  const STYLES_XML = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<fonts count="5">',
    '<font><sz val="12"/><name val="等线"/><charset val="134"/></font>',
    '<font><b/><sz val="22"/><name val="等线"/><charset val="134"/></font>',
    '<font><b/><sz val="13"/><name val="等线"/><charset val="134"/></font>',
    '<font><sz val="17"/><name val="等线"/><charset val="134"/></font>',
    '<font><sz val="11"/><color rgb="FF666666"/><name val="等线"/><charset val="134"/></font>',
    '</fonts>',
    '<fills count="5">',
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFFFF3CC"/><bgColor indexed="64"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFEFEFEF"/><bgColor indexed="64"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFFFF7E6"/><bgColor indexed="64"/></patternFill></fill>',
    '</fills>',
    '<borders count="2">',
    '<border><left/><right/><top/><bottom/><diagonal/></border>',
    '<border><left style="thin"><color rgb="FFB7B7B7"/></left><right style="thin"><color rgb="FFB7B7B7"/></right>' +
      '<top style="thin"><color rgb="FFB7B7B7"/></top><bottom style="thin"><color rgb="FFB7B7B7"/></bottom><diagonal/></border>',
    '</borders>',
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
    '<cellXfs count="8">',
    // 0 默认
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    // 1 标题
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1">' +
      '<alignment horizontal="center" vertical="center"/></xf>',
    // 2 座位名
    '<xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">' +
      '<alignment horizontal="center" vertical="center" wrapText="1"/></xf>',
    // 3 固定位
    '<xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">' +
      '<alignment horizontal="center" vertical="center" wrapText="1"/></xf>',
    // 4 空位
    '<xf numFmtId="0" fontId="4" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">' +
      '<alignment horizontal="center" vertical="center"/></xf>',
    // 5 列标签
    '<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">' +
      '<alignment horizontal="center" vertical="center"/></xf>',
    // 6 过道
    '<xf numFmtId="0" fontId="3" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1">' +
      '<alignment horizontal="center" vertical="center"/></xf>',
    // 7 备注
    '<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>',
    '</cellXfs>',
    '<cellStyles count="1"><cellStyle name="常规" xfId="0" builtinId="0"/></cellStyles>',
    '</styleSheet>'
  ].join('');

  const STYLE_MAP = {
    title: 1,
    seat: 2,
    fixed: 3,
    empty: 4,
    label: 5,
    aisle: 6,
    note: 7,
    plain: 0
  };

  /* ------------------------------ 工作表 ------------------------------ */
  /**
   * sheet = {
   *   name, cols:[width], rows:[{h, cells:[{v, s}|null]}], merges:['A1:H1'],
   *   landscape, freeze
   * }
   */
  function sheetXml(sheet) {
    const rows = sheet.rows || [];
    const maxCol = rows.reduce(function (n, r) { return Math.max(n, (r.cells || []).length); }, 1);
    const ref = 'A1:' + colName(maxCol) + (rows.length || 1);

    const out = [];
    out.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>');
    out.push('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">');
    out.push('<dimension ref="' + ref + '"/>');
    out.push('<sheetViews><sheetView showGridLines="0" tabSelected="1" workbookViewId="0">' +
      (sheet.freeze ? '<pane ySplit="' + sheet.freeze + '" topLeftCell="A' + (sheet.freeze + 1) +
        '" activePane="bottomLeft" state="frozen"/>' : '') +
      '<selection activeCell="A1" sqref="A1"/></sheetView></sheetViews>');
    out.push('<sheetFormatPr defaultRowHeight="18" defaultColWidth="9"/>');

    if (sheet.cols && sheet.cols.length) {
      out.push('<cols>');
      sheet.cols.forEach(function (w, i) {
        if (!w) return;
        out.push('<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>');
      });
      out.push('</cols>');
    }

    out.push('<sheetData>');
    rows.forEach(function (row, ri) {
      const cells = row.cells || [];
      const attrs = ' r="' + (ri + 1) + '"' + (row.h ? ' ht="' + row.h + '" customHeight="1"' : '');
      out.push('<row' + attrs + '>');
      cells.forEach(function (cell, ci) {
        if (!cell) return;
        const s = STYLE_MAP[cell.s] == null ? 0 : STYLE_MAP[cell.s];
        const pos = colName(ci + 1) + (ri + 1);
        const v = cell.v == null ? '' : String(cell.v);
        if (v === '' && s === 0) return;
        out.push('<c r="' + pos + '"' + (s ? ' s="' + s + '"' : '') +
          (v === '' ? '' : ' t="inlineStr"><is><t xml:space="preserve">' + esc(v) + '</t></is>') +
          (v === '' ? '/>' : '</c>'));
      });
      out.push('</row>');
    });
    out.push('</sheetData>');

    if (sheet.merges && sheet.merges.length) {
      out.push('<mergeCells count="' + sheet.merges.length + '">');
      sheet.merges.forEach(function (m) { out.push('<mergeCell ref="' + m + '"/>'); });
      out.push('</mergeCells>');
    }

    out.push('<printOptions horizontalCentered="1"/>');
    out.push('<pageMargins left="0.32" right="0.32" top="0.4" bottom="0.4" header="0.2" footer="0.2"/>');
    out.push('<pageSetup paperSize="9" orientation="' + (sheet.landscape === false ? 'portrait' : 'landscape') +
      '" fitToWidth="1" fitToHeight="1"/>');
    out.push('</worksheet>');
    return out.join('');
  }

  /* ------------------------------ 打包 ------------------------------ */
  function build(opts) {
    const enc = new TextEncoder();
    const sheetName = (opts.name || '座位表').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet1';
    const sheets = opts.sheets && opts.sheets.length ? opts.sheets : [opts];

    const contentTypes = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
      '<Default Extension="xml" ContentType="application/xml"/>',
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    ];
    sheets.forEach(function (s, i) {
      contentTypes.push('<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ' +
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>');
    });
    contentTypes.push('</Types>');

    const wbSheets = sheets.map(function (s, i) {
      return '<sheet name="' + esc((s.name || ('Sheet' + (i + 1))).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31)) +
        '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>';
    }).join('');

    const workbook = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<workbookPr/><bookViews><workbookView activeTab="0"/></bookViews>' +
      '<sheets>' + wbSheets + '</sheets>' +
      '<calcPr calcId="0"/></workbook>';

    const wbRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets.map(function (s, i) {
        return '<Relationship Id="rId' + (i + 1) + '" ' +
          'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" ' +
          'Target="worksheets/sheet' + (i + 1) + '.xml"/>';
      }).join('') +
      '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" ' +
      'Target="styles.xml"/></Relationships>';

    const rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" ' +
      'Target="xl/workbook.xml"/></Relationships>';

    const files = [
      { name: '[Content_Types].xml', data: enc.encode(contentTypes.join('')) },
      { name: '_rels/.rels', data: enc.encode(rootRels) },
      { name: 'xl/workbook.xml', data: enc.encode(workbook) },
      { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(wbRels) },
      { name: 'xl/styles.xml', data: enc.encode(STYLES_XML) }
    ];
    sheets.forEach(function (s, i) {
      files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: enc.encode(sheetXml(s)) });
    });

    return buildZip(files);
  }

  function toBlob(bytes) {
    return new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
  }

  function download(opts, filename) {
    const bytes = build(opts);
    App.util.download(toBlob(bytes), filename);
    return bytes;
  }

  App.xlsxwrite = {
    build: build,
    buildZip: buildZip,
    sheetXml: sheetXml,
    colName: colName,
    toBlob: toBlob,
    download: download
  };
})(window);
