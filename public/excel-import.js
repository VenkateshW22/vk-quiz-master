// Shared client-side Excel (.xlsx/.xls) & CSV question importer for QuizMaster
(function () {
  const SHEETJS_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
  let sheetJsPromise = null;

  function loadSheetJS() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (sheetJsPromise) return sheetJsPromise;
    sheetJsPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = SHEETJS_URL;
      s.onload = () => (window.XLSX ? resolve(window.XLSX) : reject(new Error('Excel parser failed to load.')));
      s.onerror = () => reject(new Error('Could not load Excel parser (check internet or use CSV).'));
      document.head.appendChild(s);
    });
    return sheetJsPromise;
  }

  function parseCsvLine(line) {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  function parseCsvText(text) {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
    return lines.map(parseCsvLine);
  }

  function resolveCorrectIndex(rawVal, options) {
    const val = String(rawVal ?? '').trim();
    if (!val) return -1;
    const upper = val.toUpperCase();
    if (upper === 'A' || upper === 'OPTION A' || upper === '1') return 0;
    if (upper === 'B' || upper === 'OPTION B' || upper === '2') return 1;
    if (upper === 'C' || upper === 'OPTION C' || upper === '3') return 2;
    if (upper === 'D' || upper === 'OPTION D' || upper === '4') return 3;
    const matchIdx = options.findIndex((o) => o.trim().toLowerCase() === val.toLowerCase());
    return matchIdx;
  }

  function normalizeRows(rows) {
    if (!Array.isArray(rows) || rows.length === 0) {
      return { questions: [], skipped: ['File is empty.'] };
    }

    const header = rows[0].map((h) => String(h ?? '').trim().toLowerCase());
    const hasHeader =
      header.some((h) => h.includes('question')) ||
      header.some((h) => h.includes('option a') || h === 'a');

    let colQ = 0, colA = 1, colB = 2, colC = 3, colD = 4, colCorrect = 5, colCode = -1;
    let startRow = 0;

    if (hasHeader) {
      startRow = 1;
      const findCol = (preds, fallback) => {
        const i = header.findIndex((h) => preds.some((p) => p(h)));
        return i !== -1 ? i : fallback;
      };
      colQ = findCol([(h) => h.includes('question') || h === 'q'], 0);
      colA = findCol([(h) => h.includes('option a') || h === 'a' || h === 'opt a'], 1);
      colB = findCol([(h) => h.includes('option b') || h === 'b' || h === 'opt b'], 2);
      colC = findCol([(h) => h.includes('option c') || h === 'c' || h === 'opt c'], 3);
      colD = findCol([(h) => h.includes('option d') || h === 'd' || h === 'opt d'], 4);
      colCorrect = findCol([(h) => h.includes('correct') || h.includes('answer')], 5);
      colCode = findCol([(h) => h.includes('code') || h.includes('snippet')], -1);
    }

    const questions = [];
    const skipped = [];

    for (let r = startRow; r < rows.length; r++) {
      const row = rows[r] || [];
      const rowNum = r + 1;
      const text = String(row[colQ] ?? '').trim();
      const options = [
        String(row[colA] ?? '').trim(),
        String(row[colB] ?? '').trim(),
        String(row[colC] ?? '').trim(),
        String(row[colD] ?? '').trim()
      ];
      if (!text && options.every((o) => !o)) continue; // skip blank row silently

      if (!text) {
        skipped.push(`Row ${rowNum}: missing question text`);
        continue;
      }
      if (options.some((o) => !o)) {
        skipped.push(`Row ${rowNum}: needs all 4 options`);
        continue;
      }
      const correctIndex = resolveCorrectIndex(row[colCorrect], options);
      if (correctIndex === -1) {
        skipped.push(`Row ${rowNum}: invalid Correct value "${String(row[colCorrect] ?? '').trim()}" (use A/B/C/D, 1-4, or exact option text)`);
        continue;
      }
      questions.push({
        text,
        code: colCode !== -1 ? String(row[colCode] ?? '').replace(/\r\n/g, '\n').trimEnd() : '',
        options,
        correctIndex
      });
    }

    return { questions, skipped };
  }

  async function parseQuestionFile(file) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (ext === 'csv') {
      const text = await file.text();
      return normalizeRows(parseCsvText(text));
    }
    if (ext === 'xlsx' || ext === 'xls') {
      const XLSX = await loadSheetJS();
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });
      return normalizeRows(rows);
    }
    throw new Error('Please choose a .xlsx, .xls, or .csv file.');
  }

  function downloadTemplate() {
    const csv = [
      'Question,Option A,Option B,Option C,Option D,Correct',
      '"What is the capital of France?",London,Paris,Berlin,Madrid,B',
      '"Which language runs in the browser?",Python,JavaScript,C++,Go,B',
      '"What is 5 x 6?",25,30,35,40,30'
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'quizmaster-template.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  window.QMExcelImport = { parseQuestionFile, downloadTemplate };
})();
